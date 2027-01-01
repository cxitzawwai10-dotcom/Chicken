package com.cinematicaistudio.novelengine.storage

import android.content.ContentValues
import android.content.Context
import android.database.Cursor
import android.database.sqlite.SQLiteDatabase
import androidx.sqlite.db.SupportSQLiteDatabase
import androidx.sqlite.db.SupportSQLiteOpenHelper
import com.cinematicaistudio.novelengine.security.KeystoreMasterKeyManager
import com.getcapacitor.JSArray
import com.getcapacitor.JSObject
import java.io.File
import java.time.Instant
import java.util.Arrays
import net.zetetic.database.sqlcipher.SupportOpenHelperFactory
import org.json.JSONArray
import org.json.JSONObject

internal fun nextSqlCipherUpdatedAt(now: Instant, existingUpdatedAt: String?): String {
  val existing = existingUpdatedAt?.let { value ->
    try {
      Instant.parse(value)
    } catch (error: Exception) {
      throw IllegalStateException("Stored SQLCipher project updated_at is not a valid ISO-8601 instant.", error)
    }
  }
  val minimumNext = existing?.plusMillis(1)
  return (if (minimumNext != null && now.isBefore(minimumNext)) minimumNext else now).toString()
}

internal fun requireSqlCipherProjectOwner(
  projectId: String,
  activeOwnerUid: String,
  declaredOwnerUid: String?
) {
  val declared = declaredOwnerUid?.trim().orEmpty()
  if (declared.isNotEmpty() && declared != activeOwnerUid) {
    throw SecurityException("Project \"$projectId\" belongs to another account and cannot be overwritten.")
  }
}

internal fun requireExpectedSqlCipherVersion(
  projectId: String,
  expectedUpdatedAt: String?,
  actualUpdatedAt: String?
) {
  if (expectedUpdatedAt != null && actualUpdatedAt != expectedUpdatedAt) {
    throw ProjectVersionConflictException(projectId, expectedUpdatedAt, actualUpdatedAt)
  }
}

private const val MAX_HOOK_BANK_PAYLOAD_BYTES = 64 * 1024
private val HOOK_BANK_CANONICAL_UTC_TIMESTAMP =
  Regex("^\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2}\\.\\d{3}Z$")

private fun requireCanonicalHookBankUtcTimestamp(value: String, field: String) {
  if (!HOOK_BANK_CANONICAL_UTC_TIMESTAMP.matches(value)) {
    throw IllegalArgumentException(
      "Hook bank $field must use canonical UTC ISO-8601 with exactly three fractional digits."
    )
  }
  try {
    Instant.parse(value)
  } catch (error: Exception) {
    throw IllegalArgumentException("Hook bank $field must be a valid UTC timestamp.", error)
  }
}


internal fun preserveSqlCipherHookBankLifecycleState(existingRecord: JSONObject?, incomingRecord: JSONObject): JSONObject {
  val merged = JSONObject(incomingRecord.toString())
  if (existingRecord == null) return merged

  val statusRank = mapOf("saved" to 0, "used" to 1, "archived" to 2)
  val existingStatus = existingRecord.optString("status", "saved")
  val incomingStatus = incomingRecord.optString("status", "saved")
  if ((statusRank[existingStatus] ?: 0) > (statusRank[incomingStatus] ?: 0)) {
    merged.put("status", existingStatus)
  }

  val usedProjects = JSONArray()
  val seenProjects = mutableSetOf<String>()
  for (source in listOf(existingRecord.optJSONArray("used_project_ids"), incomingRecord.optJSONArray("used_project_ids"))) {
    if (source == null) continue
    for (index in 0 until source.length()) {
      val projectId = source.optString(index, "")
      if (projectId.isNotEmpty() && seenProjects.add(projectId)) usedProjects.put(projectId)
    }
  }
  merged.put("used_project_ids", usedProjects)
  if (existingRecord.has("created_at")) merged.put("created_at", existingRecord.get("created_at"))
  return merged
}

internal fun validateSqlCipherHookBankRecord(ownerUid: String, record: JSONObject): JSONObject {
  val uid = ownerUid.trim()
  if (uid.isEmpty()) throw IllegalArgumentException("owner_uid is required for hook bank operations.")
  val declaredOwner = record.opt("owner_uid")
  if (declaredOwner !is String || declaredOwner.trim() != uid) {
    throw SecurityException("Hook bank record owner_uid does not match the active account.")
  }

  val rawHookId = record.opt("hook_id")
  if (rawHookId !is String) throw IllegalArgumentException("hook_id must be a durable string ID.")
  val hookId = rawHookId.trim()
  if (hookId.isEmpty() || hookId.length > 128 || Regex("^H[1-5]$", RegexOption.IGNORE_CASE).matches(hookId)) {
    throw IllegalArgumentException("hook_id must be durable and cannot be a transient H1-H5 slot.")
  }

  val sourceHook = record.optJSONObject("hook")
    ?: throw IllegalArgumentException("Hook bank hook payload is required.")
  val hook = JSONObject()
  for (field in listOf("id", "title", "genre", "location", "protagonist_name", "hook")) {
    val value = sourceHook.opt(field)
    if (value !is String || value.trim().isEmpty() || value.trim().length > 4096) {
      throw IllegalArgumentException("Hook bank hook.$field must be a non-empty string of at most 4096 characters.")
    }
    hook.put(field, value.trim())
  }

  val rawStatus = record.opt("status")
  if (rawStatus !is String || rawStatus !in setOf("saved", "used", "archived")) {
    throw IllegalArgumentException("Hook bank status must be saved, used, or archived.")
  }
  if (!record.has("source_project_id")) {
    throw IllegalArgumentException("source_project_id is required and may be null.")
  }
  val sourceProjectId = if (record.isNull("source_project_id")) null else {
    val value = record.opt("source_project_id")
    if (value !is String || value.trim().isEmpty() || value.trim().length > 256) {
      throw IllegalArgumentException("source_project_id must be a non-empty project ID or null.")
    }
    value.trim()
  }

  val sourceUsedProjects = record.optJSONArray("used_project_ids")
    ?: throw IllegalArgumentException("used_project_ids must be an array.")
  if (sourceUsedProjects.length() > 500) {
    throw IllegalArgumentException("used_project_ids cannot contain more than 500 project IDs.")
  }
  val usedProjects = JSONArray()
  val uniqueProjects = mutableSetOf<String>()
  for (index in 0 until sourceUsedProjects.length()) {
    val value = sourceUsedProjects.opt(index)
    if (value !is String || value.trim().isEmpty() || value.trim().length > 256) {
      throw IllegalArgumentException("used_project_ids entries must be non-empty project IDs of at most 256 characters.")
    }
    val projectId = value.trim()
    if (!uniqueProjects.add(projectId)) {
      throw IllegalArgumentException("used_project_ids cannot contain duplicate project IDs.")
    }
    usedProjects.put(projectId)
  }

  val targetChapters = if (record.has("target_chapters")) {
    val value = record.opt("target_chapters")
    if (value !is Number || value.toInt().toDouble() != value.toDouble() || value.toInt() !in 1..1000) {
      throw IllegalArgumentException("target_chapters must be an integer between 1 and 1000.")
    }
    value.toInt()
  } else null
  val userHint = if (record.has("user_hint")) {
    val value = record.opt("user_hint")
    if (value !is String || value.length > 8192) {
      throw IllegalArgumentException("user_hint must be a string of at most 8192 characters.")
    }
    value
  } else null

  val rawCreatedAt = record.opt("created_at")
  val rawUpdatedAt = record.opt("updated_at")
  if (rawCreatedAt !is String || rawUpdatedAt !is String) {
    throw IllegalArgumentException("Hook bank created_at and updated_at must be ISO-8601 strings.")
  }
  requireCanonicalHookBankUtcTimestamp(rawCreatedAt, "created_at")
  requireCanonicalHookBankUtcTimestamp(rawUpdatedAt, "updated_at")

  // Rebuild only the supported schema fields; never persist arbitrary caller-supplied JSON members.
  val clean = JSONObject()
    .put("owner_uid", uid)
    .put("hook_id", hookId)
    .put("hook", hook)
    .put("status", rawStatus)
    .put("source_project_id", sourceProjectId ?: JSONObject.NULL)
    .put("used_project_ids", usedProjects)
    .put("created_at", rawCreatedAt)
    .put("updated_at", rawUpdatedAt)
  if (targetChapters != null) clean.put("target_chapters", targetChapters)
  if (userHint != null) clean.put("user_hint", userHint)

  if (clean.toString().toByteArray(Charsets.UTF_8).size > MAX_HOOK_BANK_PAYLOAD_BYTES) {
    throw IllegalArgumentException("Hook bank payload exceeds the 64 KiB limit.")
  }
  return clean
}
data class EncryptedApiKeyRow(
  val keyId: String,
  val ownerUid: String,
  val provider: String,
  val maskedApiKey: String,
  val label: String,
  val providerLabel: String?,
  val apiBaseUrl: String?,
  val ciphertextB64: String,
  val ivB64: String,
  val createdAt: String,
  val updatedAt: String,
  val lastTestedAt: String?,
  val connectionStatus: String
) {
  fun toPublicJsObject(): JSObject {
    val obj = JSObject()
    obj.put("keyId", keyId)
    obj.put("userId", ownerUid)
    obj.put("provider", provider)
    obj.put("maskedApiKey", maskedApiKey)
    obj.put("label", label)
    obj.put("providerLabel", providerLabel ?: JSONObject.NULL)
    obj.put("apiBaseUrl", apiBaseUrl ?: JSONObject.NULL)
    obj.put("createdAt", createdAt)
    obj.put("updatedAt", updatedAt)
    obj.put("lastTestedAt", lastTestedAt ?: JSONObject.NULL)
    obj.put("connectionStatus", connectionStatus)
    return obj
  }
}

