// Only the four current interfaces belong in a default build. Clean all three
// output trees so a previous desk or container build cannot add public files.
import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { checkBrowserSupport } from "./browser-support.ts";

process.chdir(join(import.meta.dirname, ".."));
const roots = ["build/web", "build/organizer-review", "build/format2-voter"];
for (const root of roots) rmSync(root, { recursive: true, force: true });
for (const entry of [
  "scripts/build-dev.ts",
  "ui/receipt/build.ts",
  "scripts/build-organizer-review.ts",
  "scripts/build-voter.ts",
])
  execFileSync(process.execPath, [entry], { stdio: "inherit" });

const pages = new Set([
  "build/web/scripts/dev/index.html",
  "build/web/scripts/dev/app.js",
  "build/web/remote/offline.html",
  "build/organizer-review/index.html",
  "build/organizer-review/organizer.js",
  "build/format2-voter/index.html",
  "build/format2-voter/app.js",
]);
for (const root of roots) {
  for (const name of readdirSync(root, { recursive: true, encoding: "utf8" })) {
    if (!/\.(html|js|mjs|wasm)$/.test(name)) continue;
    const file = join(root, name);
    if (!pages.delete(file)) throw Error("Unexpected browser entry: " + file);
    if (name.endsWith(".js") || name.endsWith("offline.html"))
      checkBrowserSupport(file, readFileSync(file, "utf8"));
  }
}
if (pages.size) throw Error("Missing browser entries: " + [...pages].join(", "));
console.log("Built the Format 2 rehearsal, offline checker, organizer and voter.");
