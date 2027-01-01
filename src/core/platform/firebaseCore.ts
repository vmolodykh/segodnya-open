import { getApp, getApps, initializeApp } from "firebase/app";
import { connectAuthEmulator, getAuth, GoogleAuthProvider, indexedDBLocalPersistence, initializeAuth, signInWithCredential, type Auth } from "firebase/auth";
import { Capacitor } from "@capacitor/core";
import firebaseConfig, { firebaseConfigured } from "./firebaseConfig";

export { firebaseConfigured };
export const firebaseApp = firebaseConfigured
  ? (getApps().length ? getApp() : initializeApp(firebaseConfig))
  : null;
const authEmulatorUrl = import.meta.env.VITE_FIREBASE_AUTH_EMULATOR_URL;
function createAuth(): Auth | null {
  if (!firebaseApp) return null;
  let auth: Auth;
  if (Capacitor.isNativePlatform()) {
    try {
      auth = initializeAuth(firebaseApp, { persistence: indexedDBLocalPersistence });
    } catch {
      auth = getAuth(firebaseApp);
    }
  } else {
    auth = getAuth(firebaseApp);
  }
  if (authEmulatorUrl) connectAuthEmulator(auth, authEmulatorUrl, { disableWarnings: true });
  return auth;
}
export const firebaseAuth = createAuth();

if (import.meta.env.MODE === "auth-test" && typeof window !== "undefined" && firebaseAuth) {
  // Test-only bridge supplies a deterministic Google credential to the local Auth Emulator.
  (window as Window & { __segodnyaE2eGoogleSignIn?: (email: string) => Promise<void> }).__segodnyaE2eGoogleSignIn = async (email) => {
    const idToken = JSON.stringify({ sub: "segodnya-auth-emulator-google-user", email, email_verified: true });
    await signInWithCredential(firebaseAuth, GoogleAuthProvider.credential(idToken));
  };
}
