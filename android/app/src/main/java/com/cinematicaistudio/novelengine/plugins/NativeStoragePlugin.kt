package com.cinematicaistudio.novelengine.plugins

import com.cinematicaistudio.novelengine.security.ActiveSessionOwnerHolder
import com.cinematicaistudio.novelengine.storage.ProjectVersionConflictException
import com.cinematicaistudio.novelengine.storage.StudioSqlCipherOpenHelper
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch
import org.json.JSONObject

/**
 * Native Capacitor bridge for encrypted SQLCipher + Android Keystore persistence.
 *
 * SECURITY INVARIANTS:
 * - Enforces ActiveSessionOwnerHolder owner & monotonic epoch authorization on every storage operation (fail-closed).
 * - Never falls back to unencrypted SQLite if Keystore unsealing or SQLCipher fails.
 * - Never exposes database encryption keys or raw SQLCipher configuration to JavaScript.
 */
@CapacitorPlugin(name = "NativeStorage")
class NativeStoragePlugin : Plugin() {
  private val pluginScope = CoroutineScope(SupervisorJob() + Dispatchers.IO)

  private fun dbHelper(): StudioSqlCipherOpenHelper {
    return StudioSqlCipherOpenHelper.getInstance(context.applicationContext)
  }

  /** Deliver storage results only while the captured owner and session epoch remain active. */
  private fun resolveForSession(
    call: PluginCall,
    session: ActiveSessionOwnerHolder.SessionSnapshot,
    result: JSObject? = null
  ) {
    ActiveSessionOwnerHolder.withAuthorizedSessionDispatch(session) {
      if (result == null) call.resolve() else call.resolve(result)
    }
  }

  private fun runAsync(call: PluginCall, block: (StudioSqlCipherOpenHelper) -> Unit) {
    pluginScope.launch {
      try {
        block(dbHelper())
      } catch (sec: SecurityException) {
        call.reject(
          NativeKeyVaultPolicy.scrubSecretPatterns(sec.message ?: "Unauthorized storage access."),
          "OWNER_UNAUTHORIZED"
        )
      } catch (conflict: ProjectVersionConflictException) {
        call.reject(
          NativeKeyVaultPolicy.scrubSecretPatterns(conflict.message ?: "Project version conflict. Reload before saving."),
          "VERSION_CONFLICT"
        )
      } catch (arg: IllegalArgumentException) {
        call.reject(
          NativeKeyVaultPolicy.scrubSecretPatterns(arg.message ?: "Invalid storage request."),
          "INVALID_ARGUMENT"
        )
      } catch (err: Exception) {
        call.reject(
          NativeKeyVaultPolicy.scrubSecretPatterns(err.message ?: "Encrypted storage operation failed."),
          "STORAGE_ERROR"
        )
      }
    }
  }

  override fun handleOnDestroy() {
    pluginScope.cancel()
    super.handleOnDestroy()
  }

  /**
   * Read-only owner inventory for a native Local Mode migration preview.
   * It returns aggregate row counts only and is unavailable to Firebase account
   * sessions, preventing this diagnostic from becoming a cross-account API.
   */
  @PluginMethod
  fun inspectOwnerNamespaces(call: PluginCall) {
    runAsync(call) { helper ->
      val activeOwner = ActiveSessionOwnerHolder.requireSessionOwner()
      if (!ActiveSessionOwnerHolder.isActiveLocalSession()) {
        throw SecurityException("Owner inventory is available only in a device-local session.")
      }
      val session = ActiveSessionOwnerHolder.requireAuthorizedSession(activeOwner)
      val owners = helper.inspectOwnerNamespaces()
      resolveForSession(call, session, JSObject().put("owners", owners))
    }
  }

  @PluginMethod
  fun getWorkspaceState(call: PluginCall) {
    runAsync(call) { helper ->
      val session = NativeStorageAuthorizationPolicy.requireAuthorizedSessionOwner(call.getString("ownerUid"))
      val state = helper.getWorkspaceState(session.ownerUid)
      resolveForSession(call, session, JSObject().put("state", state ?: JSONObject.NULL))
    }
  }

