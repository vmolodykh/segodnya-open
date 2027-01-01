import { rolldown } from "rolldown";
const bundle = await rolldown({ input: "src/features/organizer/backgroundHabitSync.ts", platform: "neutral" });
await bundle.write({ format: "iife", name: "SegodnyaHabitSync", file: process.argv[2], minify: true });
await bundle.close();
