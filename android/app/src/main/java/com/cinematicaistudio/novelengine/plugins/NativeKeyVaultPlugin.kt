package com.cinematicaistudio.novelengine.plugins

import com.cinematicaistudio.novelengine.security.ActiveSessionOwnerHolder
import com.cinematicaistudio.novelengine.security.KeystoreMasterKeyManager
import com.cinematicaistudio.novelengine.security.SsrfGuard
import com.cinematicaistudio.novelengine.storage.EncryptedApiKeyRow
import com.cinematicaistudio.novelengine.storage.StudioSqlCipherOpenHelper
import com.getcapacitor.JSArray
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import java.time.Instant
import java.util.Arrays
import java.util.UUID
import java.net.URLEncoder
import java.util.concurrent.ConcurrentHashMap
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONArray
import org.json.JSONObject

/**
 * Native Capacitor bridge for Android Keystore AES-GCM-256 BYOK API Key Vault.
 *
 * SECURITY INVARIANTS:
 * - rawSecret is received transiently ONLY on saveKey or key rotation in updateKey.
 * - Secrets are sealed with AAD bound to (ownerUid, keyId) via Android Keystore before storage.
 * - Raw secrets, ciphertext, and IVs are NEVER returned to JavaScript, logged, or backed up.
 * - Connection test & model discovery unseals transiently inside native Kotlin memory, executes
 *   via SsrfGuard-pinned OkHttpClient with redirects disabled, and wipes key bytes in finally.
 */
@CapacitorPlugin(name = "NativeKeyVault")
class NativeKeyVaultPlugin : Plugin() {
  private val pluginScope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
  private val ownerVerificationLock = Any()
  private var ownerVerificationGeneration = 0L

  private data class DiscoveryCacheEntry(
    val models: JSONArray,
    val expiresAtMs: Long
  )

  private val discoveryCache = ConcurrentHashMap<String, DiscoveryCacheEntry>()
  private val discoveryCacheTtlMs = 5 * 60_000L

  private val inFlightDiscoveryCalls = ConcurrentHashMap<String, okhttp3.Call>()
  private val inFlightOwnerVerificationCalls = ConcurrentHashMap<String, okhttp3.Call>()

  private val ownerTransitionListener = ActiveSessionOwnerHolder.TransitionListener { previous, next, _ ->
    if (previous != null && previous != next) {
      clearCacheForOwnerPrefix(previous)
    }
    if (next == null) {
      discoveryCache.clear()
    }
    val calls = inFlightDiscoveryCalls.values.toList()
    inFlightDiscoveryCalls.clear()
    calls.forEach { call ->
      try {
        call.cancel()
      } catch (_: Exception) {
      }
    }
  }

  private fun dbHelper(): StudioSqlCipherOpenHelper {
    return StudioSqlCipherOpenHelper.getInstance(context.applicationContext)
  }

  private fun clearCacheForOwnerPrefix(ownerUid: String) {
    val prefix = "$ownerUid:"
    discoveryCache.keys.removeIf { it.startsWith(prefix) }
  }

  override fun load() {
    super.load()
    ActiveSessionOwnerHolder.registerTransitionListener(ownerTransitionListener)
  }

  override fun handleOnDestroy() {
    ActiveSessionOwnerHolder.unregisterTransitionListener(ownerTransitionListener)
    inFlightDiscoveryCalls.values.forEach {
      try {
        it.cancel()
      } catch (_: Exception) {
      }
    }
    inFlightDiscoveryCalls.clear()
    inFlightOwnerVerificationCalls.values.forEach {
      try {
        it.cancel()
      } catch (_: Exception) {
      }
    }
    inFlightOwnerVerificationCalls.clear()
    synchronized(ownerVerificationLock) {
      ownerVerificationGeneration += 1L
      ActiveSessionOwnerHolder.clearActiveOwner()
    }
    discoveryCache.clear()
    pluginScope.cancel()
    super.handleOnDestroy()
  }