  @PluginMethod
  fun saveWorkspaceState(call: PluginCall) {
    runAsync(call) { helper ->
      val stateObj = call.getObject("state")
        ?: throw IllegalArgumentException("Workspace state object is required.")
      val session = NativeStorageAuthorizationPolicy.requireAuthorizedSessionOwner(
        stateObj.optString("owner_uid", "")
      )
      stateObj.put("owner_uid", session.ownerUid)
      val saved = ActiveSessionOwnerHolder.withAuthorizedSessionCommit(session) {
        helper.saveWorkspaceState(stateObj)
      }
      resolveForSession(call, session, JSObject().put("state", saved))
    }
  }

  @PluginMethod
  fun listProjects(call: PluginCall) {
    runAsync(call) { helper ->
      val session = NativeStorageAuthorizationPolicy.requireAuthorizedSessionOwner(call.getString("ownerUid"))
      val projects = helper.listProjects(session.ownerUid)
      resolveForSession(call, session, JSObject().put("projects", projects))
    }
  }

  @PluginMethod
  fun getProject(call: PluginCall) {
    runAsync(call) { helper ->
      val session = NativeStorageAuthorizationPolicy.requireAuthorizedSessionOwner(call.getString("ownerUid"))
      val projectId = call.getString("projectId")?.trim().orEmpty()
      val project = helper.getProject(session.ownerUid, projectId)
      resolveForSession(call, session, JSObject().put("project", project ?: JSONObject.NULL))
    }
  }

  @PluginMethod
  fun saveProjectAtomic(call: PluginCall) {
    runAsync(call) { helper ->
      val projectObj = call.getObject("project")
        ?: throw IllegalArgumentException("Project payload is required.")
      val session = NativeStorageAuthorizationPolicy.requireAuthorizedSessionPayload(
        call.getString("ownerUid"),
        projectObj.optString("owner_uid", "")
      )
      val expectedUpdatedAt = call.getString("expectedUpdatedAt")
      val saved = ActiveSessionOwnerHolder.withAuthorizedSessionCommit(session) {
        helper.saveProjectAtomic(session.ownerUid, projectObj, expectedUpdatedAt)
      }
      resolveForSession(call, session, JSObject().put("project", saved))
    }
  }

  @PluginMethod
  fun deleteProject(call: PluginCall) {
    runAsync(call) { helper ->
      val session = NativeStorageAuthorizationPolicy.requireAuthorizedSessionOwner(call.getString("ownerUid"))
      val projectId = call.getString("projectId")?.trim().orEmpty()
      val deleted = ActiveSessionOwnerHolder.withAuthorizedSessionCommit(session) {
        helper.deleteProject(session.ownerUid, projectId)
      }
      resolveForSession(call, session, JSObject().put("deleted", deleted))
    }
  }

  @PluginMethod
  fun saveHookBankRecord(call: PluginCall) {
    runAsync(call) { helper ->
      val record = call.getObject("record")
        ?: throw IllegalArgumentException("Hook bank record is required.")
      val session = NativeStorageAuthorizationPolicy.requireAuthorizedSessionOwner(call.getString("ownerUid"))
      val embeddedOwnerUid = record.opt("owner_uid")
      if (embeddedOwnerUid !is String || embeddedOwnerUid.trim() != session.ownerUid) {
        throw SecurityException("Hook bank payload owner_uid does not match the active authenticated session owner.")
      }
      val saved = ActiveSessionOwnerHolder.withAuthorizedSessionCommit(session) {
        helper.saveHookBankRecord(session.ownerUid, record)
      }
      resolveForSession(call, session, JSObject().put("record", saved))
    }
  }

  @PluginMethod
  fun getHookBankRecord(call: PluginCall) {
    runAsync(call) { helper ->
      val session = NativeStorageAuthorizationPolicy.requireAuthorizedSessionOwner(call.getString("ownerUid"))
      val hookId = call.getString("hookId")?.trim().orEmpty()
      val record = helper.getHookBankRecord(session.ownerUid, hookId)
      resolveForSession(call, session, JSObject().put("record", record ?: JSONObject.NULL))
    }
  }

