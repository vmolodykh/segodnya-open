import { readFile, writeFile, readdir } from "node:fs/promises";
const root = new URL("../dist/", import.meta.url);
const assets = await readdir(new URL("assets/", root));
const urls = ["./", "./index.html", "./download.html", "./manifest.webmanifest", "./icon-192.png", "./icon-512.png", "./icons.svg", "./favicon.svg", ...assets.filter(name => /\.(?:js|css)$/.test(name)).map(name => `./assets/${name}`)];
const sw = await readFile(new URL("sw.js", root), "utf8");
if (!sw.includes("const ASSETS = ")) throw new Error("Service worker precache anchor missing");
await writeFile(new URL("sw.js", root), sw.replace(/^const ASSETS = .*;$/m, `const ASSETS = ${JSON.stringify(urls)};`));
console.log(`Service worker precaches ${urls.length} shell resources, excluding releases and user data.`);
