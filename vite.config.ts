import { defineConfig, loadEnv } from "vite";
import { releaseDefines } from "./scripts/release-constants.mjs";

const KEYS = ["VITE_FIREBASE_API_KEY", "VITE_FIREBASE_AUTH_DOMAIN", "VITE_FIREBASE_PROJECT_ID", "VITE_FIREBASE_APP_ID", "VITE_FIREBASE_DATABASE_URL"] as const;
const AUTH_TEST_ENV = {
  VITE_FIREBASE_API_KEY: "demo-api-key",
  VITE_FIREBASE_AUTH_DOMAIN: "demo-segodnya-auth.firebaseapp.com",
  VITE_FIREBASE_PROJECT_ID: "demo-segodnya-auth",
  VITE_FIREBASE_APP_ID: "1:123456789:web:segodnya-auth-emulator",
  VITE_FIREBASE_DATABASE_URL: "https://demo-segodnya-auth-default-rtdb.firebaseio.com",
  VITE_FIREBASE_AUTH_EMULATOR_URL: "http://127.0.0.1:9099",
  VITE_FIREBASE_DATABASE_EMULATOR_HOST: "127.0.0.1",
  VITE_FIREBASE_DATABASE_EMULATOR_PORT: "9000",
} as const;

export default defineConfig(({ mode }) => {
  const processEnv = Object.fromEntries(Object.entries(process.env).filter(([key]) => key.startsWith("VITE_")));
  const projectId = mode === "auth-test" ? "demo-segodnya-auth" : mode === "e2e" ? "demo-segodnya-sync" : "demo-segodnya-preview";
  const isolated = {
    ...AUTH_TEST_ENV,
    VITE_FIREBASE_PROJECT_ID: projectId,
    VITE_FIREBASE_AUTH_DOMAIN: `${projectId}.firebaseapp.com`,
    VITE_FIREBASE_DATABASE_URL: `https://${projectId}-default-rtdb.firebaseio.com`,
  };
  const env = { ...loadEnv(mode, process.cwd(), "VITE_"), ...processEnv, ...isolated };
  const missing = KEYS.filter((key) => !env[key]);
  if (missing.length) throw new Error(`Missing Firebase runtime settings: ${missing.join(", ")}`);
  const required = Object.fromEntries(KEYS.map((key) => [key, env[key]!])) as Record<(typeof KEYS)[number], string>;
  if (mode === "e2e" || mode === "auth-test") {
    const projectId = mode === "auth-test" ? "demo-segodnya-auth" : "demo-segodnya-sync";
    if (required.VITE_FIREBASE_PROJECT_ID !== projectId || required.VITE_FIREBASE_AUTH_DOMAIN !== `${projectId}.firebaseapp.com`) {
      throw new Error(`${mode} build must use only the ${projectId} project.`);
    }
    if (new URL(required.VITE_FIREBASE_DATABASE_URL).hostname !== `${projectId}-default-rtdb.firebaseio.com`) {
      throw new Error(`${mode} build must use the isolated RTDB Emulator project namespace.`);
    }
  } else {
    if (required.VITE_FIREBASE_PROJECT_ID !== "demo-segodnya-preview" || required.VITE_FIREBASE_AUTH_DOMAIN !== "demo-segodnya-preview.firebaseapp.com") {
      throw new Error("Build must use Segodnya Cloud Authentication.");
    }
    if (new URL(required.VITE_FIREBASE_DATABASE_URL).hostname !== "demo-segodnya-preview-default-rtdb.firebaseio.com") {
      throw new Error("Build must use the isolated Segodnya Realtime Database.");
    }
  }
  const emulatorDefine = Object.fromEntries(Object.entries(isolated).map(([key, value]) => [`import.meta.env.${key}`, JSON.stringify(value)]));
  return {
    define: { ...releaseDefines, ...emulatorDefine },
    build: { rolldownOptions: { input: ["index.html", "download.html"] } },
  };
});