  @PluginMethod
  fun setActiveOwner(call: PluginCall) {
    val rawOwner = if (call.data.isNull("ownerUid")) null else call.getString("ownerUid")
    val requestedOwner = rawOwner?.trim()?.takeIf { it.isNotEmpty() }
    val generation: Long

    synchronized(ownerVerificationLock) {
      ownerVerificationGeneration += 1L
      generation = ownerVerificationGeneration
      ActiveSessionOwnerHolder.clearActiveOwner()
      inFlightOwnerVerificationCalls.values.forEach {
        try {
          it.cancel()
        } catch (_: Exception) {
        }
      }
      inFlightOwnerVerificationCalls.clear()
    }

    if (requestedOwner == null) {
      discoveryCache.clear()
      call.resolve(JSObject().put("ownerUid", JSONObject.NULL))
      return
    }

    val idToken = call.getString("idToken")?.trim().orEmpty()
    val firebaseApiKey = call.getString("firebaseApiKey")?.trim().orEmpty()
    if (idToken.isEmpty() || idToken.length > 8_192 || firebaseApiKey.isEmpty() || firebaseApiKey.length > 256) {
      call.reject(
        "A valid Firebase ID token and project API key are required to unlock the native API Key Vault.",
        "OWNER_UNAUTHORIZED"
      )
      return
    }

    pluginScope.launch {
      try {
        val verifiedUid = verifyFirebaseIdToken(idToken, firebaseApiKey, call.callbackId)
        if (verifiedUid != requestedOwner) {
          throw SecurityException("Firebase token UID does not match the requested vault owner.")
        }

        synchronized(ownerVerificationLock) {
          if (generation != ownerVerificationGeneration) {
            throw SecurityException("Firebase session changed during native vault verification.")
          }
          ActiveSessionOwnerHolder.setActiveOwner(verifiedUid)
        }
        call.resolve(JSObject().put("ownerUid", verifiedUid))
      } catch (_: Exception) {
        synchronized(ownerVerificationLock) {
          if (generation == ownerVerificationGeneration) {
            ActiveSessionOwnerHolder.clearActiveOwner()
            discoveryCache.clear()
          }
        }
        call.reject(
          "Firebase identity verification failed. The native API Key Vault remains locked.",
          "OWNER_UNAUTHORIZED"
        )
      }
    }
  }

  /**
   * Verify the Firebase ID token with Identity Toolkit before trusting a JavaScript-supplied UID.
   * The Firebase Web API key is public project configuration; possession of it does not authenticate
   * a user. The returned localId is the identity used for native owner scoping.
   */
  private fun verifyFirebaseIdToken(
    idToken: String,
    firebaseApiKey: String,
    callId: String
  ): String {
    val encodedApiKey = URLEncoder.encode(firebaseApiKey, Charsets.UTF_8.name())
    val endpoint = "https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=$encodedApiKey"
    SsrfGuard.validateOutboundHttpsUrl(endpoint)

    val requestBody = JSONObject().put("idToken", idToken).toString()
      .toRequestBody("application/json; charset=utf-8".toMediaType())
    val request = Request.Builder()
      .url(endpoint)
      .post(requestBody)
      .build()

    val verificationCall = SsrfGuard.createPinnedOkHttpClient(timeoutMs = 10_000L)
      .newCall(request)
    inFlightOwnerVerificationCalls[callId] = verificationCall
    try {
      return verificationCall.execute().use { response ->
        val bodyText = NativeHttpSecurityPolicy.readBoundedBody(
          response.body,
          maxBytes = 256 * 1024
        )
        if (!response.isSuccessful) {
          throw SecurityException("Firebase ID token is invalid, expired, or unavailable.")
        }
        val users = JSONObject(bodyText).optJSONArray("users")
        val localId = users?.optJSONObject(0)?.optString("localId")?.trim().orEmpty()
        if (localId.isEmpty()) {
          throw SecurityException("Firebase identity response did not contain a user UID.")
        }
        localId
      }
    } finally {
      inFlightOwnerVerificationCalls.remove(callId, verificationCall)
    }
  }

  @PluginMethod
  fun listKeys(call: PluginCall) {
    pluginScope.launch {
      try {
        val uid = ActiveSessionOwnerHolder.requireAuthorizedOwner(call.getString("ownerUid"))
        val rows = dbHelper().listEncryptedApiKeys(uid)
        val arr = JSArray()
        rows.forEach { arr.put(it.toPublicJsObject()) }
        call.resolve(JSObject().put("keys", arr))
      } catch (sec: SecurityException) {
        call.reject(
          NativeKeyVaultPolicy.scrubSecretPatterns(sec.message ?: "Unauthorized key vault access."),
          "OWNER_UNAUTHORIZED"
        )
      } catch (err: Exception) {
        call.reject(
          NativeKeyVaultPolicy.scrubSecretPatterns(err.message ?: "Failed to load saved API keys."),
          "VAULT_ERROR"
        )
      }
    }
  }

