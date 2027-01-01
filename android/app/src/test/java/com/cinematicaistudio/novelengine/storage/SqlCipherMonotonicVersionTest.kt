package com.cinematicaistudio.novelengine.storage

import java.time.Instant
import org.junit.Assert.assertEquals
import org.junit.Assert.assertThrows
import org.json.JSONArray
import org.json.JSONObject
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

  private fun makeHookBankRecord(ownerUid: String, hookId: String = "hook_durable_001"): JSONObject {
    val hook = JSONObject()
      .put("id", "H1")
      .put("title", "The Rain Archive")
      .put("genre", "Mystery")
      .put("location", "Mandalay")
      .put("protagonist_name", "Mya")
      .put("hook", "Mya must cross the flooded market before the evidence disappears.")
    return JSONObject()
      .put("owner_uid", ownerUid)
      .put("hook_id", hookId)
      .put("hook", hook)
      .put("status", "saved")
      .put("source_project_id", JSONObject.NULL)
      .put("used_project_ids", JSONArray())
      .put("created_at", "2026-12-31T10:00:00.000Z")
      .put("updated_at", "2026-12-31T10:00:00.000Z")
  }

  @Test
  fun hookBankRejectsForeignOwnersAndTransientSlotIds() {
    assertThrows(SecurityException::class.java) {
      validateSqlCipherHookBankRecord("owner-A", makeHookBankRecord("owner-B"))
    }
    assertThrows(SecurityException::class.java) {
      validateSqlCipherHookBankRecord("123", makeHookBankRecord("123").put("owner_uid", 123))
    }
    assertThrows(IllegalArgumentException::class.java) {
      validateSqlCipherHookBankRecord("owner-A", makeHookBankRecord("owner-A", "H1"))
    }
    val valid = validateSqlCipherHookBankRecord("owner-A", makeHookBankRecord("owner-A"))
    assertEquals("owner-A", valid.getString("owner_uid"))
    assertEquals("hook_durable_001", valid.getString("hook_id"))
    assertEquals("H1", valid.getJSONObject("hook").getString("id"))
  }

  @Test
  fun hookBankSavePreservesArchivedStatusAndUsedProjectHistory() {
    val existing = makeHookBankRecord("owner-A")
      .put("status", "archived")
      .put("used_project_ids", JSONArray().put("PROJECT_OLD").put("PROJECT_ARCHIVE"))
    val staleIncoming = makeHookBankRecord("owner-A")
      .put("status", "saved")
      .put("used_project_ids", JSONArray())
    val merged = validateSqlCipherHookBankRecord(
      "owner-A",
      preserveSqlCipherHookBankLifecycleState(existing, staleIncoming)
    )
    assertEquals("archived", merged.getString("status"))
    val usedProjects = merged.getJSONArray("used_project_ids")
    assertEquals(2, usedProjects.length())
    assertEquals("PROJECT_OLD", usedProjects.getString(0))
    assertEquals("PROJECT_ARCHIVE", usedProjects.getString(1))

    val promotion = preserveSqlCipherHookBankLifecycleState(
      makeHookBankRecord("owner-A"),
      makeHookBankRecord("owner-A").put("status", "used").put("used_project_ids", JSONArray().put("PROJECT_NEW"))
    )
    assertEquals("used", promotion.getString("status"))
    assertEquals("PROJECT_NEW", promotion.getJSONArray("used_project_ids").getString(0))
  }

  @Test
  fun hookBankRejectsCaseInsensitiveTransientSlotIdsAfterTrim() {
    for (hookId in listOf("h1", " h5 ")) {
      assertThrows(IllegalArgumentException::class.java) {
        validateSqlCipherHookBankRecord("owner-A", makeHookBankRecord("owner-A", hookId))
      }
    }
  }

  @Test
  fun hookBankRequiresCanonicalUtcTimestampsForCreatedAndUpdatedAt() {
    val missingMilliseconds = makeHookBankRecord("owner-A")
      .put("created_at", "2026-12-31T10:00:00Z")
    assertThrows(IllegalArgumentException::class.java) {
      validateSqlCipherHookBankRecord("owner-A", missingMilliseconds)
    }

    val offsetTimestamp = makeHookBankRecord("owner-A")
      .put("updated_at", "2026-12-31T11:00:00.000+01:00")
    assertThrows(IllegalArgumentException::class.java) {
      validateSqlCipherHookBankRecord("owner-A", offsetTimestamp)
    }

    val invalidCalendarDate = makeHookBankRecord("owner-A")
      .put("created_at", "2026-02-30T10:00:00.000Z")
    assertThrows(IllegalArgumentException::class.java) {
      validateSqlCipherHookBankRecord("owner-A", invalidCalendarDate)
    }

    val valid = validateSqlCipherHookBankRecord("owner-A", makeHookBankRecord("owner-A"))
    assertEquals("2026-12-31T10:00:00.000Z", valid.getString("created_at"))
    assertEquals("2026-12-31T10:00:00.000Z", valid.getString("updated_at"))
  }

  @Test
  fun hookBankRejectsMalformedPayloadAndOversizedJson() {
    val malformed = makeHookBankRecord("owner-A")
    malformed.put("updated_at", "not-an-instant")
    assertThrows(IllegalArgumentException::class.java) {
      validateSqlCipherHookBankRecord("owner-A", malformed)
    }

    val oversized = makeHookBankRecord("owner-A")
    val usedProjectIds = JSONArray()
    repeat(500) { index ->
      usedProjectIds.put("PROJECT_" + index + "_" + "x".repeat(240))
    }
    oversized.put("used_project_ids", usedProjectIds)
    assertThrows(IllegalArgumentException::class.java) {
      validateSqlCipherHookBankRecord("owner-A", oversized)
    }
  }

  @Test
  fun rejectsMalformedPersistedVersionInsteadOfResettingTheClock() {
    assertThrows(IllegalStateException::class.java) {
      nextSqlCipherUpdatedAt(Instant.parse("2026-12-11T10:00:00Z"), "not-an-instant")
    }
  }
}
