package com.cinematicaistudio.novelengine.storage

import java.time.Instant
import org.junit.Assert.assertEquals
import org.junit.Assert.assertThrows
import org.junit.Test

class SqlCipherMonotonicVersionTest {
  @Test
  fun advancesVersionWhenClockIsEqualToExistingVersion() {
    val now = Instant.parse("2026-12-11T10:00:00Z")
    assertEquals(
      "2026-12-11T10:00:00.001Z",
      nextSqlCipherUpdatedAt(now, "2026-12-11T10:00:00Z")
    )
  }

  @Test
  fun advancesVersionWhenDeviceClockMovesBackwards() {
    val now = Instant.parse("2026-12-11T09:59:00Z")
    assertEquals(
      "2026-12-11T10:00:00.001Z",
      nextSqlCipherUpdatedAt(now, "2026-12-11T10:00:00Z")
    )
  }

  @Test
  fun preservesCurrentTimeWhenItIsAlreadyNewerThanStoredVersion() {
    val now = Instant.parse("2026-12-11T10:00:02Z")
    assertEquals(
      "2026-12-11T10:00:02Z",
      nextSqlCipherUpdatedAt(now, "2026-12-11T10:00:00Z")
    )
  }

  @Test
  fun rejectsStaleCasVersionWithoutFallingBackToUnconditionalWrite() {
    assertThrows(ProjectVersionConflictException::class.java) {
      requireExpectedSqlCipherVersion(
        "project-1",
        "2026-12-11T10:00:00Z",
        "2026-12-11T10:00:00.001Z"
      )
    }
  }

  @Test
  fun rejectsMalformedPersistedVersionInsteadOfResettingTheClock() {
    assertThrows(IllegalStateException::class.java) {
      nextSqlCipherUpdatedAt(Instant.parse("2026-12-11T10:00:00Z"), "not-an-instant")
    }
  }
}