class ProjectVersionConflictException(
  val projectId: String,
  val expectedUpdatedAt: String,
  val actualUpdatedAt: String?
) : Exception(
  "Project \"$projectId\" was modified concurrently (expected version $expectedUpdatedAt, current version ${actualUpdatedAt ?: "missing"}). Reload before saving."
)

/**
 * Normalized SQLCipher Android 4.20.0 + AndroidX SQLite persistence layer.
 *
 * SECURITY & INTEGRITY INVARIANTS:
 * - Database is encrypted at rest using SQLCipher 4 with a random 32-byte key sealed/unsealed
 *   exclusively in Kotlin via Android Keystore AES-GCM + Jetpack DataStore.
 * - All tables enforce owner_uid scoping and composite primary keys.
 * - Cross-account reads and overwrites are rejected at the repository boundary.
 * - Raw API secrets never enter api_keys plaintext columns, backups, or JS return values.
 */
class StudioSqlCipherOpenHelper private constructor(context: Context) {

  companion object {
    private const val DB_NAME = "cinematic_ai_studio_cipher.db"
    private const val DB_VERSION = 2

    @Volatile
    private var instance: StudioSqlCipherOpenHelper? = null
    private val initLock = Any()

    @Volatile
    private var nativeLibLoaded = false

    fun getInstance(context: Context): StudioSqlCipherOpenHelper {
      instance?.let { return it }
      synchronized(initLock) {
        instance?.let { return it }
        val created = StudioSqlCipherOpenHelper(context.applicationContext)
        instance = created
        return created
      }
    }

    fun closeShared() {
      synchronized(initLock) {
        instance?.close()
        instance = null
      }
    }
  }

  private val openHelper: SupportSQLiteOpenHelper
  private val dbLock = Any()

  init {
    if (!nativeLibLoaded) {
      System.loadLibrary("sqlcipher")
      nativeLibLoaded = true
    }

    val dbFile: File = context.getDatabasePath(DB_NAME)
    dbFile.parentFile?.mkdirs()

    val dbKey = KeystoreMasterKeyManager.getOrCreateDatabaseKey(context, dbFile)
    try {
      val factory = SupportOpenHelperFactory(dbKey)
      val callback = object : SupportSQLiteOpenHelper.Callback(DB_VERSION) {
        override fun onConfigure(db: SupportSQLiteDatabase) {
          super.onConfigure(db)
          db.setForeignKeyConstraintsEnabled(true)
        }

        override fun onCreate(db: SupportSQLiteDatabase) {
          createSchema(db)
        }

        override fun onUpgrade(db: SupportSQLiteDatabase, oldVersion: Int, newVersion: Int) {
          createSchema(db)
        }

        override fun onDowngrade(db: SupportSQLiteDatabase, oldVersion: Int, newVersion: Int) {
          throw IllegalStateException("SQLCipher database downgrade from $oldVersion to $newVersion is not supported.")
        }
      }

      val config = SupportSQLiteOpenHelper.Configuration.builder(context)
        .name(DB_NAME)
        .callback(callback)
        .build()

      openHelper = factory.create(config)
      try {
        // Verify the loaded native runtime before accepting any database connection.
        val db = openHelper.writableDatabase
        SqlCipherRuntimePolicy.verifyDatabase(db)
        db.query("SELECT count(*) FROM sqlite_master").use { cursor ->
          if (!cursor.moveToFirst()) {
            throw IllegalStateException("SQLCipher schema verification failed.")
          }
        }
      } catch (err: Exception) {
        // Do not retain a partially initialized helper after encryption/open failures.
        try {
          openHelper.close()
        } catch (_: Exception) {
          // Preserve the original initialization failure.
        }
        throw err
      }
    } finally {
      Arrays.fill(dbKey, 0.toByte())
    }
  }

  private fun createSchema(db: SupportSQLiteDatabase) {
    db.execSQL(
      """
      CREATE TABLE IF NOT EXISTS workspace_state (
        owner_uid TEXT PRIMARY KEY,
        active_project_id TEXT,
        active_key_id TEXT,
        active_model_id TEXT,
        ui_preferences_json TEXT NOT NULL,
        updated_at TEXT NOT NULL
      )
      """.trimIndent()
    )

    db.execSQL(
      """
      CREATE TABLE IF NOT EXISTS projects (
        owner_uid TEXT NOT NULL,
        project_id TEXT NOT NULL,
        title TEXT NOT NULL,
        genre_json TEXT NOT NULL,
        workflow_stage TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        created_at TEXT,
        payload_json TEXT NOT NULL,
        PRIMARY KEY (owner_uid, project_id)
      )
      """.trimIndent()
    )
    db.execSQL("CREATE INDEX IF NOT EXISTS idx_projects_owner ON projects(owner_uid, updated_at)")

    db.execSQL(
      """
      CREATE TABLE IF NOT EXISTS chapters (
        owner_uid TEXT NOT NULL,
        project_id TEXT NOT NULL,
        chapter_id TEXT NOT NULL,
        chapter_number INTEGER NOT NULL,
        title TEXT NOT NULL,
        approval_status TEXT NOT NULL,
        payload_json TEXT NOT NULL,
        PRIMARY KEY (owner_uid, project_id, chapter_id)
      )
      """.trimIndent()
    )
    db.execSQL("CREATE INDEX IF NOT EXISTS idx_chapters_owner_proj ON chapters(owner_uid, project_id, chapter_number)")

    db.execSQL(
      """
      CREATE TABLE IF NOT EXISTS chapter_parts (
        owner_uid TEXT NOT NULL,
        project_id TEXT NOT NULL,
        chapter_id TEXT NOT NULL,
        part_id TEXT NOT NULL,
        part_number INTEGER NOT NULL,
        approval_status TEXT NOT NULL,
        payload_json TEXT NOT NULL,
        PRIMARY KEY (owner_uid, project_id, part_id)
      )
      """.trimIndent()
    )
    db.execSQL("CREATE INDEX IF NOT EXISTS idx_parts_owner_proj ON chapter_parts(owner_uid, project_id, chapter_id, part_number)")

    db.execSQL(
      """
      CREATE TABLE IF NOT EXISTS cinematic_scenes (
        owner_uid TEXT NOT NULL,
        project_id TEXT NOT NULL,
        scene_id TEXT NOT NULL,
        scene_number INTEGER NOT NULL,
        source_chapter_id TEXT NOT NULL,
        payload_json TEXT NOT NULL,
        PRIMARY KEY (owner_uid, project_id, scene_id)
      )
      """.trimIndent()
    )
    db.execSQL("CREATE INDEX IF NOT EXISTS idx_scenes_owner_proj ON cinematic_scenes(owner_uid, project_id, scene_number)")

    db.execSQL(
      """
      CREATE TABLE IF NOT EXISTS cinematic_shots (
        owner_uid TEXT NOT NULL,
        project_id TEXT NOT NULL,
        scene_id TEXT NOT NULL,
        shot_id TEXT NOT NULL,
        shot_number INTEGER NOT NULL,
        payload_json TEXT NOT NULL,
        PRIMARY KEY (owner_uid, project_id, shot_id)
      )
      """.trimIndent()
    )
    db.execSQL("CREATE INDEX IF NOT EXISTS idx_shots_owner_proj ON cinematic_shots(owner_uid, project_id, scene_id, shot_number)")

    db.execSQL(
      """
      CREATE TABLE IF NOT EXISTS revision_snapshots (
        owner_uid TEXT NOT NULL,
        snapshot_id TEXT NOT NULL,
        project_id TEXT NOT NULL,
        kind TEXT NOT NULL,
        sha256_digest TEXT NOT NULL,
        payload_json TEXT NOT NULL,
        created_at TEXT NOT NULL,
        PRIMARY KEY (owner_uid, snapshot_id)
      )
      """.trimIndent()
    )
    db.execSQL("CREATE INDEX IF NOT EXISTS idx_snapshots_owner_proj ON revision_snapshots(owner_uid, project_id, created_at)")

    db.execSQL(
      """
      CREATE TABLE IF NOT EXISTS process_checkpoints (
        owner_uid TEXT NOT NULL,
        checkpoint_id TEXT NOT NULL,
        project_id TEXT NOT NULL,
        process_kind TEXT NOT NULL,
        status TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        payload_json TEXT NOT NULL,
        PRIMARY KEY (owner_uid, checkpoint_id)
      )
      """.trimIndent()
    )
    db.execSQL("CREATE INDEX IF NOT EXISTS idx_checkpoints_owner_proj ON process_checkpoints(owner_uid, project_id, process_kind, updated_at)")

    db.execSQL(
      """
      CREATE TABLE IF NOT EXISTS animation_references (
        owner_uid TEXT PRIMARY KEY,
        payload_json TEXT NOT NULL,
        updated_at TEXT NOT NULL
      )
      """.trimIndent()
    )

    db.execSQL(
      """
      CREATE TABLE IF NOT EXISTS backups (
        owner_uid TEXT NOT NULL,
        backup_id TEXT NOT NULL,
        label TEXT NOT NULL,
        projects_count INTEGER NOT NULL,
        size_bytes INTEGER NOT NULL,
        sha256_digest TEXT NOT NULL,
        created_at TEXT NOT NULL,
        manifest_json TEXT NOT NULL,
        envelope_json TEXT NOT NULL,
        PRIMARY KEY (owner_uid, backup_id)
      )
      """.trimIndent()
    )
    db.execSQL("CREATE INDEX IF NOT EXISTS idx_backups_owner ON backups(owner_uid, created_at)")

    db.execSQL(
      """
      CREATE TABLE IF NOT EXISTS telemetry_events (
        owner_uid TEXT NOT NULL,
        event_id TEXT NOT NULL,
        project_id TEXT,
        category TEXT NOT NULL,
        created_at TEXT NOT NULL,
        payload_json TEXT NOT NULL,
        PRIMARY KEY (owner_uid, event_id)
      )
      """.trimIndent()
    )
    db.execSQL("CREATE INDEX IF NOT EXISTS idx_telemetry_owner ON telemetry_events(owner_uid, created_at)")

    db.execSQL(
      """
      CREATE TABLE IF NOT EXISTS hook_bank (
        owner_uid TEXT NOT NULL,
        hook_id TEXT NOT NULL,
        payload_json TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        PRIMARY KEY (owner_uid, hook_id)
      )
      """.trimIndent()
    )
    db.execSQL("CREATE INDEX IF NOT EXISTS idx_hook_bank_owner_created ON hook_bank(owner_uid, created_at)")

    db.execSQL(
      """
      CREATE TABLE IF NOT EXISTS api_keys (
        owner_uid TEXT NOT NULL,
        key_id TEXT NOT NULL,
        provider TEXT NOT NULL,
        masked_api_key TEXT NOT NULL,
        label TEXT NOT NULL,
        provider_label TEXT,
        api_base_url TEXT,
        ciphertext_b64 TEXT NOT NULL,
        iv_b64 TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        last_tested_at TEXT,
        connection_status TEXT NOT NULL,
        PRIMARY KEY (owner_uid, key_id)
      )
      """.trimIndent()
    )
    db.execSQL("CREATE INDEX IF NOT EXISTS idx_api_keys_owner ON api_keys(owner_uid, updated_at)")
  }