  @PluginMethod
  fun saveKey(call: PluginCall) {
    pluginScope.launch {
      var secretBytes: ByteArray? = null
      var cleanSecret: String? = null
      try {
        val session = ActiveSessionOwnerHolder.requireAuthorizedSession(call.getString("ownerUid"))
        val uid = session.ownerUid
        val provider = NativeKeyVaultPolicy.requireSupportedProvider(call.getString("provider"))
        cleanSecret = NativeKeyVaultPolicy.validateRawSecret(call.getString("rawSecret"))
        val label = NativeKeyVaultPolicy.validateKeyLabel(call.getString("label"), provider)
        val providerLabel = NativeKeyVaultPolicy.validateOptionalProviderLabel(
          call.getString("providerLabel"),
          provider
        )
        val apiBaseUrl = if (provider == "Custom") {
          SsrfGuard.validateHttpsBaseUrl(call.getString("apiBaseUrl"), required = true)
        } else {
          null
        }

        val keyId = "KEY_${UUID.randomUUID().toString().replace("-", "").take(20).uppercase()}"
        val masked = NativeKeyVaultPolicy.maskApiKey(cleanSecret)
        val now = Instant.now().toString()

        ActiveSessionOwnerHolder.requireSessionStillValid(session)
        secretBytes = cleanSecret.toByteArray(Charsets.UTF_8)
        val sealed = KeystoreMasterKeyManager.sealApiKeySecret(uid, keyId, secretBytes)

        val row = EncryptedApiKeyRow(
          keyId = keyId,
          ownerUid = uid,
          provider = provider,
          maskedApiKey = masked,
          label = label,
          providerLabel = providerLabel,
          apiBaseUrl = apiBaseUrl,
          ciphertextB64 = sealed.ciphertextB64,
          ivB64 = sealed.ivB64,
          createdAt = now,
          updatedAt = now,
          lastTestedAt = null,
          connectionStatus = "untested"
        )

        ActiveSessionOwnerHolder.requireSessionStillValid(session)
        val saved = dbHelper().upsertEncryptedApiKey(row)
        discoveryCache.remove("$uid:$keyId")
        call.resolve(JSObject().put("key", saved.toPublicJsObject()))
      } catch (sec: SecurityException) {
        val secrets = listOfNotNull(cleanSecret)
        call.reject(
          NativeKeyVaultPolicy.scrubSecretPatterns(sec.message ?: "Unauthorized key vault access.", secrets),
          "OWNER_UNAUTHORIZED"
        )
      } catch (arg: IllegalArgumentException) {
        val secrets = listOfNotNull(cleanSecret)
        call.reject(
          NativeKeyVaultPolicy.scrubSecretPatterns(arg.message ?: "Invalid API key input.", secrets),
          "INVALID_ARGUMENT"
        )
      } catch (err: Exception) {
        val secrets = listOfNotNull(cleanSecret)
        call.reject(
          NativeKeyVaultPolicy.scrubSecretPatterns(err.message ?: "Failed to seal and save API key.", secrets),
          "VAULT_ERROR"
        )
      } finally {
        secretBytes?.let { Arrays.fill(it, 0.toByte()) }
        cleanSecret = null
      }
    }
  }

