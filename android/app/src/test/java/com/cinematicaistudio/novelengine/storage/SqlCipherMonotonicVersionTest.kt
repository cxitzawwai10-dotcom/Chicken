package com.cinematicaistudio.novelengine.storage

import java.time.Instant
import org.junit.Assert.assertEquals
import org.junit.Assert.assertThrows
import org.junit.Test

class SqlCipherMonotonicVersionTest {
  // SQL-01: equal clock values must still advance the CAS version.
  @Test
  fun sql01AdvancesVersionWhenClockEqualsExistingVersion() {
    val now = Instant.parse("2026-12-11T10:00:00Z")
    assertEquals(
      "2026-12-11T10:00:00.001Z",
      nextSqlCipherUpdatedAt(now, "2026-12-11T10:00:00Z")
    )
  }

  // SQL-02: a backwards device clock must not move the stored version backwards.
  @Test
  fun sql02AdvancesVersionWhenDeviceClockMovesBackwards() {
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

  // SQL-03: stale expectedUpdatedAt must fail closed, without unconditional retry.
  @Test
  fun sql03RejectsStaleCasVersionWithoutUnconditionalFallback() {
    assertThrows(ProjectVersionConflictException::class.java) {
      requireExpectedSqlCipherVersion(
        "project-1",
        "2026-12-11T10:00:00Z",
        "2026-12-11T10:00:00.001Z"
      )
    }
  }

  // SQL-04: a payload owned by another account must be rejected.
  @Test
  fun sql04RejectsCrossAccountProjectOwnerInSqlCipherSavePayload() {
    assertThrows(SecurityException::class.java) {
      requireSqlCipherProjectOwner("project-1", "owner-A", "owner-B")
    }
    requireSqlCipherProjectOwner("project-1", "owner-A", "owner-A")
    requireSqlCipherProjectOwner("project-1", "owner-A", null)
  }

  @Test
  fun rejectsMalformedPersistedVersionInsteadOfResettingTheClock() {
    assertThrows(IllegalStateException::class.java) {
      nextSqlCipherUpdatedAt(Instant.parse("2026-12-11T10:00:00Z"), "not-an-instant")
    }
  }
}
