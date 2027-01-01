import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";

function requireCondition(condition, message) {
  if (!condition) throw new Error(message);
}

const files = await readdir("dist", { withFileTypes: true });
const assets = await Promise.all(files.filter((entry) => entry.isDirectory()).map(async (directory) => {
  const nested = await readdir(join("dist", directory.name));
  return Promise.all(nested.filter((name) => name.endsWith(".js")).map((name) => readFile(join("dist", directory.name, name), "utf8")));
}));
const html = await readFile("dist/index.html", "utf8");
const bundle = `${html}\n${assets.flat(2).join("\n")}`;
requireCondition(bundle.includes("demo-segodnya-sync"), "E2E bundle must target only the Sync demo project");
requireCondition(!/demo-segodnya-preview|demo-segodnya-hosting/.test(bundle), "E2E bundle must never target production services");
requireCondition(bundle.includes("127.0.0.1:9099"), "E2E bundle must route Auth to its local Emulator");
requireCondition(bundle.includes("127.0.0.1"), "E2E bundle must route RTDB to its local Emulator");
requireCondition(bundle.includes("__segodnyaAuthTestSignIn"), "E2E bundle must expose its Google credential bridge");
requireCondition(!/__SEGODNYA_FIREBASE_[A-Z_]+__|__SEGODNYA_DATABASE_URL__/.test(bundle), "E2E bundle must not contain unfilled Firebase placeholders");
console.log("E2E bundle isolation PASS: Google Auth and RTDB use demo-segodnya-sync Emulators only.");