  @PluginMethod
  fun updateKey(call: PluginCall) {
    pluginScope.launch {
      var secretBytes: ByteArray? = null
      var cleanSecret: String? = null
      try {
        val session = ActiveSessionOwnerHolder.requireAuthorizedSession(call.getString("ownerUid"))
        val uid = session.ownerUid
        val keyId = call.getString("keyId")?.trim().orEmpty()
        if (keyId.isEmpty()) {
          throw IllegalArgumentException("API keyId is required.")
        }

        val helper = dbHelper()
        val existing = helper.getEncryptedApiKey(uid, keyId)
          ?: throw NoSuchElementException("API key \"$keyId\" was not found for the active account.")

        val data = call.data
        val nextLabel = if (data.has("label") && !data.isNull("label")) {
          NativeKeyVaultPolicy.validateKeyLabel(call.getString("label"), existing.provider)
        } else {
          existing.label
        }

        val nextProviderLabel = if (existing.provider == "Custom" && data.has("providerLabel")) {
          NativeKeyVaultPolicy.validateOptionalProviderLabel(
            if (data.isNull("providerLabel")) null else call.getString("providerLabel"),
            existing.provider
          )
        } else {
          existing.providerLabel
        }

        val nextBaseUrl = if (existing.provider == "Custom" && data.has("apiBaseUrl")) {
          val rawBase = if (data.isNull("apiBaseUrl")) null else call.getString("apiBaseUrl")
          SsrfGuard.validateHttpsBaseUrl(rawBase, required = true)
        } else {
          existing.apiBaseUrl
        }

        var nextMasked = existing.maskedApiKey
        var nextCiphertext = existing.ciphertextB64
        var nextIv = existing.ivB64
        var nextConnectionStatus = existing.connectionStatus
        var nextLastTestedAt = existing.lastTestedAt

        val rawSecretArg = if (data.has("rawSecret") && !data.isNull("rawSecret")) {
          call.getString("rawSecret")
        } else {
          null
        }
        if (!rawSecretArg.isNullOrBlank()) {
          cleanSecret = NativeKeyVaultPolicy.validateRawSecret(rawSecretArg)
          secretBytes = cleanSecret.toByteArray(Charsets.UTF_8)
          val sealed = KeystoreMasterKeyManager.sealApiKeySecret(uid, keyId, secretBytes)
          nextMasked = NativeKeyVaultPolicy.maskApiKey(cleanSecret)
          nextCiphertext = sealed.ciphertextB64
          nextIv = sealed.ivB64
          nextConnectionStatus = "untested"
          nextLastTestedAt = null
        }

        val updated = existing.copy(
          maskedApiKey = nextMasked,
          label = nextLabel,
          providerLabel = nextProviderLabel,
          apiBaseUrl = nextBaseUrl,
          ciphertextB64 = nextCiphertext,
          ivB64 = nextIv,
          updatedAt = Instant.now().toString(),
          lastTestedAt = nextLastTestedAt,
          connectionStatus = nextConnectionStatus
        )

        ActiveSessionOwnerHolder.requireSessionStillValid(session)
        val saved = helper.upsertEncryptedApiKey(updated)
        discoveryCache.remove("$uid:$keyId")
        call.resolve(JSObject().put("key", saved.toPublicJsObject()))
      } catch (sec: SecurityException) {
        val secrets = listOfNotNull(cleanSecret)
        call.reject(
          NativeKeyVaultPolicy.scrubSecretPatterns(sec.message ?: "Unauthorized key vault update.", secrets),
          "OWNER_UNAUTHORIZED"
        )
      } catch (missing: NoSuchElementException) {
        val secrets = listOfNotNull(cleanSecret)
        call.reject(
          NativeKeyVaultPolicy.scrubSecretPatterns(missing.message ?: "API key not found.", secrets),
          "KEY_NOT_FOUND"
        )
      } catch (arg: IllegalArgumentException) {
        val secrets = listOfNotNull(cleanSecret)
        call.reject(
          NativeKeyVaultPolicy.scrubSecretPatterns(arg.message ?: "Invalid API key update input.", secrets),
          "INVALID_ARGUMENT"
        )
      } catch (err: Exception) {
        val secrets = listOfNotNull(cleanSecret)
        call.reject(
          NativeKeyVaultPolicy.scrubSecretPatterns(err.message ?: "Failed to update API key.", secrets),
          "VAULT_ERROR"
        )
      } finally {
        secretBytes?.let { Arrays.fill(it, 0.toByte()) }
        cleanSecret = null
      }
    }
  }

  @PluginMethod
  fun deleteKey(call: PluginCall) {
    pluginScope.launch {
      try {
        val uid = ActiveSessionOwnerHolder.requireAuthorizedOwner(call.getString("ownerUid"))
        val keyId = call.getString("keyId")?.trim().orEmpty()
        if (keyId.isEmpty()) {
          throw IllegalArgumentException("API keyId is required.")
        }
        val deleted = dbHelper().deleteEncryptedApiKey(uid, keyId)
        discoveryCache.remove("$uid:$keyId")
        call.resolve(JSObject().put("deleted", deleted))
      } catch (sec: SecurityException) {
        call.reject(
          NativeKeyVaultPolicy.scrubSecretPatterns(sec.message ?: "Unauthorized key deletion."),
          "OWNER_UNAUTHORIZED"
        )
      } catch (arg: IllegalArgumentException) {
        call.reject(
          NativeKeyVaultPolicy.scrubSecretPatterns(arg.message ?: "Invalid key deletion request."),
          "INVALID_ARGUMENT"
        )
      } catch (err: Exception) {
        call.reject(
          NativeKeyVaultPolicy.scrubSecretPatterns(err.message ?: "Failed to delete API key."),
          "VAULT_ERROR"
        )
      }
    }
  }