  private fun requireOwner(ownerUid: String?): String {
    val clean = ownerUid?.trim().orEmpty()
    if (clean.isEmpty()) {
      throw IllegalArgumentException("ownerUid is required for SQLCipher storage operations.")
    }
    return clean
  }

  private fun requireNonEmpty(value: String?, name: String): String {
    val clean = value?.trim().orEmpty()
    if (clean.isEmpty()) {
      throw IllegalArgumentException("$name is required.")
    }
    return clean
  }

  private fun <T> inWriteTx(block: (SupportSQLiteDatabase) -> T): T = synchronized(dbLock) {
    val db = openHelper.writableDatabase
    db.beginTransaction()
    try {
      val result = block(db)
      db.setTransactionSuccessful()
      return@synchronized result
    } finally {
      db.endTransaction()
    }
  }

  private fun <T> inRead(block: (SupportSQLiteDatabase) -> T): T = synchronized(dbLock) {
    val db = openHelper.readableDatabase
    return@synchronized block(db)
  }

  private fun projectRowExistsForOwner(db: SupportSQLiteDatabase, ownerUid: String, projectId: String): Boolean {
    db.query(
      "SELECT 1 FROM projects WHERE owner_uid = ? AND project_id = ? LIMIT 1",
      arrayOf(ownerUid, projectId)
    ).use { cursor ->
      return cursor.moveToFirst()
    }
  }

  private fun chapterRowExistsForOwner(
    db: SupportSQLiteDatabase,
    ownerUid: String,
    projectId: String,
    chapterId: String
  ): Boolean {
    db.query(
      "SELECT 1 FROM chapters WHERE owner_uid = ? AND project_id = ? AND chapter_id = ? LIMIT 1",
      arrayOf(ownerUid, projectId, chapterId)
    ).use { cursor ->
      return cursor.moveToFirst()
    }
  }

  private fun requireNoForeignOwner(obj: JSONObject, ownerUid: String, entityLabel: String) {
    val declaredOwner = obj.optString("owner_uid", "").trim()
    if (declaredOwner.isNotEmpty() && declaredOwner != ownerUid) {
      throw SecurityException("$entityLabel belongs to another account and cannot be modified.")
    }
  }

  private fun queryScalarLong(db: SupportSQLiteDatabase, sql: String, args: Array<Any>): Long {
    db.query(sql, args).use { cursor ->
      return if (cursor.moveToFirst() && !cursor.isNull(0)) cursor.getLong(0) else 0L
    }
  }

  private fun buildSlimProjectShell(projectObj: JSONObject, ownerUid: String): JSONObject {
    val shell = JSONObject(projectObj.toString())
    shell.put("owner_uid", ownerUid)
    shell.put("chapters", JSONArray())
    shell.put("scenes", JSONArray())
    shell.put("shots", JSONArray())
    return shell
  }

  private fun hydrateProject(db: SupportSQLiteDatabase, ownerUid: String, projectId: String, shellJson: String): JSObject {
    val projectObj = JSONObject(shellJson)
    projectObj.put("owner_uid", ownerUid)

    val chapters = getProjectChaptersInternal(db, ownerUid, projectId)
    val scenesAndShots = getProjectScenesAndShotsInternal(db, ownerUid, projectId)

    projectObj.put("chapters", chapters)
    projectObj.put("scenes", scenesAndShots.first)
    projectObj.put("shots", scenesAndShots.second)
    return JSObject.fromJSONObject(projectObj)
  }

  private fun getProjectChaptersInternal(
    db: SupportSQLiteDatabase,
    ownerUid: String,
    projectId: String
  ): JSONArray {
    val chaptersList = mutableListOf<JSONObject>()
    val partsByChapter = mutableMapOf<String, MutableList<JSONObject>>()

    db.query(
      "SELECT chapter_id, payload_json FROM chapter_parts WHERE owner_uid = ? AND project_id = ? ORDER BY part_number ASC",
      arrayOf(ownerUid, projectId)
    ).use { cursor ->
      while (cursor.moveToNext()) {
        val cid = cursor.getString(0)
        val partObj = JSONObject(cursor.getString(1))
        partsByChapter.getOrPut(cid) { mutableListOf() }.add(partObj)
      }
    }

    db.query(
      "SELECT chapter_id, payload_json FROM chapters WHERE owner_uid = ? AND project_id = ? ORDER BY chapter_number ASC",
      arrayOf(ownerUid, projectId)
    ).use { cursor ->
      while (cursor.moveToNext()) {
        val cid = cursor.getString(0)
        val chObj = JSONObject(cursor.getString(1))
        val chParts = JSONArray()
        partsByChapter[cid]?.forEach { chParts.put(it) }
        chObj.put("parts", chParts)
        chaptersList.add(chObj)
      }
    }

    val arr = JSONArray()
    chaptersList.forEach { arr.put(it) }
    return arr
  }

  private fun getProjectScenesAndShotsInternal(
    db: SupportSQLiteDatabase,
    ownerUid: String,
    projectId: String
  ): Pair<JSONArray, JSONArray> {
    val scenesArr = JSONArray()
    db.query(
      "SELECT payload_json FROM cinematic_scenes WHERE owner_uid = ? AND project_id = ? ORDER BY scene_number ASC",
      arrayOf(ownerUid, projectId)
    ).use { cursor ->
      while (cursor.moveToNext()) {
        scenesArr.put(JSONObject(cursor.getString(0)))
      }
    }

    val shotsArr = JSONArray()
    db.query(
      "SELECT payload_json FROM cinematic_shots WHERE owner_uid = ? AND project_id = ? ORDER BY shot_number ASC",
      arrayOf(ownerUid, projectId)
    ).use { cursor ->
      while (cursor.moveToNext()) {
        shotsArr.put(JSONObject(cursor.getString(0)))
      }
    }

    return Pair(scenesArr, shotsArr)
  }

