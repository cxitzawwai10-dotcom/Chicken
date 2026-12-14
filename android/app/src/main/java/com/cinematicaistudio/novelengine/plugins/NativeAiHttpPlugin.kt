package com.cinematicaistudio.novelengine.plugins

import com.cinematicaistudio.novelengine.security.ActiveSessionOwnerHolder
import com.cinematicaistudio.novelengine.security.KeystoreMasterKeyManager
import com.cinematicaistudio.novelengine.security.SsrfGuard
import com.cinematicaistudio.novelengine.storage.StudioSqlCipherOpenHelper
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import java.io.IOException
import java.io.InterruptedIOException
import java.net.SocketTimeoutException
import java.util.Arrays
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicReference
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody

/**
 * Native Capacitor bridge for direct HTTPS AI requests from Android via OkHttp.
 *
 * SECURITY INVARIANTS:
 * - JavaScript passes keyId + ownerUid ONLY (never raw API keys).
 * - ActiveSessionOwnerHolder enforces fail-closed active owner validation.
 * - Unseals the matching owner-scoped API key inside native memory only for the duration
 *   of request construction, injects the provider auth header in OkHttp, and zeroes bytes.
 * - Strips caller-supplied auth headers, blocks 3xx redirects, enforces SsrfSafeDns & TLS,
 *   caps response body reads, and scrubs secrets from all errors/headers/logs.
 */
@CapacitorPlugin(name = "NativeAiHttp")
class NativeAiHttpPlugin : Plugin() {
  private val pluginScope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
  private val callRegistry = ActiveHttpCallRegistry()

  private val ownerTransitionListener = ActiveSessionOwnerHolder.TransitionListener { _, _, _ ->
    callRegistry.cancelAll()
  }

  override fun load() {
    super.load()
    ActiveSessionOwnerHolder.registerTransitionListener(ownerTransitionListener)
  }

  override fun handleOnDestroy() {
    ActiveSessionOwnerHolder.unregisterTransitionListener(ownerTransitionListener)
    callRegistry.close()
    pluginScope.cancel()
    super.handleOnDestroy()
  }

  private fun parseCallerHeaders(headersObj: JSObject?): Map<String, String> {
    if (headersObj == null) return emptyMap()
    if (headersObj.length() > NativeHttpSecurityPolicy.MAX_CALLER_HEADERS) {
      throw IllegalArgumentException("Native AI request contains too many headers.")
    }
    val map = LinkedHashMap<String, String>()
    val iter = headersObj.keys()
    while (iter.hasNext()) {
      val key = iter.next()
      if (!headersObj.isNull(key)) {
        val rawValue = headersObj.opt(key)
        val value = rawValue as? String
          ?: throw IllegalArgumentException("Native AI request header values must be strings.")
        if (value.isNotEmpty()) map[key] = value
      }
    }
    return map
  }

  private fun readOptionalTimeout(
    call: PluginCall,
    name: String,
    minMs: Long,
    maxMs: Long
  ): Long? {
    if (call.data.isNull(name)) return null
    val raw = call.data.opt(name)
    val number = raw as? Number
      ?: throw IllegalArgumentException(name + " must be an integer number of milliseconds.")
    val doubleValue = number.toDouble()
    if (!doubleValue.isFinite() || doubleValue % 1.0 != 0.0) {
      throw IllegalArgumentException(name + " must be an integer number of milliseconds.")
    }
    val value = number.toLong()
    return NativeHttpSecurityPolicy.validateTimeout(name, value, minMs, maxMs)
  }

  private fun emitStreamEvent(
    requestId: String,
    type: String,
    status: Int? = null,
    headers: Map<String, String>? = null,
    data: String? = null,
    message: String? = null,
    code: String? = null,
    timedOutPhase: String? = null
  ) {
    val payload = JSObject()
      .put("requestId", requestId)
      .put("type", type)
    if (status != null) payload.put("status", status)
    if (headers != null) {
      val headersJs = JSObject()
      headers.forEach { (k, v) -> headersJs.put(k, v) }
      payload.put("headers", headersJs)
    }
    if (data != null) payload.put("data", data)
    if (message != null) payload.put("message", message)
    if (code != null) payload.put("code", code)
    if (timedOutPhase != null) payload.put("timedOutPhase", timedOutPhase)
    notifyListeners("streamEvent", payload)
  }