  @PluginMethod
  fun testConnectionAndDiscoverModels(call: PluginCall) {
    pluginScope.launch {
      var unsealedBytes: ByteArray? = null
      var transientSecret: String? = null
      var row: EncryptedApiKeyRow? = null
      var session: ActiveSessionOwnerHolder.SessionSnapshot? = null
      val callTrackingId = UUID.randomUUID().toString()

      try {
        val authorizedSession = ActiveSessionOwnerHolder.requireAuthorizedSession(call.getString("ownerUid"))
        session = authorizedSession
        val uid = authorizedSession.ownerUid

        val keyId = call.getString("keyId")?.trim().orEmpty()
        if (keyId.isEmpty()) {
          throw IllegalArgumentException("API keyId is required.")
        }
        val refresh = call.getBoolean("refresh", true) ?: true

        val helper = dbHelper()
        val loaded = helper.getEncryptedApiKey(uid, keyId)
          ?: throw NoSuchElementException("API key \"$keyId\" was not found for the active account.")
        row = loaded

        val cacheKey = "$uid:$keyId"
        if (!refresh) {
          val cached = discoveryCache[cacheKey]
          if (cached != null && System.currentTimeMillis() < cached.expiresAtMs) {
            ActiveSessionOwnerHolder.requireSessionStillValid(authorizedSession)
            val resultObj = JSObject()
              .put("provider", loaded.provider)
              .put("keyId", loaded.keyId)
              .put("source", "live")
              .put("connectionStatus", "connected")
              .put("models", JSArray(cached.models.toString()))
              .put("discoveredAt", Instant.now().toString())
            call.resolve(
              JSObject()
                .put("result", resultObj)
                .put("key", loaded.toPublicJsObject())
            )
            return@launch
          }
        }

        ActiveSessionOwnerHolder.requireSessionStillValid(authorizedSession)
        unsealedBytes = KeystoreMasterKeyManager.unsealApiKeySecret(
          ownerUid = uid,
          keyId = loaded.keyId,
          ciphertextB64 = loaded.ciphertextB64,
          ivB64 = loaded.ivB64
        )
        transientSecret = String(unsealedBytes, Charsets.UTF_8)

        val endpoint = NativeModelCatalog.buildDiscoveryEndpoint(loaded.provider, loaded.apiBaseUrl)
        SsrfGuard.validateOutboundHttpsUrl(endpoint)

        val headersMap = NativeHttpSecurityPolicy.buildOutboundHeaders(
          provider = loaded.provider,
          secret = transientSecret,
          callerHeaders = mapOf("Accept" to "application/json")
        )

        val reqBuilder = Request.Builder().url(endpoint).get()
        headersMap.forEach { (k, v) -> reqBuilder.header(k, v) }

        ActiveSessionOwnerHolder.requireSessionStillValid(authorizedSession)
        val client = SsrfGuard.createPinnedOkHttpClient(timeoutMs = 15_000L)
        val okCall = client.newCall(reqBuilder.build())
        inFlightDiscoveryCalls[callTrackingId] = okCall
        if (!ActiveSessionOwnerHolder.isSessionValid(authorizedSession)) {
          okCall.cancel()
          ActiveSessionOwnerHolder.requireSessionStillValid(authorizedSession)
        }

        val discoveredModels = okCall.execute().use { response ->
          SsrfGuard.ensureNoRedirectStatus(response.code)
          val bodyText = NativeHttpSecurityPolicy.readBoundedBody(
            response.body,
            maxBytes = NativeHttpSecurityPolicy.MAX_DISCOVERY_BODY_BYTES
          )
          if (!response.isSuccessful) {
            val scrubbedBody = NativeKeyVaultPolicy.scrubSecretPatterns(
              bodyText.take(600),
              listOf(transientSecret)
            )
            throw IllegalStateException(
              "${loaded.provider} returned HTTP ${response.code}" +
                if (scrubbedBody.isNotBlank()) ": $scrubbedBody" else "."
            )
          }
          NativeModelCatalog.parseDiscoveredModels(loaded.provider, bodyText)
        }

        ActiveSessionOwnerHolder.requireSessionStillValid(authorizedSession)
        discoveryCache[cacheKey] = DiscoveryCacheEntry(
          models = discoveredModels,
          expiresAtMs = System.currentTimeMillis() + discoveryCacheTtlMs
        )

        val now = Instant.now().toString()
        val updatedRow = helper.upsertEncryptedApiKey(
          loaded.copy(
            connectionStatus = "connected",
            lastTestedAt = now,
            updatedAt = now
          )
        )

        val resultObj = JSObject()
          .put("provider", loaded.provider)
          .put("keyId", loaded.keyId)
          .put("source", "live")
          .put("connectionStatus", "connected")
          .put("models", JSArray(discoveredModels.toString()))
          .put("discoveredAt", now)

        call.resolve(
          JSObject()
            .put("result", resultObj)
            .put("key", updatedRow.toPublicJsObject())
        )
      } catch (sec: SecurityException) {
        val activeRow = row
        val sessionStillValid = ActiveSessionOwnerHolder.isSessionValid(session)
        val isHttpSecurityFailure = sessionStillValid && activeRow != null && transientSecret != null
        if (isHttpSecurityFailure && activeRow != null) {
          resolveDiscoveryFallback(call, activeRow, sec, transientSecret)
        } else {
          call.reject(
            NativeKeyVaultPolicy.scrubSecretPatterns(
              sec.message ?: "Unauthorized key discovery request.",
              listOfNotNull(transientSecret)
            ),
            "OWNER_UNAUTHORIZED"
          )
        }
      } catch (missing: NoSuchElementException) {
        call.reject(
          NativeKeyVaultPolicy.scrubSecretPatterns(
            missing.message ?: "API key not found.",
            listOfNotNull(transientSecret)
          ),
          "KEY_NOT_FOUND"
        )
      } catch (arg: IllegalArgumentException) {
        val activeRow = row
        val sessionStillValid = ActiveSessionOwnerHolder.isSessionValid(session)
        if (sessionStillValid && activeRow != null && transientSecret != null) {
          resolveDiscoveryFallback(call, activeRow, arg, transientSecret)
        } else {
          call.reject(
            NativeKeyVaultPolicy.scrubSecretPatterns(
              arg.message ?: "Invalid connection test request.",
              listOfNotNull(transientSecret)
            ),
            if (!sessionStillValid) "OWNER_UNAUTHORIZED" else "INVALID_ARGUMENT"
          )
        }
      } catch (err: Exception) {
        val activeRow = row
        val sessionStillValid = ActiveSessionOwnerHolder.isSessionValid(session)
        if (sessionStillValid && activeRow != null) {
          resolveDiscoveryFallback(call, activeRow, err, transientSecret)
        } else {
          call.reject(
            NativeKeyVaultPolicy.scrubSecretPatterns(
              err.message ?: "Connection test failed.",
              listOfNotNull(transientSecret)
            ),
            if (!sessionStillValid) "OWNER_UNAUTHORIZED" else "VAULT_ERROR"
          )
        }
      } finally {
        inFlightDiscoveryCalls.remove(callTrackingId)
        unsealedBytes?.let { Arrays.fill(it, 0.toByte()) }
        transientSecret = null
      }
    }
  }

  private fun resolveDiscoveryFallback(
    call: PluginCall,
    row: EncryptedApiKeyRow,
    err: Exception,
    transientSecret: String?
  ) {
    val now = Instant.now().toString()
    val updatedRow = try {
      dbHelper().upsertEncryptedApiKey(
        row.copy(
          connectionStatus = "failed",
          lastTestedAt = now,
          updatedAt = now
        )
      )
    } catch (_: Exception) {
      row.copy(connectionStatus = "failed", lastTestedAt = now, updatedAt = now)
    }

    val safeReason = NativeKeyVaultPolicy.scrubSecretPatterns(
      err.message ?: "Connection test failed.",
      listOfNotNull(transientSecret)
    )
    val fallbackModels = NativeModelCatalog.curatedFallbackModelsJson(row.provider)

    val resultObj = JSObject()
      .put("provider", row.provider)
      .put("keyId", row.keyId)
      .put("source", "curated_fallback")
      .put("connectionStatus", "failed")
      .put("models", JSArray(fallbackModels.toString()))
      .put("discoveredAt", now)
      .put("fallbackReason", safeReason)

    call.resolve(
      JSObject()
        .put("result", resultObj)
        .put("key", updatedRow.toPublicJsObject())
    )
  }
}
