package com.cinematicaistudio.novelengine.security

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import androidx.datastore.core.DataStore
import androidx.datastore.preferences.core.Preferences
import androidx.datastore.preferences.core.edit
import androidx.datastore.preferences.core.stringPreferencesKey
import androidx.datastore.preferences.preferencesDataStore
import java.io.File
import java.security.KeyStore
import java.security.SecureRandom
import java.util.Arrays
import java.util.UUID
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.runBlocking

private val Context.studioSecureKeyDataStore: DataStore<Preferences> by preferencesDataStore(
  name = "studio_secure_key_store"
)

data class SealedSecret(
  val ciphertextB64: String,
  val ivB64: String
)

/**
 * Transfers ownership of a mutable secret buffer only when the operation succeeds.
 * Any exception before ownership transfer clears the buffer before it escapes.
 */
internal fun <T> withSecretBufferTransferOnSuccess(
  secret: ByteArray,
  operation: (ByteArray) -> T
): T {
  var transferred = false
  try {
    val result = operation(secret)
    transferred = true
    return result
  } finally {
    if (!transferred) Arrays.fill(secret, 0.toByte())
  }
}

/**
 * Distinguishes an absent database-key record from a damaged partial record.
 * A partial record must never be treated as first-install state: doing so could
 * replace the key needed to decrypt an existing SQLCipher database.
 */
internal fun hasCompleteSealedDatabaseKey(ciphertextB64: String?, ivB64: String?): Boolean {
  val hasCiphertext = !ciphertextB64.isNullOrBlank()
  val hasIv = !ivB64.isNullOrBlank()
  if (hasCiphertext != hasIv) {
    throw IllegalStateException(
      "SQLCipher database key record is incomplete in DataStore. Existing local data was preserved."
    )
  }
  return hasCiphertext && hasIv
}

/**
 * Manages the Android Keystore AES-GCM-256 master key and Jetpack DataStore
 * persistence for the randomly generated 32-byte SQLCipher database key and
 * per-record BYOK API key encryption.
 *
 * SECURITY INVARIANTS:
 * - Master key lives inside AndroidKeyStore hardware-backed / TEE keystore.
 * - Sealed 32-byte DB key lives exclusively in Jetpack DataStore Preferences.
 * - Raw DB key never enters JavaScript, WebView, SharedPreferences, logs, or backups.
 * - API secrets are sealed with AAD bound to (ownerUid, keyId).
 */
object KeystoreMasterKeyManager {
  private const val ANDROID_KEYSTORE = "AndroidKeyStore"
  private const val MASTER_KEY_ALIAS = "CinematicAiStudioMasterKeyV1"
  private const val AES_GCM_TRANSFORMATION = "AES/GCM/NoPadding"
  private const val GCM_TAG_BITS = 128
  private const val DB_KEY_BYTES = 32
  private const val DB_KEY_AAD = "CinematicAiStudioDbKeyV1"

  private val PREF_DB_KEY_SEALED = stringPreferencesKey("db_key_sealed_b64")
  private val PREF_DB_KEY_IV = stringPreferencesKey("db_key_iv_b64")
  private val PREF_LOCAL_DEVICE_ID_SEALED = stringPreferencesKey("local_device_id_sealed_b64")
  private val PREF_LOCAL_DEVICE_ID_IV = stringPreferencesKey("local_device_id_iv_b64")
  private val lock = Any()
  private val secureRandom = SecureRandom()

  internal fun requireExistingMasterKeyEntry(entry: KeyStore.Entry?): SecretKey {
    return (entry as? KeyStore.SecretKeyEntry)?.secretKey
      ?: throw IllegalStateException(
        "Android Keystore master key is unavailable. Existing local data was preserved."
      )
  }

  private fun getExistingMasterKey(): SecretKey {
    val keyStore = KeyStore.getInstance(ANDROID_KEYSTORE).apply { load(null) }
    return requireExistingMasterKeyEntry(keyStore.getEntry(MASTER_KEY_ALIAS, null))
  }