  private fun saveProjectInOpenTx(
    db: SupportSQLiteDatabase,
    ownerUid: String,
    projectObj: JSONObject,
    expectedUpdatedAt: String? = null
  ): JSObject {
    val meta = projectObj.optJSONObject("project")
      ?: throw IllegalArgumentException("Project payload is missing 'project' metadata.")
    val projectId = requireNonEmpty(meta.optString("project_id", ""), "project_id")
    requireSqlCipherProjectOwner(projectId, ownerUid, projectObj.optString("owner_uid", ""))

    // Read the authoritative version from the current SQLCipher transaction, never from the client payload.
    val existingUpdatedAt = db.query(
      "SELECT updated_at FROM projects WHERE owner_uid = ? AND project_id = ? LIMIT 1",
      arrayOf(ownerUid, projectId)
    ).use { cursor ->
      if (cursor.moveToFirst()) cursor.getString(0) else null
    }
    requireExpectedSqlCipherVersion(projectId, expectedUpdatedAt, existingUpdatedAt)

    val now = nextSqlCipherUpdatedAt(Instant.now(), existingUpdatedAt)
    meta.put("updated_at", now)
    projectObj.put("owner_uid", ownerUid)

    val shell = buildSlimProjectShell(projectObj, ownerUid)
    val workflowStage = projectObj.optJSONObject("workflow")?.optString("current_stage", "story_input") ?: "story_input"
    val genreJson = (meta.optJSONArray("genre") ?: JSONArray()).toString()
    val createdAt = if (meta.isNull("created_at")) null else meta.optString("created_at", "").takeIf { it.isNotEmpty() }

    val projValues = ContentValues().apply {
      put("owner_uid", ownerUid)
      put("project_id", projectId)
      put("title", meta.optString("title", "Untitled Story"))
      put("genre_json", genreJson)
      put("workflow_stage", workflowStage)
      put("updated_at", now)
      if (createdAt != null) put("created_at", createdAt) else putNull("created_at")
      put("payload_json", shell.toString())
    }
    db.insert("projects", SQLiteDatabase.CONFLICT_REPLACE, projValues)

    // Clear normalized child records strictly for this (owner_uid, project_id)
    val childArgs = arrayOf(ownerUid, projectId)
    db.delete("chapters", "owner_uid = ? AND project_id = ?", childArgs)
    db.delete("chapter_parts", "owner_uid = ? AND project_id = ?", childArgs)
    db.delete("cinematic_scenes", "owner_uid = ? AND project_id = ?", childArgs)
    db.delete("cinematic_shots", "owner_uid = ? AND project_id = ?", childArgs)

    val chaptersArr = projectObj.optJSONArray("chapters") ?: JSONArray()
    for (i in 0 until chaptersArr.length()) {
      val ch = chaptersArr.optJSONObject(i) ?: continue
      val chapterId = ch.optString("chapter_id", "").trim().ifEmpty { continue }
      val partsArr = ch.optJSONArray("parts") ?: JSONArray()
      val chShell = JSONObject(ch.toString())
      chShell.put("parts", JSONArray())

      val chValues = ContentValues().apply {
        put("owner_uid", ownerUid)
        put("project_id", projectId)
        put("chapter_id", chapterId)
        put("chapter_number", ch.optInt("chapter_number", i + 1))
        put("title", ch.optString("title", ""))
        put("approval_status", ch.optString("approval_status", "not_required"))
        put("payload_json", chShell.toString())
      }
      db.insert("chapters", SQLiteDatabase.CONFLICT_REPLACE, chValues)

      for (j in 0 until partsArr.length()) {
        val part = partsArr.optJSONObject(j) ?: continue
        val partId = part.optString("part_id", "").trim().ifEmpty { continue }
        val partValues = ContentValues().apply {
          put("owner_uid", ownerUid)
          put("project_id", projectId)
          put("chapter_id", chapterId)
          put("part_id", partId)
          put("part_number", part.optInt("part_number", j + 1))
          put("approval_status", part.optString("approval_status", "generated"))
          put("payload_json", part.toString())
        }
        db.insert("chapter_parts", SQLiteDatabase.CONFLICT_REPLACE, partValues)
      }
    }

    val scenesArr = projectObj.optJSONArray("scenes") ?: JSONArray()
    for (i in 0 until scenesArr.length()) {
      val sc = scenesArr.optJSONObject(i) ?: continue
      val sceneId = sc.optString("scene_id", "").trim().ifEmpty { continue }
      val scValues = ContentValues().apply {
        put("owner_uid", ownerUid)
        put("project_id", projectId)
        put("scene_id", sceneId)
        put("scene_number", sc.optInt("scene_number", i + 1))
        put("source_chapter_id", sc.optString("source_chapter_id", ""))
        put("payload_json", sc.toString())
      }
      db.insert("cinematic_scenes", SQLiteDatabase.CONFLICT_REPLACE, scValues)
    }

    val shotsArr = projectObj.optJSONArray("shots") ?: JSONArray()
    for (i in 0 until shotsArr.length()) {
      val sh = shotsArr.optJSONObject(i) ?: continue
      val shotId = sh.optString("shot_id", "").trim().ifEmpty { continue }
      val shValues = ContentValues().apply {
        put("owner_uid", ownerUid)
        put("project_id", projectId)
        put("scene_id", sh.optString("scene_id", ""))
        put("shot_id", shotId)
        put("shot_number", sh.optInt("shot_number", i + 1))
        put("payload_json", sh.toString())
      }
      db.insert("cinematic_shots", SQLiteDatabase.CONFLICT_REPLACE, shValues)
    }

    return JSObject.fromJSONObject(projectObj)
  }

  fun getWorkspaceState(ownerUid: String): JSObject? = inRead { db ->
    val uid = requireOwner(ownerUid)
    db.query(
      "SELECT owner_uid, active_project_id, active_key_id, active_model_id, ui_preferences_json, updated_at FROM workspace_state WHERE owner_uid = ? LIMIT 1",
      arrayOf(uid)
    ).use { cursor ->
      if (!cursor.moveToFirst()) return@inRead null
      val res = JSObject()
      res.put("owner_uid", cursor.getString(0))
      res.put("active_project_id", if (cursor.isNull(1)) JSONObject.NULL else cursor.getString(1))
      res.put("active_key_id", if (cursor.isNull(2)) JSONObject.NULL else cursor.getString(2))
      res.put("active_model_id", if (cursor.isNull(3)) JSONObject.NULL else cursor.getString(3))
      res.put("ui_preferences", JSObject(cursor.getString(4)))
      res.put("updated_at", cursor.getString(5))
      return@inRead res
    }
  }

  fun saveWorkspaceState(stateObj: JSONObject): JSObject = inWriteTx { db ->
    val uid = requireOwner(stateObj.optString("owner_uid", ""))
    val activeProjectId = if (stateObj.isNull("active_project_id")) null else stateObj.optString("active_project_id", "").takeIf { it.isNotEmpty() }
    val activeKeyId = if (stateObj.isNull("active_key_id")) null else stateObj.optString("active_key_id", "").takeIf { it.isNotEmpty() }
    val activeModelId = if (stateObj.isNull("active_model_id")) null else stateObj.optString("active_model_id", "").takeIf { it.isNotEmpty() }
    val prefsObj = stateObj.optJSONObject("ui_preferences") ?: JSONObject()
    val updatedAt = stateObj.optString("updated_at", "").ifBlank { Instant.now().toString() }

    val values = ContentValues().apply {
      put("owner_uid", uid)
      if (activeProjectId != null) put("active_project_id", activeProjectId) else putNull("active_project_id")
      if (activeKeyId != null) put("active_key_id", activeKeyId) else putNull("active_key_id")
      if (activeModelId != null) put("active_model_id", activeModelId) else putNull("active_model_id")
      put("ui_preferences_json", prefsObj.toString())
      put("updated_at", updatedAt)
    }
    db.insert("workspace_state", SQLiteDatabase.CONFLICT_REPLACE, values)

    val out = JSObject()
    out.put("owner_uid", uid)
    out.put("active_project_id", activeProjectId ?: JSONObject.NULL)
    out.put("active_key_id", activeKeyId ?: JSONObject.NULL)
    out.put("active_model_id", activeModelId ?: JSONObject.NULL)
    out.put("ui_preferences", JSObject.fromJSONObject(prefsObj))
    out.put("updated_at", updatedAt)
    return@inWriteTx out
  }

  fun listProjects(ownerUid: String): JSArray = inRead { db ->
    val uid = requireOwner(ownerUid)
    val rows = mutableListOf<Pair<String, String>>()
    db.query(
      "SELECT project_id, payload_json FROM projects WHERE owner_uid = ? ORDER BY updated_at DESC",
      arrayOf(uid)
    ).use { cursor ->
      while (cursor.moveToNext()) {
        rows.add(Pair(cursor.getString(0), cursor.getString(1)))
      }
    }
    val arr = JSArray()
    for ((projectId, shellJson) in rows) {
      arr.put(hydrateProject(db, uid, projectId, shellJson))
    }
    return@inRead arr
  }

  fun getProject(ownerUid: String, projectId: String): JSObject? = inRead { db ->
    val uid = requireOwner(ownerUid)
    val pid = projectId.trim()
    if (pid.isEmpty()) return@inRead null
    db.query(
      "SELECT payload_json FROM projects WHERE owner_uid = ? AND project_id = ? LIMIT 1",
      arrayOf(uid, pid)
    ).use { cursor ->
      if (!cursor.moveToFirst()) return@inRead null
      return@inRead hydrateProject(db, uid, pid, cursor.getString(0))
    }
  }

