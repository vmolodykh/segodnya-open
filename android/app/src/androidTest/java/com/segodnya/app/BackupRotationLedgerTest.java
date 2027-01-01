package com.segodnya.app;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertThrows;
import static org.junit.Assert.assertTrue;

import android.content.Context;
import androidx.test.platform.app.InstrumentationRegistry;
import java.util.UUID;
import org.junit.Test;

public class BackupRotationLedgerTest {
    @Test public void retryReusesASlotAndNinthOperationIsDenied() {
        Context context = InstrumentationRegistry.getInstrumentation().getTargetContext();
        String uid = "limit-" + UUID.randomUUID();
        for (int index = 0; index < 8; index++) {
            String content = String.format(java.util.Locale.ROOT, "%064x", index);
            String operation = "fixture-" + index;
            assertTrue(BackupAttemptLedger.reserve(context, uid, operation, content));
            assertTrue(BackupAttemptLedger.reserve(context, uid, operation, content));
        }
        assertFalse(BackupAttemptLedger.reserve(context, uid, "fixture-8", String.format(java.util.Locale.ROOT, "%064x", 8)));
    }

    @Test public void unresolvedRemovalKeepsBackupReservedUntilExactFileIsConfirmed() {
        Context context = InstrumentationRegistry.getInstrumentation().getTargetContext();
        String uid = "rotation-" + UUID.randomUUID();
        String content = new String(new char[64]).replace('\0', 'a');
        String original = UUID.randomUUID().toString();
        String newer = UUID.randomUUID().toString();
        assertTrue(BackupAttemptLedger.reserve(context, uid, original, content));
        BackupAttemptLedger.verified(context, uid, original, content);
        BackupAttemptLedger.beginRotation(context, original);

        Context reopened = InstrumentationRegistry.getInstrumentation().getTargetContext();
        assertEquals(original, BackupAttemptLedger.rotatingFile(reopened, uid, content));
        BackupAttemptLedger.confirmRotation(reopened, newer);
        assertThrows(IllegalStateException.class, () -> BackupAttemptLedger.reserve(reopened, uid, newer, content));

        BackupAttemptLedger.confirmRotation(reopened, original);
        assertEquals("", BackupAttemptLedger.rotatingFile(reopened, uid, content));
        assertTrue(BackupAttemptLedger.reserve(reopened, uid, newer, content));
    }
}
