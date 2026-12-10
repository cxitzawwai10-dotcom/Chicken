package com.cinematicaistudio.novelengine;

import static org.junit.Assert.*;

import android.content.Context;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;
import androidx.sqlite.db.SupportSQLiteDatabase;
import androidx.sqlite.db.SupportSQLiteOpenHelper;
import com.cinematicaistudio.novelengine.storage.StudioSqlCipherOpenHelper;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import net.zetetic.database.sqlcipher.SupportOpenHelperFactory;
import java.io.File;
import java.io.FileInputStream;
import java.nio.charset.StandardCharsets;
import org.junit.Test;
import org.junit.runner.RunWith;

/**
 * Instrumented tests, which execute on an Android device or emulator.
 *
 * @see <a href="http://d.android.com/tools/testing">Testing documentation</a>
 */
@RunWith(AndroidJUnit4.class)
public class ExampleInstrumentedTest {

    @Test
    public void useAppContext() {
        Context appContext = InstrumentationRegistry.getInstrumentation().getTargetContext();
        assertEquals("com.cinematicaistudio.novelengine", appContext.getPackageName());
    }

    @Test
    public void sqlCipherDatabaseOpensReopensAndRemainsEncryptedAtRest() throws Exception {
        Context appContext = InstrumentationRegistry.getInstrumentation().getTargetContext();
        File databaseFile = appContext.getDatabasePath("cinematic_ai_studio_cipher.db");

        StudioSqlCipherOpenHelper.Companion.closeShared();
        try {
            // Construction opens the SQLCipher database and verifies sqlite_master
            // through the production helper using the Android Keystore-sealed key.
            StudioSqlCipherOpenHelper.Companion.getInstance(appContext);
            assertTrue("SQLCipher database file was not created.", databaseFile.isFile());
            assertTrue("SQLCipher database file is empty.", databaseFile.length() > 0);

            byte[] header = new byte[16];
            try (FileInputStream input = new FileInputStream(databaseFile)) {
                assertEquals("Could not read the complete database header.", header.length, input.read(header));
            }
            assertNotEquals(
                "Database appears to use plaintext SQLite instead of SQLCipher.",
                "SQLite format 3\u0000",
                new String(header, StandardCharsets.US_ASCII)
            );

            // Close and reopen using the persisted Keystore/DataStore key record.
            StudioSqlCipherOpenHelper.Companion.closeShared();
            StudioSqlCipherOpenHelper.Companion.getInstance(appContext);
            assertTrue("Reopened SQLCipher database is missing.", databaseFile.isFile());
            assertTrue("Reopened SQLCipher database is empty.", databaseFile.length() > 0);
        } finally {
            StudioSqlCipherOpenHelper.Companion.closeShared();
        }
    }
    @Test
    public void wrongKeyCannotOpenEncryptedDatabaseOrCreatePlaintextFallback() throws Exception {
        Context context = InstrumentationRegistry.getInstrumentation().getTargetContext();
        String name = "sqlcipher_wrong_key_policy_test.db";
        File databaseFile = context.getDatabasePath(name);
        context.deleteDatabase(name);
        byte[] correctKey = new byte[32];
        java.util.Arrays.fill(correctKey, (byte) 0x35);
        byte[] wrongKey = new byte[32];
        java.util.Arrays.fill(wrongKey, (byte) 0x62);

        SupportSQLiteOpenHelper correct = createTestHelper(context, name, correctKey, 1,
            new SupportSQLiteOpenHelper.Callback(1) {
                @Override public void onCreate(SupportSQLiteDatabase db) {
                    db.execSQL("CREATE TABLE records (id INTEGER PRIMARY KEY, value TEXT NOT NULL)");
                    db.execSQL("INSERT INTO records(value) VALUES ('preserved')");
                }
                @Override public void onUpgrade(SupportSQLiteDatabase db, int oldVersion, int newVersion) {}
            });
        correct.getWritableDatabase();
        correct.close();

        SupportSQLiteOpenHelper incorrect = createTestHelper(context, name, wrongKey, 1,
            new SupportSQLiteOpenHelper.Callback(1) {
                @Override public void onCreate(SupportSQLiteDatabase db) {
                    db.execSQL("CREATE TABLE should_never_exist (id INTEGER)");
                }
                @Override public void onUpgrade(SupportSQLiteDatabase db, int oldVersion, int newVersion) {}
            });
        try {
            SupportSQLiteDatabase db = incorrect.getWritableDatabase();
            db.query("SELECT count(*) FROM sqlite_master").close();
            fail("An encrypted SQLCipher database must reject an incorrect key.");
        } catch (RuntimeException expected) {
            // Expected: SQLCipher rejects the incorrect key; no plaintext retry is allowed.
        } finally {
            incorrect.close();
        }

        assertTrue("Encrypted database must remain present after a wrong-key attempt.", databaseFile.isFile());
        byte[] header = new byte[16];
        try (FileInputStream input = new FileInputStream(databaseFile)) {
            assertEquals(header.length, input.read(header));
        }
        assertNotEquals("Wrong-key recovery must never produce plaintext SQLite.",
            "SQLite format 3\u0000", new String(header, StandardCharsets.US_ASCII));
        context.deleteDatabase(name);
    }