  private fun runOutboundRequest(call: PluginCall, streamingMode: Boolean) {
    pluginScope.launch {
      val requestId = call.getString("requestId")?.trim().orEmpty()
      var unsealedBytes: ByteArray? = null
      var transientSecret: String? = null
      var okHttpCall: okhttp3.Call? = null
      var session: ActiveSessionOwnerHolder.SessionSnapshot? = null
      val responseStarted = AtomicBoolean(false)
      val timedOutPhase = AtomicReference<String?>(null)
      var startTimeoutJob: Job? = null
      var overallTimeoutJob: Job? = null
      var overallTimeoutMs = NativeHttpSecurityPolicy.DEFAULT_STANDARD_OVERALL_TIMEOUT_MS

      try {
        val authorizedSession = ActiveSessionOwnerHolder.requireAuthorizedSession(call.getString("ownerUid"))
        session = authorizedSession
        val uid = authorizedSession.ownerUid

        if (requestId.isEmpty() || requestId.length > NativeHttpSecurityPolicy.MAX_REQUEST_ID_LENGTH) {
          throw IllegalArgumentException("A valid requestId of 128 characters or fewer is required for native AI transport.")
        }
        val keyId = call.getString("keyId")?.trim().orEmpty()
        if (keyId.isEmpty()) {
          throw IllegalArgumentException("API keyId is required for native AI transport.")
        }

        val provider = NativeKeyVaultPolicy.requireSupportedProvider(call.getString("provider"))
        val rawUrl = call.getString("url")?.trim().orEmpty()
        val method = call.getString("method")?.trim()?.uppercase().orEmpty()
        NativeHttpSecurityPolicy.validateRequestMethod(method)

        val customBaseUrl = if (call.data.isNull("customBaseUrl")) null else call.getString("customBaseUrl")
        val legacyTimeoutMs = readOptionalTimeout(call, "timeoutMs", 1_000L, 300_000L)
        val responseStartTimeoutMs = readOptionalTimeout(
          call, "responseStartTimeoutMs", 1_000L, 120_000L
        ) ?: legacyTimeoutMs?.coerceAtMost(120_000L)
          ?: if (provider == "Custom") NativeHttpSecurityPolicy.DEFAULT_CUSTOM_RESPONSE_START_TIMEOUT_MS else NativeHttpSecurityPolicy.DEFAULT_RESPONSE_START_TIMEOUT_MS
        overallTimeoutMs = readOptionalTimeout(
          call, "overallTimeoutMs", 5_000L, 300_000L
        ) ?: legacyTimeoutMs?.coerceAtLeast(5_000L)
          ?: if (provider == "Custom") NativeHttpSecurityPolicy.DEFAULT_OVERALL_TIMEOUT_MS else NativeHttpSecurityPolicy.DEFAULT_STANDARD_OVERALL_TIMEOUT_MS

        // Reject malformed request metadata before touching the encrypted key vault.
        val rawBodyJson = if (call.data.isNull("bodyJson")) {
          null
        } else {
          call.data.opt("bodyJson") as? String
            ?: throw IllegalArgumentException("Native AI request body must be a JSON string.")
        }
        val bodyJson = NativeHttpSecurityPolicy.validateRequestBody(method, rawBodyJson)
        val callerHeaders = NativeHttpSecurityPolicy.sanitizeCallerHeaders(
          parseCallerHeaders(call.getObject("headers"))
        )

        // Validate caller URL + provider endpoint rules first.
        SsrfGuard.validateProviderRequestUrl(provider, rawUrl, customBaseUrl)

        val helper = StudioSqlCipherOpenHelper.getInstance(context.applicationContext)
        val row = helper.getEncryptedApiKey(uid, keyId)
          ?: throw NoSuchElementException("API key \"$keyId\" was not found for the active account.")

        if (row.provider != provider) {
          throw SecurityException(
            "Selected API key belongs to ${row.provider}, not $provider."
          )
        }

        // Defense-in-depth for Custom provider: validate URL against the stored encrypted key's apiBaseUrl
        if (provider == "Custom" || provider == "OpenAI") {
          SsrfGuard.validateProviderRequestUrl(provider, rawUrl, row.apiBaseUrl)
        }

        ActiveSessionOwnerHolder.requireSessionStillValid(authorizedSession)
        unsealedBytes = KeystoreMasterKeyManager.unsealApiKeySecret(
          ownerUid = uid,
          keyId = row.keyId,
          ciphertextB64 = row.ciphertextB64,
          ivB64 = row.ivB64
        )
        transientSecret = String(unsealedBytes, Charsets.UTF_8)

        val outboundHeaders = NativeHttpSecurityPolicy.buildOutboundHeaders(
          provider = provider,
          secret = transientSecret,
          callerHeaders = callerHeaders
        )

        val reqBuilder = Request.Builder().url(rawUrl)
        outboundHeaders.forEach { (k, v) -> reqBuilder.header(k, v) }

        if (method == "POST") {
          val mediaType = "application/json; charset=utf-8".toMediaType()
          reqBuilder.post(requireNotNull(bodyJson).toRequestBody(mediaType))
        } else {
          reqBuilder.get()
        }

        ActiveSessionOwnerHolder.requireSessionStillValid(authorizedSession)
        val client = SsrfGuard.createTwoPhasePinnedOkHttpClient(responseStartTimeoutMs, overallTimeoutMs)
        val preparedCall = client.newCall(reqBuilder.build())
        okHttpCall = preparedCall
        callRegistry.registerAndCheckPreCancelled(requestId, preparedCall)

        // Re-verify in case account switched concurrently during registration
        if (!ActiveSessionOwnerHolder.isSessionValid(authorizedSession)) {
          preparedCall.cancel()
          ActiveSessionOwnerHolder.requireSessionStillValid(authorizedSession)
        }

        // Phase 1 timer: 10s response start timeout (headers / first stream chunk)
        startTimeoutJob = pluginScope.launch {
          delay(responseStartTimeoutMs)
          if (!responseStarted.get()) {
            timedOutPhase.compareAndSet(null, "response_start")
            preparedCall.cancel()
          }
        }

        val markStarted = {
          if (responseStarted.compareAndSet(false, true)) {
            startTimeoutJob?.cancel()
            // Phase 2 timer: 60s overall timeout measured AFTER response begins
            overallTimeoutJob = pluginScope.launch {
              delay(overallTimeoutMs)
              timedOutPhase.compareAndSet(null, "overall")
              preparedCall.cancel()
            }
          }
        }

        val secrets = listOf(transientSecret)
        val (statusCode, responseHeaders, responseBody) = preparedCall.execute().use { response ->
          SsrfGuard.ensureNoRedirectStatus(response.code)
          markStarted()
          val safeHeaders = NativeHttpSecurityPolicy.sanitizeResponseHeaders(response.headers, secrets)

          if (streamingMode && response.code in 200..299) {
            ActiveSessionOwnerHolder.withAuthorizedSessionDispatch(authorizedSession) {
              emitStreamEvent(
                requestId = requestId,
                type = "headers",
                status = response.code,
                headers = safeHeaders
              )
            }
            NativeHttpSecurityPolicy.streamBoundedLines(
              body = response.body,
              secretsToScrub = secrets,
              maxBytes = NativeHttpSecurityPolicy.MAX_RESPONSE_BODY_BYTES,
              isCancelled = {
                preparedCall.isCanceled() || !ActiveSessionOwnerHolder.isSessionValid(authorizedSession)
              },
              onLine = { lineChunk ->
                ActiveSessionOwnerHolder.withAuthorizedSessionDispatch(authorizedSession) {
                  emitStreamEvent(
                    requestId = requestId,
                    type = "chunk",
                    data = lineChunk
                  )
                }
              }
            )
            ActiveSessionOwnerHolder.withAuthorizedSessionDispatch(authorizedSession) {
              emitStreamEvent(
                requestId = requestId,
                type = "done",
                status = response.code
              )
            }
            Triple(response.code, safeHeaders, "")
          } else {
            val rawBody = NativeHttpSecurityPolicy.readBoundedBody(
              response.body,
              maxBytes = NativeHttpSecurityPolicy.MAX_RESPONSE_BODY_BYTES
            )
            val safeBody = NativeKeyVaultPolicy.scrubSecretPatterns(rawBody, secrets)
            Triple(response.code, safeHeaders, safeBody)
          }
        }

        ActiveSessionOwnerHolder.requireSessionStillValid(authorizedSession)

        val headersJs = JSObject()
        responseHeaders.forEach { (k, v) -> headersJs.put(k, v) }

        ActiveSessionOwnerHolder.withAuthorizedSessionDispatch(authorizedSession) {
          call.resolve(
            JSObject()
              .put("status", statusCode)
              .put("headers", headersJs)
              .put("body", responseBody)
          )
        }
      } catch (sec: SecurityException) {
        val msg = NativeKeyVaultPolicy.scrubSecretPatterns(
          sec.message ?: "Unauthorized or blocked outbound AI request.",
          listOfNotNull(transientSecret)
        )
        if (streamingMode) {
          emitStreamEvent(requestId = requestId, type = "error", status = 403, message = msg, code = "SECURITY_ERROR")
        }
        call.reject(msg, "SECURITY_ERROR")
      } catch (missing: NoSuchElementException) {
        val msg = NativeKeyVaultPolicy.scrubSecretPatterns(
          missing.message ?: "API key not found.",
          listOfNotNull(transientSecret)
        )
        if (streamingMode) {
          emitStreamEvent(requestId = requestId, type = "error", status = 404, message = msg, code = "KEY_NOT_FOUND")
        }
        call.reject(msg, "KEY_NOT_FOUND")
      } catch (arg: IllegalArgumentException) {
        val msg = NativeKeyVaultPolicy.scrubSecretPatterns(
          arg.message ?: "Invalid native HTTP request.",
          listOfNotNull(transientSecret)
        )
        if (streamingMode) {
          emitStreamEvent(requestId = requestId, type = "error", status = 400, message = msg, code = "INVALID_REQUEST")
        }
        call.reject(msg, "INVALID_REQUEST")
      } catch (timeout: SocketTimeoutException) {
        val sessionInvalidated = session != null && !ActiveSessionOwnerHolder.isSessionValid(session)
        val phase = timedOutPhase.get() ?: if (responseStarted.get()) "overall" else "response_start"
        val code = if (sessionInvalidated) "REQUEST_ABORTED" else "REQUEST_TIMEOUT"
        val defaultTimeoutMsg =
          if (phase == "response_start") {
            "Response did not start within 10s threshold."
          } else {
            "Request exceeded the configured overall timeout after response began."
          }
        val msg = NativeKeyVaultPolicy.scrubSecretPatterns(
          timeout.message?.takeIf { it.isNotBlank() }?.let { "$defaultTimeoutMsg ($it)" } ?: defaultTimeoutMsg,
          listOfNotNull(transientSecret)
        )
        if (streamingMode && code == "REQUEST_TIMEOUT") {
          emitStreamEvent(
            requestId = requestId,
            type = "error",
            status = 504,
            message = msg,
            code = code,
            timedOutPhase = phase
          )
        }
        call.reject(msg, code)
      } catch (io: IOException) {
        val sessionInvalidated = session != null && !ActiveSessionOwnerHolder.isSessionValid(session)
        val timeoutPhase = timedOutPhase.get()
        val wasCancelled = sessionInvalidated ||
          (timeoutPhase == null && (okHttpCall?.isCanceled() == true || io.message?.contains("cancel", ignoreCase = true) == true))
        val code = when {
          timeoutPhase != null -> "REQUEST_TIMEOUT"
          wasCancelled -> "REQUEST_ABORTED"
          io is InterruptedIOException -> "REQUEST_TIMEOUT"
          else -> "NETWORK_ERROR"
        }
        val fallbackMsg = when {
          sessionInvalidated -> "Authenticated session changed during native HTTPS request."
          timeoutPhase == "response_start" -> "Response did not start within 10s threshold."
          timeoutPhase == "overall" -> "Request exceeded ${overallTimeoutMs / 1000L}s overall timeout after response began."
          wasCancelled -> "Request cancelled."
          else -> "Native HTTPS network failure."
        }
        val msg = NativeKeyVaultPolicy.scrubSecretPatterns(
          io.message?.takeIf { timeoutPhase == null && !sessionInvalidated } ?: fallbackMsg,
          listOfNotNull(transientSecret)
        )
        if (streamingMode && !wasCancelled) {
          emitStreamEvent(
            requestId = requestId,
            type = "error",
            status = if (code == "REQUEST_TIMEOUT") 504 else 502,
            message = msg,
            code = code,
            timedOutPhase = timeoutPhase
          )
        }
        call.reject(msg, code)
      } catch (err: Exception) {
        val msg = NativeKeyVaultPolicy.scrubSecretPatterns(
          err.message ?: "Native AI HTTPS request failed.",
          listOfNotNull(transientSecret)
        )
        if (streamingMode) {
          emitStreamEvent(requestId = requestId, type = "error", status = 500, message = msg, code = "NATIVE_HTTP_ERROR")
        }
        call.reject(msg, "NATIVE_HTTP_ERROR")
      } finally {
        startTimeoutJob?.cancel()
        overallTimeoutJob?.cancel()
        if (requestId.isNotEmpty()) {
          callRegistry.unregister(requestId, okHttpCall)
        }
        unsealedBytes?.let { Arrays.fill(it, 0.toByte()) }
        transientSecret = null
      }
    }
  }

  @PluginMethod
  fun executeRequest(call: PluginCall) {
    runOutboundRequest(call, streamingMode = false)
  }

  @PluginMethod
  fun streamRequest(call: PluginCall) {
    runOutboundRequest(call, streamingMode = true)
  }

  @PluginMethod
  fun cancelRequest(call: PluginCall) {
    val requestId = call.getString("requestId")?.trim().orEmpty()
    if (requestId.isEmpty()) {
      call.resolve(JSObject().put("cancelled", false))
      return
    }
    val cancelled = callRegistry.cancel(requestId)
    call.resolve(JSObject().put("cancelled", cancelled))
  }
}