  @PluginMethod
  fun listHookBankRecords(call: PluginCall) {
    runAsync(call) { helper ->
      val session = NativeStorageAuthorizationPolicy.requireAuthorizedSessionOwner(call.getString("ownerUid"))
      val records = helper.listHookBankRecords(session.ownerUid)
      resolveForSession(call, session, JSObject().put("records", records))
    }
  }

  @PluginMethod
  fun deleteHookBankRecord(call: PluginCall) {
    runAsync(call) { helper ->
      val session = NativeStorageAuthorizationPolicy.requireAuthorizedSessionOwner(call.getString("ownerUid"))
      val hookId = call.getString("hookId")?.trim().orEmpty()
      val deleted = ActiveSessionOwnerHolder.withAuthorizedSessionCommit(session) {
        helper.deleteHookBankRecord(session.ownerUid, hookId)
      }
      resolveForSession(call, session, JSObject().put("deleted", deleted))
    }
  }

  @PluginMethod
  fun getProjectChapters(call: PluginCall) {
    runAsync(call) { helper ->
      val session = NativeStorageAuthorizationPolicy.requireAuthorizedSessionOwner(call.getString("ownerUid"))
      val projectId = call.getString("projectId")?.trim().orEmpty()
      val chapters = helper.getProjectChapters(session.ownerUid, projectId)
      resolveForSession(call, session, JSObject().put("chapters", chapters))
    }
  }

  @PluginMethod
  fun saveChapterPartAtomic(call: PluginCall) {
    runAsync(call) { helper ->
      val projectId = call.getString("projectId")?.trim().orEmpty()
      val chapterId = call.getString("chapterId")?.trim().orEmpty()
      val partObj = call.getObject("part")
        ?: throw IllegalArgumentException("Chapter part payload is required.")
      val session = NativeStorageAuthorizationPolicy.requireAuthorizedSessionPayload(
        call.getString("ownerUid"),
        partObj.optString("owner_uid", "")
      )
      val saved = ActiveSessionOwnerHolder.withAuthorizedSessionCommit(session) {
        helper.saveChapterPartAtomic(session.ownerUid, projectId, chapterId, partObj)
      }
      resolveForSession(call, session, JSObject().put("part", saved))
    }
  }

  @PluginMethod
  fun getProjectScenesAndShots(call: PluginCall) {
    runAsync(call) { helper ->
      val session = NativeStorageAuthorizationPolicy.requireAuthorizedSessionOwner(call.getString("ownerUid"))
      val projectId = call.getString("projectId")?.trim().orEmpty()
      val (scenes, shots) = helper.getProjectScenesAndShots(session.ownerUid, projectId)
      resolveForSession(call, session, JSObject().put("scenes", scenes).put("shots", shots))
    }
  }

  @PluginMethod
  fun saveCheckpoint(call: PluginCall) {
    runAsync(call) { helper ->
      val recordObj = call.getObject("record")
        ?: throw IllegalArgumentException("Checkpoint record is required.")
      val session = NativeStorageAuthorizationPolicy.requireAuthorizedSessionOwner(
        recordObj.optString("owner_uid", "")
      )
      recordObj.put("owner_uid", session.ownerUid)
      val saved = ActiveSessionOwnerHolder.withAuthorizedSessionCommit(session) {
        helper.saveCheckpoint(recordObj)
      }
      resolveForSession(call, session, JSObject().put("record", saved))
    }
  }

  @PluginMethod
  fun getLatestCheckpoint(call: PluginCall) {
    runAsync(call) { helper ->
      val session = NativeStorageAuthorizationPolicy.requireAuthorizedSessionOwner(call.getString("ownerUid"))
      val projectId = call.getString("projectId")?.trim().orEmpty()
      val processKind = call.getString("processKind")?.trim().orEmpty()
      val record = helper.getLatestCheckpoint(session.ownerUid, projectId, processKind)
      resolveForSession(call, session, JSObject().put("record", record ?: JSONObject.NULL))
    }
  }

