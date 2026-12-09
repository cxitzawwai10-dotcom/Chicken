package com.cinematicaistudio.novelengine;

import static org.junit.Assert.*;

import android.content.Context;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;
import com.cinematicaistudio.novelengine.storage.StudioSqlCipherOpenHelper;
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
}
