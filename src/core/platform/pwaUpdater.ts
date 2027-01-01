import { registerSW } from "virtual:pwa-register";
import { createPwaUpdater } from "./pwaUpdaterCore";

export const pwaUpdater = createPwaUpdater(registerSW);