  @PluginMethod
  fun listCheckpoints(call: PluginCall) {
    runAsync(call) { helper ->
      val session = NativeStorageAuthorizationPolicy.requireAuthorizedSessionOwner(call.getString("ownerUid"))
      val projectId = call.getString("projectId")?.trim().orEmpty()
      val records = helper.listCheckpoints(session.ownerUid, projectId)
      resolveForSession(call, session, JSObject().put("records", records))
    }
  }

  @PluginMethod
  fun saveRevisionSnapshot(call: PluginCall) {
    runAsync(call) { helper ->
      val recordObj = call.getObject("record")
        ?: throw IllegalArgumentException("Revision snapshot record is required.")
      val session = NativeStorageAuthorizationPolicy.requireAuthorizedSessionOwner(
        recordObj.optString("owner_uid", "")
      )
      recordObj.put("owner_uid", session.ownerUid)
      val saved = ActiveSessionOwnerHolder.withAuthorizedSessionCommit(session) {
        helper.saveRevisionSnapshot(recordObj)
      }
      resolveForSession(call, session, JSObject().put("record", saved))
    }
  }

  @PluginMethod
  fun listRevisionSnapshots(call: PluginCall) {
    runAsync(call) { helper ->
      val session = NativeStorageAuthorizationPolicy.requireAuthorizedSessionOwner(call.getString("ownerUid"))
      val projectId = call.getString("projectId")?.trim().orEmpty()
      val records = helper.listRevisionSnapshots(session.ownerUid, projectId)
      resolveForSession(call, session, JSObject().put("records", records))
    }
  }

  @PluginMethod
  fun getAnimationReferenceLibrary(call: PluginCall) {
    runAsync(call) { helper ->
      val session = NativeStorageAuthorizationPolicy.requireAuthorizedSessionOwner(call.getString("ownerUid"))
      val library = helper.getAnimationReferenceLibrary(session.ownerUid)
      resolveForSession(call, session, JSObject().put("library", library ?: JSONObject.NULL))
    }
  }

  @PluginMethod
  fun saveAnimationReferenceLibrary(call: PluginCall) {
    runAsync(call) { helper ->
      val libraryObj = call.getObject("library")
        ?: throw IllegalArgumentException("Animation reference library payload is required.")
      val session = NativeStorageAuthorizationPolicy.requireAuthorizedSessionPayload(
        call.getString("ownerUid"),
        libraryObj.optString("owner_uid", "")
      )
      val record = ActiveSessionOwnerHolder.withAuthorizedSessionCommit(session) {
        helper.saveAnimationReferenceLibrary(session.ownerUid, libraryObj)
      }
      resolveForSession(call, session, JSObject().put("record", record))
    }
  }

  @PluginMethod
  fun saveBackupRecord(call: PluginCall) {
    runAsync(call) { helper ->
      val manifestObj = call.getObject("manifest")
        ?: throw IllegalArgumentException("Backup manifest is required.")
      val session = NativeStorageAuthorizationPolicy.requireAuthorizedSessionPayload(
        call.getString("ownerUid"),
        manifestObj.optString("owner_uid", "")
      )
      val envelopeJson = call.getString("envelopeJson")?.takeIf { it.isNotBlank() }
        ?: throw IllegalArgumentException("Backup envelopeJson is required.")
      val maxBackupsPerOwner = call.getInt("maxBackupsPerOwner") ?: 12
      val saved = ActiveSessionOwnerHolder.withAuthorizedSessionCommit(session) {
        helper.saveBackupRecord(session.ownerUid, manifestObj, envelopeJson, maxBackupsPerOwner)
      }
      resolveForSession(call, session, JSObject().put("manifest", saved))
    }
  }

  @PluginMethod
  fun listBackups(call: PluginCall) {
    runAsync(call) { helper ->
      val session = NativeStorageAuthorizationPolicy.requireAuthorizedSessionOwner(call.getString("ownerUid"))
      val backups = helper.listBackups(session.ownerUid)
      resolveForSession(call, session, JSObject().put("backups", backups))
    }
  }