  fun saveProjectAtomic(
    ownerUid: String,
    projectObj: JSONObject,
    expectedUpdatedAt: String? = null
  ): JSObject = inWriteTx { db ->
    val uid = requireOwner(ownerUid)
    saveProjectInOpenTx(db, uid, projectObj, expectedUpdatedAt)
  }

  fun deleteProject(ownerUid: String, projectId: String): Boolean = inWriteTx { db ->
    val uid = requireOwner(ownerUid)
    val pid = projectId.trim()
    if (pid.isEmpty()) return@inWriteTx false
    val existed = projectRowExistsForOwner(db, uid, pid)
    if (!existed) return@inWriteTx false

    val args = arrayOf(uid, pid)
    db.delete("projects", "owner_uid = ? AND project_id = ?", args)
    db.delete("chapters", "owner_uid = ? AND project_id = ?", args)
    db.delete("chapter_parts", "owner_uid = ? AND project_id = ?", args)
    db.delete("cinematic_scenes", "owner_uid = ? AND project_id = ?", args)
    db.delete("cinematic_shots", "owner_uid = ? AND project_id = ?", args)
    db.delete("revision_snapshots", "owner_uid = ? AND project_id = ?", args)
    db.delete("process_checkpoints", "owner_uid = ? AND project_id = ?", args)
    db.delete("telemetry_events", "owner_uid = ? AND project_id = ?", args)

    db.query(
      "SELECT active_project_id FROM workspace_state WHERE owner_uid = ? LIMIT 1",
      arrayOf(uid)
    ).use { cursor ->
      if (cursor.moveToFirst() && cursor.getString(0) == pid) {
        val nextId: String? = db.query(
          "SELECT project_id FROM projects WHERE owner_uid = ? ORDER BY updated_at DESC LIMIT 1",
          arrayOf(uid)
        ).use { nextCur ->
          if (nextCur.moveToFirst()) nextCur.getString(0) else null
        }
        val upd = ContentValues().apply {
          if (nextId != null) put("active_project_id", nextId) else putNull("active_project_id")
          put("updated_at", Instant.now().toString())
        }
        db.update("workspace_state", SQLiteDatabase.CONFLICT_REPLACE, upd, "owner_uid = ?", arrayOf(uid))
      }
    }
    return@inWriteTx true
  }

  fun getProjectChapters(ownerUid: String, projectId: String): JSArray = inRead { db ->
    val uid = requireOwner(ownerUid)
    val pid = projectId.trim()
    if (pid.isEmpty()) return@inRead JSArray()
    val arr = getProjectChaptersInternal(db, uid, pid)
    val out = JSArray()
    for (i in 0 until arr.length()) {
      out.put(JSObject.fromJSONObject(arr.getJSONObject(i)))
    }
    return@inRead out
  }

  fun saveChapterPartAtomic(
    ownerUid: String,
    projectId: String,
    chapterId: String,
    partObj: JSONObject
  ): JSObject = inWriteTx { db ->
    val uid = requireOwner(ownerUid)
    val pid = requireNonEmpty(projectId, "project_id")
    val cid = requireNonEmpty(chapterId, "chapter_id")
    if (!projectRowExistsForOwner(db, uid, pid)) {
      throw SecurityException("Project \"$pid\" does not exist for the active account.")
    }
    if (!chapterRowExistsForOwner(db, uid, pid, cid)) {
      throw SecurityException("Chapter \"$cid\" does not exist in project \"$pid\" for the active account.")
    }
    val partId = requireNonEmpty(partObj.optString("part_id", ""), "part_id")
    requireNoForeignOwner(partObj, uid, "Chapter part \"$partId\"")
    val partValues = ContentValues().apply {
      put("owner_uid", uid)
      put("project_id", pid)
      put("chapter_id", cid)
      put("part_id", partId)
      put("part_number", partObj.optInt("part_number", 1))
      put("approval_status", partObj.optString("approval_status", "generated"))
      put("payload_json", partObj.toString())
    }
    db.insert("chapter_parts", SQLiteDatabase.CONFLICT_REPLACE, partValues)
    val projUpd = ContentValues().apply { put("updated_at", Instant.now().toString()) }
    db.update("projects", SQLiteDatabase.CONFLICT_REPLACE, projUpd, "owner_uid = ? AND project_id = ?", arrayOf(uid, pid))
    return@inWriteTx JSObject.fromJSONObject(partObj)
  }

  fun getProjectScenesAndShots(ownerUid: String, projectId: String): Pair<JSArray, JSArray> = inRead { db ->
    val uid = requireOwner(ownerUid)
    val pid = projectId.trim()
    if (pid.isEmpty()) return@inRead Pair(JSArray(), JSArray())
    val pair = getProjectScenesAndShotsInternal(db, uid, pid)
    val scOut = JSArray()
    for (i in 0 until pair.first.length()) scOut.put(JSObject.fromJSONObject(pair.first.getJSONObject(i)))
    val shOut = JSArray()
    for (i in 0 until pair.second.length()) shOut.put(JSObject.fromJSONObject(pair.second.getJSONObject(i)))
    return@inRead Pair(scOut, shOut)
  }

  fun saveCheckpoint(recordObj: JSONObject): JSObject = inWriteTx { db ->
    val uid = requireOwner(recordObj.optString("owner_uid", ""))
    val pid = requireNonEmpty(recordObj.optString("project_id", ""), "project_id")
    val checkpointId = requireNonEmpty(recordObj.optString("checkpoint_id", ""), "checkpoint_id")

    if (!projectRowExistsForOwner(db, uid, pid)) {
      throw SecurityException(
        "Cannot save checkpoint for project \"$pid\": project does not exist for the active account."
      )
    }

    val updatedAt = recordObj.optString("updated_at", "").ifBlank { Instant.now().toString() }
    recordObj.put("updated_at", updatedAt)

    val values = ContentValues().apply {
      put("owner_uid", uid)
      put("checkpoint_id", checkpointId)
      put("project_id", pid)
      put("process_kind", recordObj.optString("process_kind", "process_01"))
      put("status", recordObj.optString("status", "IDLE"))
      put("updated_at", updatedAt)
      put("payload_json", recordObj.toString())
    }
    db.insert("process_checkpoints", SQLiteDatabase.CONFLICT_REPLACE, values)
    return@inWriteTx JSObject.fromJSONObject(recordObj)
  }

  fun getLatestCheckpoint(ownerUid: String, projectId: String, processKind: String): JSObject? = inRead { db ->
    val uid = requireOwner(ownerUid)
    val pid = projectId.trim()
    if (pid.isEmpty()) return@inRead null
    db.query(
      "SELECT payload_json FROM process_checkpoints WHERE owner_uid = ? AND project_id = ? AND process_kind = ? ORDER BY updated_at DESC LIMIT 1",
      arrayOf(uid, pid, processKind)
    ).use { cursor ->
      if (!cursor.moveToFirst()) return@inRead null
      return@inRead JSObject(cursor.getString(0))
    }
  }

  fun listCheckpoints(ownerUid: String, projectId: String): JSArray = inRead { db ->
    val uid = requireOwner(ownerUid)
    val pid = projectId.trim()
    val arr = JSArray()
    if (pid.isEmpty()) return@inRead arr
    db.query(
      "SELECT payload_json FROM process_checkpoints WHERE owner_uid = ? AND project_id = ? ORDER BY updated_at DESC",
      arrayOf(uid, pid)
    ).use { cursor ->
      while (cursor.moveToNext()) {
        arr.put(JSObject(cursor.getString(0)))
      }
    }
    return@inRead arr
  }

  fun saveRevisionSnapshot(recordObj: JSONObject): JSObject = inWriteTx { db ->
    val uid = requireOwner(recordObj.optString("owner_uid", ""))
    val pid = requireNonEmpty(recordObj.optString("project_id", ""), "project_id")
    val snapshotId = requireNonEmpty(recordObj.optString("snapshot_id", ""), "snapshot_id")

    if (!projectRowExistsForOwner(db, uid, pid)) {
      throw SecurityException(
        "Cannot save revision snapshot for project \"$pid\": project does not exist for the active account."
      )
    }

    val createdAt = recordObj.optString("created_at", "").ifBlank { Instant.now().toString() }
    recordObj.put("created_at", createdAt)

    val values = ContentValues().apply {
      put("owner_uid", uid)
      put("snapshot_id", snapshotId)
      put("project_id", pid)
      put("kind", recordObj.optString("kind", "revision"))
      put("sha256_digest", recordObj.optString("sha256_digest", ""))
      put("payload_json", recordObj.toString())
      put("created_at", createdAt)
    }
    db.insert("revision_snapshots", SQLiteDatabase.CONFLICT_REPLACE, values)
    return@inWriteTx JSObject.fromJSONObject(recordObj)
  }

