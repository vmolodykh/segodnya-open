import type { User } from "firebase/auth";

async function modules() {
  const [{ firebaseAuth }, auth] = await Promise.all([
    import("../platform/firebaseCore"),
    import("firebase/auth"),
  ]);
  if (!firebaseAuth) throw new Error("Облачный вход пока не настроен");
  return { firebaseAuth, auth };
}

export const authService = {
  subscribe(listener: (user: User | null) => void): () => void {
    let cancelled = false;
    let unsubscribe: () => void = () => undefined;
    void modules().then(({ firebaseAuth, auth }) => {
      if (cancelled) return;
      unsubscribe = auth.onAuthStateChanged(firebaseAuth, listener);
    }).catch(() => { if (!cancelled) listener(null); });
    return () => { cancelled = true; unsubscribe(); };
  },
  async continueAsGuest(): Promise<User> {
    const { firebaseAuth, auth } = await modules();
    return (await auth.signInAnonymously(firebaseAuth)).user;
  },
  async signInWithGoogle(): Promise<User> {
    const { firebaseAuth, auth } = await modules();
    const { Capacitor } = await import("@capacitor/core");
    if (Capacitor.isNativePlatform()) {
      const { FirebaseAuthentication } = await import("@capacitor-firebase/authentication");
      const result = await FirebaseAuthentication.signInWithGoogle({ skipNativeAuth: true });
      const idToken = result.credential?.idToken;
      if (!idToken) throw new Error("Google не вернул токен входа. Проверь настройку Google Sign-In в Firebase.");
      const credential = auth.GoogleAuthProvider.credential(idToken);
      const currentUser = firebaseAuth.currentUser;
      if (currentUser?.isAnonymous) return (await auth.linkWithCredential(currentUser, credential)).user;
      return (await auth.signInWithCredential(firebaseAuth, credential)).user;
    }
    const provider = new auth.GoogleAuthProvider();
    const currentUser = firebaseAuth.currentUser;
    if (currentUser?.isAnonymous) return (await auth.linkWithPopup(currentUser, provider)).user;
    return (await auth.signInWithPopup(firebaseAuth, provider)).user;
  },
  async signOut(): Promise<void> {
    const { firebaseAuth, auth } = await modules();
    const { Capacitor } = await import("@capacitor/core");
    if (Capacitor.isNativePlatform()) {
      try {
        const { FirebaseAuthentication } = await import("@capacitor-firebase/authentication");
        await FirebaseAuthentication.signOut();
      } catch {
        // The shared Firebase JS session is still the source of truth for app access.
      }
    }
    await auth.signOut(firebaseAuth);
  },
};