  @PluginMethod
  fun getBackupRecord(call: PluginCall) {
    runAsync(call) { helper ->
      val session = NativeStorageAuthorizationPolicy.requireAuthorizedSessionOwner(call.getString("ownerUid"))
      val backupId = call.getString("backupId")?.trim().orEmpty()
      val row = helper.getBackupRecord(session.ownerUid, backupId)
      resolveForSession(call, session, JSObject().put("row", row ?: JSONObject.NULL))
    }
  }


  @PluginMethod
  fun restorePortableBackupAtomic(call: PluginCall) {
    runAsync(call) { helper ->
      val session = NativeStorageAuthorizationPolicy.requireAuthorizedSessionOwner(call.getString("ownerUid"))
      val payload = call.getObject("payload")
        ?: throw IllegalArgumentException("Portable Chicken backup payload is required.")
      val (activeProjectId, count) = ActiveSessionOwnerHolder.withAuthorizedSessionCommit(session) {
        helper.restorePortableBackupAtomic(session.ownerUid, payload)
      }
      resolveForSession(
        call,
        session,
        JSObject()
          .put("active_project_id", activeProjectId ?: JSONObject.NULL)
          .put("projects_count", count)
      )
    }
  }

  @PluginMethod
  fun restoreProjectsAtomic(call: PluginCall) {
    runAsync(call) { helper ->
      val session = NativeStorageAuthorizationPolicy.requireAuthorizedSessionOwner(call.getString("ownerUid"))
      val projectsArr = call.getArray("projects")
        ?: throw IllegalArgumentException("Projects array is required for restore.")
      val activeProjectId = call.getString("activeProjectId")?.trim()?.takeIf { it.isNotEmpty() }
      val (resolvedActive, count) = ActiveSessionOwnerHolder.withAuthorizedSessionCommit(session) {
        helper.restoreProjectsAtomic(session.ownerUid, projectsArr, activeProjectId)
      }
      resolveForSession(
        call,
        session,
        JSObject()
          .put("active_project_id", resolvedActive ?: JSONObject.NULL)
          .put("projects_count", count)
      )
    }
  }

  @PluginMethod
  fun appendTelemetryEvent(call: PluginCall) {
    runAsync(call) { helper ->
      val eventObj = call.getObject("event")
        ?: throw IllegalArgumentException("Telemetry event payload is required.")
      val session = NativeStorageAuthorizationPolicy.requireAuthorizedSessionOwner(
        eventObj.optString("owner_uid", "")
      )
      eventObj.put("owner_uid", session.ownerUid)
      ActiveSessionOwnerHolder.withAuthorizedSessionCommit(session) {
        helper.appendTelemetryEvent(eventObj)
      }
      resolveForSession(call, session)
    }
  }

  @PluginMethod
  fun listTelemetryEvents(call: PluginCall) {
    runAsync(call) { helper ->
      val session = NativeStorageAuthorizationPolicy.requireAuthorizedSessionOwner(call.getString("ownerUid"))
      val limit = call.getInt("limit") ?: 50
      val events = helper.listTelemetryEvents(session.ownerUid, limit)
      resolveForSession(call, session, JSObject().put("events", events))
    }
  }

  @PluginMethod
  fun getStorageStats(call: PluginCall) {
    runAsync(call) { helper ->
      val session = NativeStorageAuthorizationPolicy.requireAuthorizedSessionOwner(call.getString("ownerUid"))
      val stats = helper.getStorageStats(session.ownerUid)
      resolveForSession(call, session, JSObject().put("stats", stats))
    }
  }

  @PluginMethod
  fun close(call: PluginCall) {
    pluginScope.launch {
      try {
        StudioSqlCipherOpenHelper.closeShared()
        call.resolve()
      } catch (err: Exception) {
        call.reject(
          NativeKeyVaultPolicy.scrubSecretPatterns(err.message ?: "Failed to close encrypted storage."),
          "STORAGE_ERROR"
        )
      }
    }
  }
}
