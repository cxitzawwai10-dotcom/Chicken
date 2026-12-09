package com.cinematicaistudio.novelengine.security

import java.security.KeyStore
import javax.crypto.spec.SecretKeySpec
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class DatabaseKeyRecordPolicyTest {

  @Test
  fun absentKeyRecordIsRecognizedOnlyWhenBothValuesAreMissing() {
    assertFalse(hasCompleteSealedDatabaseKey(null, null))
    assertFalse(hasCompleteSealedDatabaseKey("", ""))
    assertFalse(hasCompleteSealedDatabaseKey("  ", null))
  }

  @Test
  fun completeKeyRecordRequiresBothCiphertextAndIv() {
    assertTrue(hasCompleteSealedDatabaseKey("sealed-ciphertext", "sealed-iv"))
  }

  @Test
  fun partialKeyRecordFailsClosedInsteadOfGeneratingReplacementKey() {
    val incompleteRecords = listOf(
      Pair("sealed-ciphertext", null),
      Pair(null, "sealed-iv"),
      Pair("sealed-ciphertext", ""),
      Pair("", "sealed-iv")
    )

    incompleteRecords.forEach { (ciphertext, iv) ->
      try {
        hasCompleteSealedDatabaseKey(ciphertext, iv)
        throw AssertionError("Expected incomplete SQLCipher key record to fail closed.")
      } catch (error: IllegalStateException) {
        assertTrue(error.message.orEmpty().contains("Existing local data was preserved"))
      }
    }
  }

  @Test
  fun missingKeystoreMasterKeyEntryFailsClosedWithoutCreatingReplacement() {
    try {
      KeystoreMasterKeyManager.requireExistingMasterKeyEntry(null)
      throw AssertionError("Expected a missing Android Keystore key to fail closed.")
    } catch (error: IllegalStateException) {
      assertTrue(error.message.orEmpty().contains("Existing local data was preserved"))
    }
  }

  @Test
  fun existingKeystoreMasterKeyEntryIsUsedForDecryption() {
    val expected = SecretKeySpec(ByteArray(32) { it.toByte() }, "AES")
    val resolved = KeystoreMasterKeyManager.requireExistingMasterKeyEntry(
      KeyStore.SecretKeyEntry(expected)
    )
    assertEquals(expected, resolved)
  }
}
