package com.cinematicaistudio.novelengine.plugins

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class UpdaterVersionPolicyTest {
  @Test
  fun numericVersionComparison_doesNotTreatOlderReleaseAsAnUpdate() {
    assertFalse(isRemoteVersionNewer("1.0.6", "1.0.1034"))
  }

  @Test
  fun numericVersionComparison_acceptsHigherPatchVersion() {
    assertTrue(isRemoteVersionNewer("1.0.1048", "1.0.1034"))
  }

  @Test
  fun numericVersionComparison_treatsEqualVersionsAsCurrent() {
    assertFalse(isRemoteVersionNewer("1.0.1034", "1.0.1034"))
  }

  @Test
  fun numericVersionComparison_failsClosedForInvalidVersions() {
    assertFalse(isRemoteVersionNewer("latest", "1.0.1034"))
  }
}
