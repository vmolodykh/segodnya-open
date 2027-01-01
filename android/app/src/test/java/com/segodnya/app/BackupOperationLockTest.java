package com.segodnya.app;

import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import org.junit.Test;

public class BackupOperationLockTest {
    @Test public void foregroundLeaseExcludesWorkerUntilReleased() throws Exception {
        var worker = Executors.newSingleThreadExecutor();
        assertTrue(BackupOperationLock.tryAcquire());
        try {
            assertFalse(worker.submit(BackupOperationLock::tryAcquire).get(2, TimeUnit.SECONDS));
        } finally {
            BackupOperationLock.release();
            worker.shutdownNow();
        }
        assertTrue(BackupOperationLock.tryAcquire());
        BackupOperationLock.release();
    }
}
