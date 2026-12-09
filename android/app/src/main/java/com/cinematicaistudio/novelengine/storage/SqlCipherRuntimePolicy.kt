package com.cinematicaistudio.novelengine.storage

import androidx.sqlite.db.SupportSQLiteDatabase

/**
 * Guards the Android storage boundary against accidentally loading a different
 * SQLCipher native runtime than the repository's pinned 4.20.0 dependency.
 */
internal object SqlCipherRuntimePolicy {
  const val EXPECTED_VERSION = "4.20.0"

  fun requireSupportedVersion(reportedVersion: String?) {
    val version = reportedVersion?.trim()?.substringBefore(' ').orEmpty()
    if (version != EXPECTED_VERSION) {
      throw IllegalStateException(
        "Unsupported SQLCipher runtime version; encrypted storage initialization was stopped."
      )
    }
  }

  fun verifyDatabase(db: SupportSQLiteDatabase) {
    val reportedVersion = db.query("PRAGMA cipher_version").use { cursor ->
      if (!cursor.moveToFirst()) {
        throw IllegalStateException("SQLCipher runtime version verification failed.")
      }
      cursor.getString(0)
    }
    requireSupportedVersion(reportedVersion)
  }
}
