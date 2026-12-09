package com.cinematicaistudio.novelengine.storage

import org.junit.Assert.assertThrows
import org.junit.Test

class SqlCipherRuntimePolicyTest {

  @Test
  fun acceptsOnlyThePinnedSqlCipherRuntimeVersion() {
    SqlCipherRuntimePolicy.requireSupportedVersion("4.20.0")
    SqlCipherRuntimePolicy.requireSupportedVersion("4.20.0 community")
  }

  @Test
  fun rejectsMissingOrDifferentSqlCipherRuntimeVersions() {
    listOf(null, "", "4.19.0", "4.20.1", "5.0.0", "4.20.0.1").forEach { version ->
      assertThrows(IllegalStateException::class.java) {
        SqlCipherRuntimePolicy.requireSupportedVersion(version)
      }
    }
  }
}