    @Test
    public void failedSchemaUpgradeRollsBackAndPreservesExistingRows() throws Exception {
        Context context = InstrumentationRegistry.getInstrumentation().getTargetContext();
        String name = "sqlcipher_migration_rollback_test.db";
        context.deleteDatabase(name);
        byte[] key = new byte[32];
        java.util.Arrays.fill(key, (byte) 0x27);

        SupportSQLiteOpenHelper versionOne = createTestHelper(context, name, key, 1,
            new SupportSQLiteOpenHelper.Callback(1) {
                @Override public void onCreate(SupportSQLiteDatabase db) {
                    db.execSQL("CREATE TABLE records (id INTEGER PRIMARY KEY, value TEXT NOT NULL)");
                    db.execSQL("INSERT INTO records(value) VALUES ('before-upgrade')");
                }
                @Override public void onUpgrade(SupportSQLiteDatabase db, int oldVersion, int newVersion) {}
            });
        versionOne.getWritableDatabase();
        versionOne.close();

        SupportSQLiteOpenHelper failingUpgrade = createTestHelper(context, name, key, 2,
            new SupportSQLiteOpenHelper.Callback(2) {
                @Override public void onCreate(SupportSQLiteDatabase db) {}
                @Override public void onUpgrade(SupportSQLiteDatabase db, int oldVersion, int newVersion) {
                    db.execSQL("ALTER TABLE records ADD COLUMN partial_value TEXT");
                    throw new IllegalStateException("intentional migration rollback test");
                }
            });
        try {
            failingUpgrade.getWritableDatabase();
            fail("The deliberately failing migration must not complete.");
        } catch (RuntimeException expected) {
            // The helper must roll back both schema changes and the version bump.
        } finally {
            failingUpgrade.close();
        }

        SupportSQLiteOpenHelper reopened = createTestHelper(context, name, key, 1,
            new SupportSQLiteOpenHelper.Callback(1) {
                @Override public void onCreate(SupportSQLiteDatabase db) {}
                @Override public void onUpgrade(SupportSQLiteDatabase db, int oldVersion, int newVersion) {}
            });
        try {
            SupportSQLiteDatabase db = reopened.getReadableDatabase();
            try (android.database.Cursor row = db.query("SELECT value FROM records WHERE id = 1")) {
                assertTrue(row.moveToFirst());
                assertEquals("before-upgrade", row.getString(0));
            }
            boolean partialColumnExists = false;
            try (android.database.Cursor columns = db.query("PRAGMA table_info(records)")) {
                while (columns.moveToNext()) {
                    if ("partial_value".equals(columns.getString(1))) partialColumnExists = true;
                }
            }
            assertFalse("Failed migration must roll back its partial schema change.", partialColumnExists);
        } finally {
            reopened.close();
            context.deleteDatabase(name);
        }
    }

    @Test
    public void concurrentProductionInitializationReturnsOneSharedInstance() throws Exception {
        Context context = InstrumentationRegistry.getInstrumentation().getTargetContext();
        StudioSqlCipherOpenHelper.Companion.closeShared();
        ExecutorService pool = Executors.newFixedThreadPool(8);
        CountDownLatch start = new CountDownLatch(1);
        try {
            Future<StudioSqlCipherOpenHelper>[] futures = new Future[8];
            for (int i = 0; i < futures.length; i++) {
                futures[i] = pool.submit(() -> {
                    start.await();
                    return StudioSqlCipherOpenHelper.Companion.getInstance(context);
                });
            }
            start.countDown();
            StudioSqlCipherOpenHelper first = futures[0].get();
            for (Future<StudioSqlCipherOpenHelper> future : futures) {
                assertSame("Concurrent initialization must share one helper instance.", first, future.get());
            }
        } finally {
            pool.shutdownNow();
            StudioSqlCipherOpenHelper.Companion.closeShared();
        }
    }


