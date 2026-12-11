package com.cinematicaistudio.novelengine.storage

import java.time.Instant
import org.junit.Assert.assertEquals
import org.junit.Assert.assertThrows
import org.junit.Assert.assertEquals
import org.junit.Test

class SqlCipherMonotonicVersionTest {
  @Test
  fun SQL-01 advances version when clock is equal to existing version() {
    val now = Instant.parse("2026-12-11T10:00:00Z")
    assertEquals(
      "2026-12-11T10:00:00.001Z",
      nextSqlCipherUpdatedAt(now, "2026-12-11T10:00:00Z")
    )
  }

  @Test
  fun SQL-02 advances version when device clock moves backwards() {
    val now = Instant.parse("2026-12-11T09:59:00Z")
    assertEquals(
      "2026-12-11T10:00:00.001Z",
      nextSqlCipherUpdatedAt(now, "2026-12-11T10:00:00Z")
    )
  }

  @Test
  fun preserves current time when already newer than stored version() {
    val now = Instant.parse("2026-12-11T10:00:02Z")
    assertEquals(
      "2026-12-11T10:00:02Z",
      nextSqlCipherUpdatedAt(now, "2026-12-11T10:00:00Z")
    )
  }

  @Test
  fun SQL-03 rejects stale CAS version without unconditional fallback() {
    assertThrows(ProjectVersionConflictException::class.java) {
      requireExpectedSqlCipherVersion(
        "project-1",
        "2026-12-11T10:00:00Z",
        "2026-12-11T10:00:00.001Z"
      )
    }
  }

  @Test
  fun rejects malformed persisted version instead of resetting the clock() {
    assertThrows(IllegalStateException::class.java) {
      nextSqlCipherUpdatedAt(Instant.parse("2026-12-11T10:00:00Z"), "not-an-instant")
    }
  }
}