  fun listRevisionSnapshots(ownerUid: String, projectId: String): JSArray = inRead { db ->
    val uid = requireOwner(ownerUid)
    val pid = projectId.trim()
    val arr = JSArray()
    if (pid.isEmpty()) return@inRead arr
    db.query(
      "SELECT payload_json FROM revision_snapshots WHERE owner_uid = ? AND project_id = ? ORDER BY created_at DESC",
      arrayOf(uid, pid)
    ).use { cursor ->
      while (cursor.moveToNext()) {
        arr.put(JSObject(cursor.getString(0)))
      }
    }
    return@inRead arr
  }

  fun getAnimationReferenceLibrary(ownerUid: String): JSObject? = inRead { db ->
    val uid = requireOwner(ownerUid)
    db.query(
      "SELECT payload_json FROM animation_references WHERE owner_uid = ? LIMIT 1",
      arrayOf(uid)
    ).use { cursor ->
      if (!cursor.moveToFirst()) return@inRead null
      return@inRead JSObject(cursor.getString(0))
    }
  }

  fun saveAnimationReferenceLibrary(ownerUid: String, libraryObj: JSONObject): JSObject = inWriteTx { db ->
    val uid = requireOwner(ownerUid)
    val updatedAt = Instant.now().toString()
    val values = ContentValues().apply {
      put("owner_uid", uid)
      put("payload_json", libraryObj.toString())
      put("updated_at", updatedAt)
    }
    db.insert("animation_references", SQLiteDatabase.CONFLICT_REPLACE, values)
    val record = JSObject()
    record.put("owner_uid", uid)
    record.put("library", JSObject.fromJSONObject(libraryObj))
    record.put("updated_at", updatedAt)
    return@inWriteTx record
  }

  fun saveBackupRecord(
    ownerUid: String,
    manifestObj: JSONObject,
    envelopeJson: String,
    maxBackupsPerOwner: Int
  ): JSObject = inWriteTx { db ->
    val uid = requireOwner(ownerUid)
    val backupId = requireNonEmpty(manifestObj.optString("backup_id", ""), "backup_id")
    val manifestOwner = manifestObj.optString("owner_uid", "").trim()
    if (manifestOwner.isNotEmpty() && manifestOwner != uid) {
      throw SecurityException("Backup manifest owner_uid does not match the active account.")
    }
    manifestObj.put("owner_uid", uid)
    val values = ContentValues().apply {
      put("owner_uid", uid)
      put("backup_id", backupId)
      put("label", manifestObj.optString("label", "manual_checkpoint"))
      put("projects_count", manifestObj.optInt("projects_count", 0))
      put("size_bytes", manifestObj.optLong("size_bytes", 0L))
      put("sha256_digest", manifestObj.optString("sha256_digest", ""))
      put("created_at", manifestObj.optString("created_at", Instant.now().toString()))
      put("manifest_json", manifestObj.toString())
      put("envelope_json", envelopeJson)
    }
    db.insert("backups", SQLiteDatabase.CONFLICT_REPLACE, values)

    val cap = maxOf(1, maxBackupsPerOwner)
    val toPrune = mutableListOf<String>()
    db.query(
      "SELECT backup_id FROM backups WHERE owner_uid = ? ORDER BY created_at DESC",
      arrayOf(uid)
    ).use { cursor ->
      var idx = 0
      while (cursor.moveToNext()) {
        if (idx >= cap) {
          toPrune.add(cursor.getString(0))
        }
        idx++
      }
    }
    for (staleId in toPrune) {
      db.delete("backups", "owner_uid = ? AND backup_id = ?", arrayOf(uid, staleId))
    }

    return@inWriteTx JSObject.fromJSONObject(manifestObj)
  }

  fun listBackups(ownerUid: String): JSArray = inRead { db ->
    val uid = requireOwner(ownerUid)
    val arr = JSArray()
    db.query(
      "SELECT manifest_json FROM backups WHERE owner_uid = ? ORDER BY created_at DESC",
      arrayOf(uid)
    ).use { cursor ->
      while (cursor.moveToNext()) {
        arr.put(JSObject(cursor.getString(0)))
      }
    }
    return@inRead arr
  }

  fun getBackupRecord(ownerUid: String, backupId: String): JSObject? = inRead { db ->
    val uid = requireOwner(ownerUid)
    val bid = backupId.trim()
    if (bid.isEmpty()) return@inRead null
    db.query(
      "SELECT manifest_json, envelope_json FROM backups WHERE owner_uid = ? AND backup_id = ? LIMIT 1",
      arrayOf(uid, bid)
    ).use { cursor ->
      if (!cursor.moveToFirst()) return@inRead null
      val row = JSObject()
      row.put("manifest", JSObject(cursor.getString(0)))
      row.put("envelopeJson", cursor.getString(1))
      return@inRead row
    }
  }

  fun restoreProjectsAtomic(
    ownerUid: String,
    projectsArr: JSONArray,
    activeProjectId: String?
  ): Pair<String?, Int> = inWriteTx { db ->
    val uid = requireOwner(ownerUid)

    // Pre-validate every restore entry and ownership BEFORE executing any DELETE statements
    val validatedProjects = mutableListOf<Pair<String, JSONObject>>()
    val restoredIds = mutableSetOf<String>()
    for (i in 0 until projectsArr.length()) {
      val projObj = projectsArr.optJSONObject(i)
        ?: throw IllegalArgumentException("Restore payload contains a non-object project entry at index $i.")
      val meta = projObj.optJSONObject("project")
        ?: throw IllegalArgumentException("Restore project at index $i is missing 'project' metadata.")
      val pid = requireNonEmpty(meta.optString("project_id", ""), "project_id")
      requireNoForeignOwner(projObj, uid, "Restore project \"$pid\"")
      restoredIds.add(pid)
      validatedProjects.add(Pair(pid, projObj))
    }

    val ownerArgs = arrayOf(uid)
    db.delete("projects", "owner_uid = ?", ownerArgs)
    db.delete("chapters", "owner_uid = ?", ownerArgs)
    db.delete("chapter_parts", "owner_uid = ?", ownerArgs)
    db.delete("cinematic_scenes", "owner_uid = ?", ownerArgs)
    db.delete("cinematic_shots", "owner_uid = ?", ownerArgs)

    for ((_, projObj) in validatedProjects) {
      saveProjectInOpenTx(db, uid, projObj)
    }

    // Purge stale revision_snapshots and process_checkpoints for projects absent from restored backup
    val staleSnapshotIds = mutableListOf<String>()
    db.query(
      "SELECT snapshot_id, project_id FROM revision_snapshots WHERE owner_uid = ?",
      ownerArgs
    ).use { cursor ->
      while (cursor.moveToNext()) {
        if (!restoredIds.contains(cursor.getString(1))) {
          staleSnapshotIds.add(cursor.getString(0))
        }
      }
    }
    for (sid in staleSnapshotIds) {
      db.delete("revision_snapshots", "owner_uid = ? AND snapshot_id = ?", arrayOf(uid, sid))
    }

    val staleCheckpointIds = mutableListOf<String>()
    db.query(
      "SELECT checkpoint_id, project_id FROM process_checkpoints WHERE owner_uid = ?",
      ownerArgs
    ).use { cursor ->
      while (cursor.moveToNext()) {
        if (!restoredIds.contains(cursor.getString(1))) {
          staleCheckpointIds.add(cursor.getString(0))
        }
      }
    }
    for (cid in staleCheckpointIds) {
      db.delete("process_checkpoints", "owner_uid = ? AND checkpoint_id = ?", arrayOf(uid, cid))
    }

    val resolvedActive = when {
      !activeProjectId.isNullOrBlank() && restoredIds.contains(activeProjectId) -> activeProjectId
      else -> restoredIds.firstOrNull()
    }

    val existingState = db.query(
      "SELECT active_key_id, active_model_id, ui_preferences_json FROM workspace_state WHERE owner_uid = ? LIMIT 1",
      ownerArgs
    ).use { cursor ->
      if (cursor.moveToFirst()) {
        Triple(
          if (cursor.isNull(0)) null else cursor.getString(0),
          if (cursor.isNull(1)) null else cursor.getString(1),
          cursor.getString(2)
        )
      } else {
        Triple(null, null, "{}")
      }
    }

    val wsValues = ContentValues().apply {
      put("owner_uid", uid)
      if (resolvedActive != null) put("active_project_id", resolvedActive) else putNull("active_project_id")
      if (existingState.first != null) put("active_key_id", existingState.first) else putNull("active_key_id")
      if (existingState.second != null) put("active_model_id", existingState.second) else putNull("active_model_id")
      put("ui_preferences_json", existingState.third)
      put("updated_at", Instant.now().toString())
    }
    db.insert("workspace_state", SQLiteDatabase.CONFLICT_REPLACE, wsValues)

    return@inWriteTx Pair(resolvedActive, restoredIds.size)
  }


