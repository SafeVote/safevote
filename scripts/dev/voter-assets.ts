import { readFileSync } from "node:fs";
import { join } from "node:path";
import { coreNotices } from "../web-notices.ts";

export function voterAssets(
  root = "build/format2-voter",
): ReadonlyMap<string, { type: string; bytes: Uint8Array }> {
  const files = new Map<string, { type: string; bytes: Uint8Array }>();
  function add(name: string, type: string) {
    files.set(name === "index.html" ? "/" : "/" + name, {
      type: type + "; charset=utf-8",
      bytes: readFileSync(join(root, name)),
    });
  }
  add("index.html", "text/html");
  add("style.css", "text/css");
  add("app.js", "text/javascript");
  for (const name of [...coreNotices, "shadcn-solid-LICENSE.md"]) add(name, "text/plain");
  return files;
}