  private fun getOrCreateMasterKey(): SecretKey {
    val keyStore = KeyStore.getInstance(ANDROID_KEYSTORE).apply { load(null) }
    val existing = keyStore.getEntry(MASTER_KEY_ALIAS, null) as? KeyStore.SecretKeyEntry
    if (existing != null) {
      return existing.secretKey
    }

    val spec = KeyGenParameterSpec.Builder(
      MASTER_KEY_ALIAS,
      KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT
    )
      .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
      .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
      .setKeySize(256)
      .setRandomizedEncryptionRequired(true)
      .build()

    val keyGenerator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, ANDROID_KEYSTORE)
    keyGenerator.init(spec)
    return keyGenerator.generateKey()
  }

  private fun encryptWithAad(plaintext: ByteArray, aad: ByteArray): SealedSecret {
    val masterKey = getOrCreateMasterKey()
    val cipher = Cipher.getInstance(AES_GCM_TRANSFORMATION)
    cipher.init(Cipher.ENCRYPT_MODE, masterKey)
    cipher.updateAAD(aad)
    val ciphertext = cipher.doFinal(plaintext)
    val iv = cipher.iv
    return SealedSecret(
      ciphertextB64 = Base64.encodeToString(ciphertext, Base64.NO_WRAP),
      ivB64 = Base64.encodeToString(iv, Base64.NO_WRAP)
    )
  }

  private fun decryptWithAad(sealed: SealedSecret, aad: ByteArray): ByteArray {
    // Decryption must never mint a replacement key: doing so would orphan existing ciphertext.
    val masterKey = getExistingMasterKey()
    val iv = Base64.decode(sealed.ivB64, Base64.NO_WRAP)
    val ciphertext = Base64.decode(sealed.ciphertextB64, Base64.NO_WRAP)
    val cipher = Cipher.getInstance(AES_GCM_TRANSFORMATION)
    cipher.init(Cipher.DECRYPT_MODE, masterKey, GCMParameterSpec(GCM_TAG_BITS, iv))
    cipher.updateAAD(aad)
    return cipher.doFinal(ciphertext)
  }

  /**
   * Retrieves the 32-byte SQLCipher key by unsealing it from Jetpack DataStore,
   * or generates & seals a fresh 32-byte key on first install.
   *
   * Never recreates a new key if an encrypted database already exists on disk or
   * if an existing sealed key fails to decrypt (fail-closed to protect data).
   */
  fun getOrCreateDatabaseKey(context: Context, dbFile: File): ByteArray = synchronized(lock) {
    val appContext = context.applicationContext
    val aad = DB_KEY_AAD.toByteArray(Charsets.UTF_8)

    val prefs = runBlocking { appContext.studioSecureKeyDataStore.data.first() }
    val existingCiphertext = prefs[PREF_DB_KEY_SEALED]
    val existingIv = prefs[PREF_DB_KEY_IV]

    if (hasCompleteSealedDatabaseKey(existingCiphertext, existingIv)) {
      val unsealed = try {
        decryptWithAad(SealedSecret(requireNotNull(existingCiphertext), requireNotNull(existingIv)), aad)
      } catch (err: Exception) {
        throw IllegalStateException(
          "Unable to unseal the SQLCipher database key from Android Keystore.",
          err
        )
      }
      if (unsealed.size != DB_KEY_BYTES) {
        Arrays.fill(unsealed, 0.toByte())
        throw IllegalStateException("Unsealed SQLCipher database key has invalid length.")
      }
      return@synchronized unsealed
    }

    if (dbFile.exists() && dbFile.length() > 0L) {
      throw IllegalStateException(
        "Encrypted SQLCipher database exists without a matching sealed key in DataStore."
      )
    }

    val rawKey = ByteArray(DB_KEY_BYTES)
    return@synchronized withSecretBufferTransferOnSuccess(rawKey) { key ->
      secureRandom.nextBytes(key)
      val sealed = encryptWithAad(key, aad)
      runBlocking {
        appContext.studioSecureKeyDataStore.edit { mutablePrefs ->
          mutablePrefs[PREF_DB_KEY_SEALED] = sealed.ciphertextB64
          mutablePrefs[PREF_DB_KEY_IV] = sealed.ivB64
        }
      }
      key
    }
  }

  /**
   * Returns a stable, Android-Keystore-sealed local owner identifier.
   *
   * A single existing on-device owner may be adopted unchanged to preserve its SQLCipher
   * rows and API-key AAD. The resulting identity is NOT a server credential and must never
   * authorize Gateway requests.
   * Existing values that are incomplete, malformed, or undecryptable fail closed rather
   * than silently generating a new owner and orphaning local data.
   */
  fun getOrCreateLocalDeviceOwnerUid(
    context: Context,
    existingOwnerUid: String? = null
  ): String = synchronized(lock) {
    val appContext = context.applicationContext
    val prefs = runBlocking { appContext.studioSecureKeyDataStore.data.first() }
    val existingCiphertext = prefs[PREF_LOCAL_DEVICE_ID_SEALED]
    val existingIv = prefs[PREF_LOCAL_DEVICE_ID_IV]
    val aad = "CinematicAiStudioLocalDeviceIdentityV1".toByteArray(Charsets.UTF_8)

    if (existingCiphertext != null || existingIv != null) {
      if (existingCiphertext.isNullOrBlank() || existingIv.isNullOrBlank()) {
        throw IllegalStateException(
          "Local device identity record is incomplete. Existing local data was preserved."
        )
      }
      val raw = try {
        decryptWithAad(SealedSecret(existingCiphertext, existingIv), aad)
      } catch (err: Exception) {
        throw IllegalStateException(
          "Unable to unseal the local device identity. Existing local data was preserved.",
          err
        )
      }
      try {
        val value = raw.toString(Charsets.UTF_8).trim()
        if (!value.matches(Regex("^[A-Za-z0-9_.:-]{1,128}$"))) {
          throw IllegalStateException(
            "Local device identity is invalid. Existing local data was preserved."
          )
        }
        val expectedExistingOwner = existingOwnerUid?.trim()?.takeIf { it.isNotEmpty() }
        if (expectedExistingOwner != null && value != expectedExistingOwner) {
          throw IllegalStateException(
            "The sealed local device identity does not match the existing data owner. Existing local data was preserved."
          )
        }
        return@synchronized value
      } finally {
        Arrays.fill(raw, 0.toByte())
      }
    }

    val adoptedOwner = existingOwnerUid?.trim()?.takeIf { it.isNotEmpty() }
    if (adoptedOwner != null && !adoptedOwner.matches(Regex("^[A-Za-z0-9_.:-]{1,128}$"))) {
      throw IllegalStateException(
        "Existing local data owner identifier is unsupported. Existing local data was preserved."
      )
    }
    val identity = adoptedOwner ?: "device_${UUID.randomUUID()}"
    val raw = identity.toByteArray(Charsets.UTF_8)
    try {
      val sealed = encryptWithAad(raw, aad)
      runBlocking {
        appContext.studioSecureKeyDataStore.edit { mutablePrefs ->
          mutablePrefs[PREF_LOCAL_DEVICE_ID_SEALED] = sealed.ciphertextB64
          mutablePrefs[PREF_LOCAL_DEVICE_ID_IV] = sealed.ivB64
        }
      }
    } finally {
      Arrays.fill(raw, 0.toByte())
    }
    identity
  }

  fun sealApiKeySecret(ownerUid: String, keyId: String, rawSecretBytes: ByteArray): SealedSecret {
    val cleanOwner = ownerUid.trim()
    val cleanKeyId = keyId.trim()
    require(cleanOwner.isNotEmpty() && cleanKeyId.isNotEmpty()) {
      "ownerUid and keyId are required to seal an API key."
    }
    val aad = "api_key:$cleanOwner:$cleanKeyId".toByteArray(Charsets.UTF_8)
    return try {
      encryptWithAad(rawSecretBytes, aad)
    } finally {
      Arrays.fill(rawSecretBytes, 0.toByte())
    }
  }

  fun unsealApiKeySecret(
    ownerUid: String,
    keyId: String,
    ciphertextB64: String,
    ivB64: String
  ): ByteArray {
    val cleanOwner = ownerUid.trim()
    val cleanKeyId = keyId.trim()
    require(cleanOwner.isNotEmpty() && cleanKeyId.isNotEmpty()) {
      "ownerUid and keyId are required to unseal an API key."
    }
    val aad = "api_key:$cleanOwner:$cleanKeyId".toByteArray(Charsets.UTF_8)
    return decryptWithAad(SealedSecret(ciphertextB64, ivB64), aad)
  }
}
