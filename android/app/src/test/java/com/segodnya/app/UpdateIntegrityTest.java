package com.segodnya.app;
import org.junit.Test;
import static org.junit.Assert.*;
import java.io.File;
import java.nio.file.Files;
import java.nio.charset.StandardCharsets;

public class UpdateIntegrityTest {
    @Test public void allowsOnlyStableHttpsApkOrZip() {
        assertTrue(UpdateIntegrity.allowedAddress("https://app.segodnya.example/downloads/segodnya-android-1.0.1.apk"));
        assertTrue(UpdateIntegrity.allowedAddress("https://downloads.segodnya.example/downloads/segodnya-android-1.0.1.apk"));
        assertFalse(UpdateIntegrity.allowedAddress("https://downloads.segodnya.example.evil.test/downloads/segodnya-android-1.0.1.apk"));
        for (String invalid : new String[]{"http://app.segodnya.example/downloads/segodnya-android-1.0.1.apk", "https://example.com/downloads/segodnya-android-1.0.1.apk", "https://app.segodnya.example/downloads/segodnya-android-1.0.1.apk?redirect=evil", "https://user@app.segodnya.example/downloads/segodnya-android-1.0.1.apk"}) assertFalse(UpdateIntegrity.allowedAddress(invalid));
    }
    @Test public void detectsCorruptionAndRejectsMissingDigest() throws Exception {
        File file = File.createTempFile("segodnya-integrity", ".apk");
        try {
            Files.write(file.toPath(), "original".getBytes(StandardCharsets.UTF_8)); String digest = UpdateIntegrity.sha256(file);
            UpdateIntegrity.verify(file, digest);
            Files.write(file.toPath(), "corrupt".getBytes(StandardCharsets.UTF_8));
            try { UpdateIntegrity.verify(file, digest); fail("Corrupt APK accepted"); } catch (Exception expected) { assertTrue(expected.getMessage().contains("отменена")); }
            try { UpdateIntegrity.verify(file, null); fail("Missing digest accepted"); } catch (Exception expected) { assertTrue(expected.getMessage().contains("отменена")); }
        } finally { file.delete(); }
    }
}
