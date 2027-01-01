import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { deleteApp, initializeApp } from "firebase/app";
import { connectAuthEmulator, getAuth, signOut, type Auth } from "firebase/auth";

const emulator = vi.hoisted(() => ({ auth: null as unknown, idToken: "" }));
vi.mock("../platform/firebaseCore", () => ({ get firebaseAuth() { return emulator.auth; } }));
vi.mock("@capacitor/core", () => ({ Capacitor: { isNativePlatform: () => true } }));
vi.mock("@capacitor-firebase/authentication", () => ({
  FirebaseAuthentication: {
    signInWithGoogle: async () => ({ credential: { idToken: emulator.idToken } }),
  },
}));

import { authService } from "./authService";

const googleToken = JSON.stringify({
  sub: "segodnya-auth-emulator-google-user",
  email: "auth-emulator@example.com",
  email_verified: true,
});

let app: ReturnType<typeof initializeApp>;
let auth: Auth;

describe("Google account flow against Firebase Auth Emulator", () => {
  beforeAll(() => {
    app = initializeApp({
      apiKey: "demo-api-key",
      authDomain: "demo-segodnya-auth.firebaseapp.com",
      projectId: "demo-segodnya-auth",
      appId: "1:123456789:web:segodnya-auth-emulator",
    }, "segodnya-auth-emulator-test");
    auth = getAuth(app);
    connectAuthEmulator(auth, "http://127.0.0.1:9099", { disableWarnings: true });
    emulator.auth = auth;
  });

  beforeEach(async () => {
    emulator.idToken = googleToken;
    if (auth.currentUser) await signOut(auth);
  });

  afterAll(async () => {
    await deleteApp(app);
  });

  it("links a local anonymous Firebase identity to Google without changing its UID", async () => {
    const guest = await authService.continueAsGuest();
    expect(guest.isAnonymous).toBe(true);

    const linked = await authService.signInWithGoogle();

    expect(linked.uid).toBe(guest.uid);
    expect(linked.isAnonymous).toBe(false);
    expect(linked.providerData.map((provider) => provider.providerId)).toContain("google.com");
  });

  it("returns to the same Google UID when the provider signs in on a second client", async () => {
    const firstClientUser = await authService.signInWithGoogle();
    const firstUid = firstClientUser.uid;
    await authService.signOut();

    const secondClientUser = await authService.signInWithGoogle();

    expect(secondClientUser.uid).toBe(firstUid);
    expect(secondClientUser.isAnonymous).toBe(false);
  });
});
