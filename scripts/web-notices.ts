// Only named files from the pinned reactor build can enter the web tree.
// The mirror checker uses the same names, never routes from a manifest.
import { hash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";

export const haclNotices = ["HACL-LICENSE", "KaRaMeL-NOTICE"] as const;
export const coreNotices: readonly string[] = [
  "SafeVote-LICENSE",
  "lean4-hash-LICENSE",
  "Lean-LICENSE",
  "Lean-LICENSES",
  "VIR-LICENSE",
  "VIR-NOTICE",
  ...haclNotices,
];

// dist/LICENSE.txt in the pinned HACL* archive and the KaRaMeL header
// attribution from wasm/build.py. Never package a stale notice by name alone.
const pinned = new Map<string, string>([
  ["HACL-LICENSE", "998ce04fb8ad9dedb0bc1b44938f8c3dcf1089780fa105ce1c8c30fb5554d78c"],
  ["KaRaMeL-NOTICE", "a4b372730514a7e3fddbd8cae8a3cc60320897c8f050b9d74af803ef2b182d05"],
]);

export function readCoreNotices(folder = "build/wasm"): ReadonlyMap<string, Buffer> {
  const notices = new Map<string, Buffer>();
  for (const name of coreNotices) {
    const bytes = readFileSync(join(folder, name));
    const digest = pinned.get(name);
    if (!bytes.length || (digest && hash("sha256", bytes) !== digest))
      throw Error("Unexpected reactor notice: " + name);
    notices.set(name, bytes);
  }
  return notices;
}