  fun restorePortableBackupAtomic(
    ownerUid: String,
    payload: JSONObject
  ): Pair<String?, Int> = inWriteTx { db ->
    val uid = requireOwner(ownerUid)
    if (payload.optInt("schemaVersion", -1) != 1) {
      throw IllegalArgumentException("Unsupported portable Chicken backup schema version.")
    }
    val projectsArr = payload.optJSONArray("projects")
      ?: throw IllegalArgumentException("Portable backup projects array is required.")
    val checkpointsArr = payload.optJSONArray("checkpoints")
      ?: throw IllegalArgumentException("Portable backup checkpoints array is required.")
    val revisionsArr = payload.optJSONArray("revisionSnapshots")
      ?: throw IllegalArgumentException("Portable backup revisionSnapshots array is required.")
    val validatedProjects = mutableListOf<Pair<String, JSONObject>>()
    val restoredIds = mutableSetOf<String>()
    for (i in 0 until projectsArr.length()) {
      val source = projectsArr.optJSONObject(i)
        ?: throw IllegalArgumentException("Portable backup project at index $i is invalid.")
      val meta = source.optJSONObject("project")
        ?: throw IllegalArgumentException("Portable backup project at index $i is missing metadata.")
      val pid = requireNonEmpty(meta.optString("project_id", ""), "project_id")
      if (!restoredIds.add(pid)) throw IllegalArgumentException("Portable backup contains duplicate project ID: $pid")
      validatedProjects.add(Pair(pid, JSONObject(source.toString()).put("owner_uid", uid)))
    }
    val validatedCheckpoints = mutableListOf<JSONObject>()
    for (i in 0 until checkpointsArr.length()) {
      val record = checkpointsArr.optJSONObject(i)
        ?: throw IllegalArgumentException("Portable backup checkpoint at index $i is invalid.")
      val checkpointId = requireNonEmpty(record.optString("checkpoint_id", ""), "checkpoint_id")
      val projectId = requireNonEmpty(record.optString("project_id", ""), "project_id")
      if (!restoredIds.contains(projectId)) throw IllegalArgumentException("Checkpoint $checkpointId references a project outside this backup.")
      validatedCheckpoints.add(JSONObject(record.toString()).put("owner_uid", uid))
    }
    val validatedRevisions = mutableListOf<JSONObject>()
    for (i in 0 until revisionsArr.length()) {
      val record = revisionsArr.optJSONObject(i)
        ?: throw IllegalArgumentException("Portable backup revision snapshot at index $i is invalid.")
      val snapshotId = requireNonEmpty(record.optString("snapshot_id", ""), "snapshot_id")
      val projectId = requireNonEmpty(record.optString("project_id", ""), "project_id")
      if (!restoredIds.contains(projectId)) throw IllegalArgumentException("Revision snapshot $snapshotId references a project outside this backup.")
      validatedRevisions.add(JSONObject(record.toString()).put("owner_uid", uid))
    }
    val workspace = payload.optJSONObject("workspaceState")
    val requestedActive = workspace?.optString("active_project_id", "")?.takeIf { it.isNotBlank() }
    val resolvedActive = requestedActive?.takeIf { restoredIds.contains(it) } ?: restoredIds.firstOrNull()
    val animation = payload.optJSONObject("animationReferences")

    val ownerArgs = arrayOf(uid)
    db.delete("projects", "owner_uid = ?", ownerArgs)
    db.delete("chapters", "owner_uid = ?", ownerArgs)
    db.delete("chapter_parts", "owner_uid = ?", ownerArgs)
    db.delete("cinematic_scenes", "owner_uid = ?", ownerArgs)
    db.delete("cinematic_shots", "owner_uid = ?", ownerArgs)
    db.delete("revision_snapshots", "owner_uid = ?", ownerArgs)
    db.delete("process_checkpoints", "owner_uid = ?", ownerArgs)
    db.delete("animation_references", "owner_uid = ?", ownerArgs)
    for ((_, project) in validatedProjects) saveProjectInOpenTx(db, uid, project)

    for (record in validatedCheckpoints) {
      val values = ContentValues().apply {
        put("owner_uid", uid)
        put("checkpoint_id", record.optString("checkpoint_id"))
        put("project_id", record.optString("project_id"))
        put("process_kind", record.optString("process_kind", "process_01"))
        put("status", record.optString("status", "IDLE"))
        put("updated_at", record.optString("updated_at", Instant.now().toString()))
        put("payload_json", record.toString())
      }
      db.insert("process_checkpoints", SQLiteDatabase.CONFLICT_REPLACE, values)
    }
    for (record in validatedRevisions) {
      val values = ContentValues().apply {
        put("owner_uid", uid)
        put("snapshot_id", record.optString("snapshot_id"))
        put("project_id", record.optString("project_id"))
        put("kind", record.optString("kind", "revision"))
        put("sha256_digest", record.optString("sha256_digest", ""))
        put("payload_json", record.toString())
        put("created_at", record.optString("created_at", Instant.now().toString()))
      }
      db.insert("revision_snapshots", SQLiteDatabase.CONFLICT_REPLACE, values)
    }
    if (animation != null) {
      val values = ContentValues().apply {
        put("owner_uid", uid)
        put("payload_json", animation.toString())
        put("updated_at", Instant.now().toString())
      }
      db.insert("animation_references", SQLiteDatabase.CONFLICT_REPLACE, values)
    }
    val wsValues = ContentValues().apply {
      put("owner_uid", uid)
      if (resolvedActive != null) put("active_project_id", resolvedActive) else putNull("active_project_id")
      putNull("active_key_id")
      val activeModel = workspace?.optString("active_model_id", "")?.takeIf { it.isNotBlank() }
      if (activeModel != null) put("active_model_id", activeModel) else putNull("active_model_id")
      put("ui_preferences_json", workspace?.optJSONObject("ui_preferences")?.toString() ?: "{}")
      put("updated_at", workspace?.optString("updated_at", "")?.ifBlank { Instant.now().toString() } ?: Instant.now().toString())
    }
    db.insert("workspace_state", SQLiteDatabase.CONFLICT_REPLACE, wsValues)
    Pair(resolvedActive, restoredIds.size)
  }

  fun saveHookBankRecord(ownerUid: String, recordObj: JSONObject): JSObject = inWriteTx { db ->
    val uid = requireOwner(ownerUid)
    val clean = validateSqlCipherHookBankRecord(uid, recordObj)
    val hookId = clean.optString("hook_id")
    val existingRecord = db.query(
      "SELECT payload_json, created_at FROM hook_bank WHERE owner_uid = ? AND hook_id = ? LIMIT 1",
      arrayOf(uid, hookId)
    ).use { cursor ->
      if (cursor.moveToFirst()) JSONObject(cursor.getString(0)).put("created_at", cursor.getString(1)) else null
    }
    val saved = validateSqlCipherHookBankRecord(
      uid,
      preserveSqlCipherHookBankLifecycleState(existingRecord, clean)
    )

    val payloadJson = saved.toString()
    if (payloadJson.toByteArray(Charsets.UTF_8).size > MAX_HOOK_BANK_PAYLOAD_BYTES) {
      throw IllegalArgumentException("Hook bank payload exceeds the 64 KiB limit.")
    }
    val values = ContentValues().apply {
      put("owner_uid", uid)
      put("hook_id", hookId)
      put("payload_json", payloadJson)
      put("created_at", saved.optString("created_at"))
      put("updated_at", saved.optString("updated_at"))
    }
    db.insert("hook_bank", SQLiteDatabase.CONFLICT_REPLACE, values)
    return@inWriteTx JSObject.fromJSONObject(saved)
  }

  fun getHookBankRecord(ownerUid: String, hookId: String): JSObject? = inRead { db ->
    val uid = requireOwner(ownerUid)
    val cleanHookId = requireNonEmpty(hookId, "hook_id")
    db.query(
      "SELECT payload_json FROM hook_bank WHERE owner_uid = ? AND hook_id = ? LIMIT 1",
      arrayOf(uid, cleanHookId)
    ).use { cursor ->
      if (!cursor.moveToFirst()) return@inRead null
      return@inRead JSObject(cursor.getString(0))
    }
  }

  fun listHookBankRecords(ownerUid: String): JSArray = inRead { db ->
    val uid = requireOwner(ownerUid)
    val records = JSArray()
    db.query(
      "SELECT payload_json FROM hook_bank WHERE owner_uid = ? ORDER BY created_at DESC, hook_id ASC",
      arrayOf(uid)
    ).use { cursor ->
      while (cursor.moveToNext()) records.put(JSObject(cursor.getString(0)))
    }
    return@inRead records
  }

  fun deleteHookBankRecord(ownerUid: String, hookId: String): Boolean = inWriteTx { db ->
    val uid = requireOwner(ownerUid)
    val cleanHookId = requireNonEmpty(hookId, "hook_id")
    db.delete("hook_bank", "owner_uid = ? AND hook_id = ?", arrayOf(uid, cleanHookId)) > 0
  }

