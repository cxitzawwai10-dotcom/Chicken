package com.cinematicaistudio.novelengine.plugins

import org.junit.Assert.assertEquals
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
  fun installedVersion_1_0_8HidesOlderRemote_1_0_6() {
    assertFalse(shouldOfferUpdate("1.0.6", 6L, "1.0.8", 8L))
  }

  @Test
  fun installedVersion_1_0_8ShowsNewerRemote_1_0_9() {
    assertTrue(shouldOfferUpdate("1.0.9", 9L, "1.0.8", 8L))
  }

  @Test
  fun installedVersion_requiresBothVersionNameAndVersionCodeToAdvance() {
    assertFalse(shouldOfferUpdate("1.0.9", 7L, "1.0.8", 8L))
    assertFalse(shouldOfferUpdate("1.0.7", 9L, "1.0.8", 8L))
  }

  @Test
  fun numericVersionComparison_failsClosedForInvalidVersions() {
    assertFalse(isRemoteVersionNewer("latest", "1.0.1034"))
  }
  @Test
  fun cleanInstall_10011AcceptsCanonicalBuildRun12() {
    val baseline = installedBaselineRun(10011L)
    assertEquals(11L, baseline)
    assertTrue(isBuildRunAllowed(12L, baseline))
  }

  @Test
  fun legacyUnixTimestampWatermarkMigratesToInstalledBaseline() {
    assertEquals(11L, normalizeHighestSeenRun(1796659981L, 10011L))
    assertEquals(11L, normalizeHighestSeenRun(1796661083L, 10011L))
    assertTrue(isBuildRunAllowed(12L, normalizeHighestSeenRun(1796659981L, 10011L)))
  }

  @Test
  fun genuineDowngradeIsRejectedByCanonicalRunWatermark() {
    assertFalse(isBuildRunAllowed(12L, normalizeHighestSeenRun(15L, 10011L)))
    assertEquals(15L, normalizeHighestSeenRun(15L, 10011L))
  }

  @Test
  fun legacyVersionCodeFallbackUsesCanonicalRunCoordinate() {
    assertEquals(12L, canonicalBuildRunFromVersionCode(10012L))
    assertEquals(0L, installedBaselineRun(1796659981L))
    assertEquals(0L, canonicalBuildRunFromVersionCode(1796659981L))
  }
}
