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
