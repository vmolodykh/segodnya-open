import { beforeEach, describe, expect, it, vi } from "vitest";
import type { User } from "firebase/auth";

const mocks = vi.hoisted(() => ({
  firebaseAuth: { currentUser: null as unknown },
  native: false,
  signInAnonymously: vi.fn(),
  signInWithPopup: vi.fn(),
  signInWithCredential: vi.fn(),
  linkWithPopup: vi.fn(),
  linkWithCredential: vi.fn(),
  signOut: vi.fn(),
  credential: vi.fn(),
  nativeGoogleSignIn: vi.fn(),
  nativeSignOut: vi.fn(),
}));

vi.mock("../platform/firebaseCore", () => ({ firebaseAuth: mocks.firebaseAuth }));
vi.mock("@capacitor/core", () => ({ Capacitor: { isNativePlatform: () => mocks.native } }));
vi.mock("@capacitor-firebase/authentication", () => ({ FirebaseAuthentication: { signInWithGoogle: mocks.nativeGoogleSignIn, signOut: mocks.nativeSignOut } }));
vi.mock("firebase/auth", () => ({
  onAuthStateChanged: vi.fn((auth: typeof mocks.firebaseAuth, listener: (user: unknown) => void) => {
    listener(auth.currentUser);
    return () => undefined;
  }),
  signInAnonymously: mocks.signInAnonymously,
  signInWithPopup: mocks.signInWithPopup,
  signInWithCredential: mocks.signInWithCredential,
  linkWithPopup: mocks.linkWithPopup,
  linkWithCredential: mocks.linkWithCredential,
  signOut: mocks.signOut,
  GoogleAuthProvider: class { static credential = mocks.credential; },
}));

import { authService } from "./authService";

const guest = { uid: "guest-uid", isAnonymous: true } as User;
const account = { uid: "account-uid", isAnonymous: false, email: "user@example.com" } as User;
const providerCredential = { provider: "google.com" };

describe("Google account service", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.native = false;
    mocks.firebaseAuth.currentUser = null;
    mocks.signInAnonymously.mockResolvedValue({ user: guest });
    mocks.signInWithPopup.mockResolvedValue({ user: account });
    mocks.signInWithCredential.mockResolvedValue({ user: account });
    mocks.linkWithPopup.mockResolvedValue({ user: guest });
    mocks.linkWithCredential.mockResolvedValue({ user: guest });
    mocks.credential.mockReturnValue(providerCredential);
    mocks.nativeGoogleSignIn.mockResolvedValue({ credential: { idToken: "google-id-token" } });
    mocks.signOut.mockResolvedValue(undefined);
    mocks.nativeSignOut.mockResolvedValue(undefined);
  });

  it("keeps local-first guest authentication available", async () => {
    await expect(authService.continueAsGuest()).resolves.toBe(guest);
    expect(mocks.signInAnonymously).toHaveBeenCalledWith(mocks.firebaseAuth);
  });

  it("signs into the web app with Google", async () => {
    await expect(authService.signInWithGoogle()).resolves.toBe(account);
    expect(mocks.signInWithPopup).toHaveBeenCalledOnce();
    expect(mocks.signInWithCredential).not.toHaveBeenCalled();
  });

  it("links a web guest to Google without changing its UID", async () => {
    mocks.firebaseAuth.currentUser = guest;
    await expect(authService.signInWithGoogle()).resolves.toBe(guest);
    expect(mocks.linkWithPopup).toHaveBeenCalledWith(guest, expect.any(Object));
  });

  it("exchanges the native Google token with Firebase JavaScript Auth for Firestore sync", async () => {
    mocks.native = true;
    await expect(authService.signInWithGoogle()).resolves.toBe(account);
    expect(mocks.nativeGoogleSignIn).toHaveBeenCalledWith({ skipNativeAuth: true });
    expect(mocks.credential).toHaveBeenCalledWith("google-id-token");
    expect(mocks.signInWithCredential).toHaveBeenCalledWith(mocks.firebaseAuth, providerCredential);
  });

  it("links a native guest to the selected Google account", async () => {
    mocks.native = true;
    mocks.firebaseAuth.currentUser = guest;
    await expect(authService.signInWithGoogle()).resolves.toBe(guest);
    expect(mocks.linkWithCredential).toHaveBeenCalledWith(guest, providerCredential);
  });

  it("rejects a native Google response that has no ID token", async () => {
    mocks.native = true;
    mocks.nativeGoogleSignIn.mockResolvedValueOnce({ credential: null });
    await expect(authService.signInWithGoogle()).rejects.toThrow("не вернул токен");
  });

  it("signs out of the shared Firebase account", async () => {
    await expect(authService.signOut()).resolves.toBeUndefined();
    expect(mocks.signOut).toHaveBeenCalledWith(mocks.firebaseAuth);
    expect(mocks.nativeSignOut).not.toHaveBeenCalled();
  });

  it("also clears the native Google provider session on Android", async () => {
    mocks.native = true;
    await expect(authService.signOut()).resolves.toBeUndefined();
    expect(mocks.nativeSignOut).toHaveBeenCalledOnce();
    expect(mocks.signOut).toHaveBeenCalledWith(mocks.firebaseAuth);
  });
});