    @Test
    public void saveProjectAtomic_checksVersionAndSerializesConcurrentWritesInsideSqlCipherTransaction() throws Exception {
        Context context = InstrumentationRegistry.getInstrumentation().getTargetContext();
        StudioSqlCipherOpenHelper.Companion.closeShared();
        StudioSqlCipherOpenHelper helper = StudioSqlCipherOpenHelper.Companion.getInstance(context);
        String owner = "instrumentation-owner-" + java.util.UUID.randomUUID();
        String projectId = "atomic-project-" + java.util.UUID.randomUUID();
        try {
            com.getcapacitor.JSObject created = helper.saveProjectAtomic(owner,
                projectPayload(owner, projectId, "Initial", "CH_INITIAL"), null);
            String versionOne = created.getJSONObject("project").getString("updated_at");
            com.getcapacitor.JSObject updated = helper.saveProjectAtomic(owner,
                projectPayload(owner, projectId, "Version two", "CH_V2"), versionOne);
            String versionTwo = updated.getJSONObject("project").getString("updated_at");
            assertNotEquals(versionOne, versionTwo);

            ExecutorService pool = Executors.newFixedThreadPool(2);
            CountDownLatch start = new CountDownLatch(1);
            try {
                Future<String> first = pool.submit(() -> {
                    start.await();
                    try {
                        helper.saveProjectAtomic(owner, projectPayload(owner, projectId, "Concurrent winner A", "CH_WIN_A"), versionTwo);
                        return "saved";
                    } catch (com.cinematicaistudio.novelengine.storage.ProjectVersionConflictException conflict) {
                        return "conflict";
                    }
                });
                Future<String> second = pool.submit(() -> {
                    start.await();
                    try {
                        helper.saveProjectAtomic(owner, projectPayload(owner, projectId, "Concurrent winner B", "CH_WIN_B"), versionTwo);
                        return "saved";
                    } catch (com.cinematicaistudio.novelengine.storage.ProjectVersionConflictException conflict) {
                        return "conflict";
                    }
                });
                start.countDown();
                String firstResult = first.get();
                String secondResult = second.get();
                assertTrue("Exactly one concurrent writer must succeed.",
                    ("saved".equals(firstResult) && "conflict".equals(secondResult)) ||
                    ("conflict".equals(firstResult) && "saved".equals(secondResult)));
            } finally {
                pool.shutdownNow();
            }

            com.getcapacitor.JSObject winner = helper.getProject(owner, projectId);
            String winnerTitle = winner.getJSONObject("project").getString("title");
            assertTrue(winnerTitle.equals("Concurrent winner A") || winnerTitle.equals("Concurrent winner B"));
            org.json.JSONArray chapters = winner.getJSONArray("chapters");
            assertEquals("A losing write must not leave partial child rows.", 1, chapters.length());
            String storedChapterId = chapters.getJSONObject(0).getString("chapter_id");
            assertTrue(storedChapterId.equals("CH_WIN_A") || storedChapterId.equals("CH_WIN_B"));

            try {
                helper.saveProjectAtomic(owner, projectPayload(owner, projectId, "Stale overwrite", "CH_STALE"), versionTwo);
                fail("Expected VERSION_CONFLICT for stale expectedUpdatedAt.");
            } catch (com.cinematicaistudio.novelengine.storage.ProjectVersionConflictException expected) {
                assertEquals(projectId, expected.getProjectId());
            }
            com.getcapacitor.JSObject afterConflict = helper.getProject(owner, projectId);
            assertEquals(winnerTitle, afterConflict.getJSONObject("project").getString("title"));
            assertEquals(storedChapterId, afterConflict.getJSONArray("chapters").getJSONObject(0).getString("chapter_id"));

            helper.saveProjectAtomic(owner + "-other", projectPayload(owner + "-other", projectId, "Other owner", "CH_OTHER"), null);
            assertEquals("Other owner", helper.getProject(owner + "-other", projectId).getJSONObject("project").getString("title"));
            assertEquals(winnerTitle, helper.getProject(owner, projectId).getJSONObject("project").getString("title"));
        } finally {
            StudioSqlCipherOpenHelper.Companion.closeShared();
        }
    }

    private static org.json.JSONObject projectPayload(String owner, String projectId, String title, String chapterId)
        throws org.json.JSONException {
        org.json.JSONObject meta = new org.json.JSONObject()
            .put("project_id", projectId)
            .put("title", title)
            .put("genre", new org.json.JSONArray())
            .put("created_at", "2026-12-10T00:00:00.000Z");
        org.json.JSONObject chapter = new org.json.JSONObject()
            .put("chapter_id", chapterId)
            .put("chapter_number", 1)
            .put("title", chapterId)
            .put("approval_status", "not_required")
            .put("parts", new org.json.JSONArray());
        return new org.json.JSONObject()
            .put("owner_uid", owner)
            .put("project", meta)
            .put("chapters", new org.json.JSONArray().put(chapter))
            .put("scenes", new org.json.JSONArray())
            .put("shots", new org.json.JSONArray());
    }

    private static SupportSQLiteOpenHelper createTestHelper(
        Context context, String name, byte[] key, int version, SupportSQLiteOpenHelper.Callback callback
    ) {
        System.loadLibrary("sqlcipher");
        return new SupportOpenHelperFactory(key).create(
            SupportSQLiteOpenHelper.Configuration.builder(context)
                .name(name)
                .callback(callback)
                .build()
        );
    }

}