  fun appendTelemetryEvent(eventObj: JSONObject) = inWriteTx { db ->
    val uid = requireOwner(eventObj.optString("owner_uid", ""))
    val eventId = requireNonEmpty(eventObj.optString("event_id", ""), "event_id")
    val projectId = if (eventObj.isNull("project_id")) null else eventObj.optString("project_id", "").trim().takeIf { it.isNotEmpty() }
    if (projectId != null && !projectRowExistsForOwner(db, uid, projectId)) {
      throw SecurityException(
        "Cannot append telemetry event for project \"$projectId\": project does not exist for the active account."
      )
    }

    val createdAt = eventObj.optString("created_at", "").ifBlank { Instant.now().toString() }
    eventObj.put("created_at", createdAt)
    val values = ContentValues().apply {
      put("owner_uid", uid)
      put("event_id", eventId)
      if (projectId != null) put("project_id", projectId) else putNull("project_id")
      put("category", eventObj.optString("category", "general"))
      put("created_at", createdAt)
      put("payload_json", eventObj.toString())
    }
    db.insert("telemetry_events", SQLiteDatabase.CONFLICT_REPLACE, values)
  }

  fun listTelemetryEvents(ownerUid: String, limit: Int): JSArray = inRead { db ->
    val uid = requireOwner(ownerUid)
    val safeLimit = maxOf(1, minOf(500, limit))
    val arr = JSArray()
    db.query(
      "SELECT payload_json FROM telemetry_events WHERE owner_uid = ? ORDER BY created_at DESC LIMIT $safeLimit",
      arrayOf(uid)
    ).use { cursor ->
      while (cursor.moveToNext()) {
        arr.put(JSObject(cursor.getString(0)))
      }
    }
    return@inRead arr
  }

  fun getStorageStats(ownerUid: String): JSObject = inRead { db ->
    val uid = requireOwner(ownerUid)
    val args = arrayOf<Any>(uid)
    val stats = JSObject()
    stats.put("backend", "sqlite_cipher")
    stats.put("owner_uid", uid)
    stats.put("projects_count", queryScalarLong(db, "SELECT COUNT(*) FROM projects WHERE owner_uid = ?", args).toInt())
    stats.put("chapters_count", queryScalarLong(db, "SELECT COUNT(*) FROM chapters WHERE owner_uid = ?", args).toInt())
    stats.put("parts_count", queryScalarLong(db, "SELECT COUNT(*) FROM chapter_parts WHERE owner_uid = ?", args).toInt())
    stats.put("scenes_count", queryScalarLong(db, "SELECT COUNT(*) FROM cinematic_scenes WHERE owner_uid = ?", args).toInt())
    stats.put("shots_count", queryScalarLong(db, "SELECT COUNT(*) FROM cinematic_shots WHERE owner_uid = ?", args).toInt())
    stats.put("checkpoints_count", queryScalarLong(db, "SELECT COUNT(*) FROM process_checkpoints WHERE owner_uid = ?", args).toInt())
    stats.put("backups_count", queryScalarLong(db, "SELECT COUNT(*) FROM backups WHERE owner_uid = ?", args).toInt())
    stats.put("backups_bytes", queryScalarLong(db, "SELECT COALESCE(SUM(size_bytes), 0) FROM backups WHERE owner_uid = ?", args))
    stats.put(
      "has_animation_references",
      queryScalarLong(db, "SELECT COUNT(*) FROM animation_references WHERE owner_uid = ?", args) > 0L
    )
    return@inRead stats
  }

  /**
   * Read-only inventory of owner namespaces in the encrypted database.
   *
   * This is used only after the native device identity has activated a Local Mode
   * session. It reveals counts, never project payloads or API-key ciphertext.
   * No owner rows are reassigned or modified by this inspection.
   */
  fun inspectOwnerNamespaces(): JSArray = inRead { db ->
    val owners = linkedSetOf<String>()
    db.query(
      """
      SELECT owner_uid FROM workspace_state
      UNION SELECT owner_uid FROM projects
      UNION SELECT owner_uid FROM chapters
      UNION SELECT owner_uid FROM chapter_parts
      UNION SELECT owner_uid FROM cinematic_scenes
      UNION SELECT owner_uid FROM cinematic_shots
      UNION SELECT owner_uid FROM revision_snapshots
      UNION SELECT owner_uid FROM process_checkpoints
      UNION SELECT owner_uid FROM animation_references
      UNION SELECT owner_uid FROM backups
      UNION SELECT owner_uid FROM telemetry_events
      UNION SELECT owner_uid FROM api_keys
      ORDER BY owner_uid
      """.trimIndent()
    ).use { cursor ->
      while (cursor.moveToNext()) {
        cursor.getString(0)?.trim()?.takeIf { it.isNotEmpty() }?.let(owners::add)
      }
    }

    val tables = listOf(
      "workspace_state",
      "projects",
      "chapters",
      "chapter_parts",
      "cinematic_scenes",
      "cinematic_shots",
      "revision_snapshots",
      "process_checkpoints",
      "animation_references",
      "backups",
      "telemetry_events",
      "api_keys"
    )
    val result = JSArray()
    for (owner in owners) {
      val counts = JSObject().put("owner_uid", owner)
      val args = arrayOf<Any>(owner)
      for (table in tables) {
        // Table names come only from the fixed allowlist above.
        val count = queryScalarLong(
          db,
          "SELECT COUNT(*) FROM $table WHERE owner_uid = ?",
          args
        )
        counts.put("${table}_count", count)
      }
      result.put(counts)
    }
    return@inRead result
  }

  // ==================== ENCRYPTED API KEY VAULT STORAGE ====================

  private fun cursorToEncryptedApiKeyRow(cursor: Cursor): EncryptedApiKeyRow {
    return EncryptedApiKeyRow(
      keyId = cursor.getString(0),
      ownerUid = cursor.getString(1),
      provider = cursor.getString(2),
      maskedApiKey = cursor.getString(3),
      label = cursor.getString(4),
      providerLabel = if (cursor.isNull(5)) null else cursor.getString(5),
      apiBaseUrl = if (cursor.isNull(6)) null else cursor.getString(6),
      ciphertextB64 = cursor.getString(7),
      ivB64 = cursor.getString(8),
      createdAt = cursor.getString(9),
      updatedAt = cursor.getString(10),
      lastTestedAt = if (cursor.isNull(11)) null else cursor.getString(11),
      connectionStatus = cursor.getString(12)
    )
  }

  fun listEncryptedApiKeys(ownerUid: String): List<EncryptedApiKeyRow> = inRead { db ->
    val uid = requireOwner(ownerUid)
    val list = mutableListOf<EncryptedApiKeyRow>()
    db.query(
      """
      SELECT key_id, owner_uid, provider, masked_api_key, label, provider_label, api_base_url,
             ciphertext_b64, iv_b64, created_at, updated_at, last_tested_at, connection_status
      FROM api_keys
      WHERE owner_uid = ?
      ORDER BY updated_at DESC
      """.trimIndent(),
      arrayOf(uid)
    ).use { cursor ->
      while (cursor.moveToNext()) {
        list.add(cursorToEncryptedApiKeyRow(cursor))
      }
    }
    return@inRead list
  }

  fun getEncryptedApiKey(ownerUid: String, keyId: String): EncryptedApiKeyRow? = inRead { db ->
    val uid = requireOwner(ownerUid)
    val cleanId = keyId.trim()
    if (cleanId.isEmpty()) return@inRead null
    db.query(
      """
      SELECT key_id, owner_uid, provider, masked_api_key, label, provider_label, api_base_url,
             ciphertext_b64, iv_b64, created_at, updated_at, last_tested_at, connection_status
      FROM api_keys
      WHERE owner_uid = ? AND key_id = ?
      LIMIT 1
      """.trimIndent(),
      arrayOf(uid, cleanId)
    ).use { cursor ->
      if (!cursor.moveToFirst()) return@inRead null
      return@inRead cursorToEncryptedApiKeyRow(cursor)
    }
  }

  fun upsertEncryptedApiKey(row: EncryptedApiKeyRow): EncryptedApiKeyRow = inWriteTx { db ->
    val uid = requireOwner(row.ownerUid)
    val cleanId = requireNonEmpty(row.keyId, "keyId")
    val values = ContentValues().apply {
      put("owner_uid", uid)
      put("key_id", cleanId)
      put("provider", row.provider)
      put("masked_api_key", row.maskedApiKey)
      put("label", row.label)
      if (row.providerLabel != null) put("provider_label", row.providerLabel) else putNull("provider_label")
      if (row.apiBaseUrl != null) put("api_base_url", row.apiBaseUrl) else putNull("api_base_url")
      put("ciphertext_b64", row.ciphertextB64)
      put("iv_b64", row.ivB64)
      put("created_at", row.createdAt)
      put("updated_at", row.updatedAt)
      if (row.lastTestedAt != null) put("last_tested_at", row.lastTestedAt) else putNull("last_tested_at")
      put("connection_status", row.connectionStatus)
    }
    db.insert("api_keys", SQLiteDatabase.CONFLICT_REPLACE, values)
    return@inWriteTx row
  }

  fun deleteEncryptedApiKey(ownerUid: String, keyId: String): Boolean = inWriteTx { db ->
    val uid = requireOwner(ownerUid)
    val cleanId = keyId.trim()
    if (cleanId.isEmpty()) return@inWriteTx false
    val affected = db.delete("api_keys", "owner_uid = ? AND key_id = ?", arrayOf(uid, cleanId))
    return@inWriteTx affected > 0
  }

  fun close() {
    synchronized(dbLock) {
      openHelper.close()
    }
  }
}
