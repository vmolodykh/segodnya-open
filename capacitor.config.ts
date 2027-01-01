import type { CapacitorConfig } from "@capacitor/cli";

const config: CapacitorConfig = {
  appId: "com.segodnya.app.preview",
  appName: "Сегодня",
  webDir: "dist",
  android: { allowMixedContent: false },
  plugins: {
    SystemBars: {
      initialViewportFitValueHint: "cover",
      insetsHandling: "css",
    },
    FirebaseAuthentication: {
      providers: ["google.com"],
    },
  },
};

export default config;
