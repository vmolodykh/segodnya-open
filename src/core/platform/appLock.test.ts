import { beforeEach, describe, expect, it } from "vitest";
import { appLock } from "./appLock";

describe("device-local app lock", () => {
  beforeEach(() => { appLock.disable(); });

  it("stores a password verifier instead of the password and verifies it", async () => {
    await appLock.saveSecret("password", "private-test-pass");
    expect(localStorage.getItem("segodnya.app-lock.v1")).not.toContain("private-test-pass");
    expect(await appLock.verifySecret("wrong-password")).toBe(false);
    expect(await appLock.verifySecret("private-test-pass")).toBe(true);
  });

  it("stores graphical patterns as a derived verifier and can remove the lock", async () => {
    await appLock.saveSecret("pattern", "13579");
    expect(appLock.getConfig()?.method).toBe("pattern");
    expect(await appLock.verifySecret("13579")).toBe(true);
    appLock.disable();
    expect(appLock.getConfig()).toBeNull();
  });
});
