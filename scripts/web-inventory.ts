import { coreNotices } from "./web-notices.ts";

export type Routes = [path: string, file: string][];
const direct = (folder: string, names: readonly string[]): Routes =>
  names.map((name) => ["/" + name, folder + "/" + name]);

// These are the fixed public paths of the three Format 2 services. No
// request is derived from a manifest key, API path, session or election.
const voter: Routes = [
  ["/", "format2-voter/index.html"],
  ...direct("format2-voter", ["app.js", "style.css", ...coreNotices, "shadcn-solid-LICENSE.md"]),
];
const organizer: Routes = [
  ["/", "organizer-review/index.html"],
  ["/register", "organizer-review/index.html"],
  ...direct("organizer-review", ["organizer.js", "organizer.css", "sans.woff2", "serif.woff2"]),
];
const rehearsal: Routes = [
  ["/", "web/scripts/dev/index.html"],
  ...direct("web", [
    "scripts/dev/style.css",
    "scripts/dev/app.js",
    "ui/web/fonts/source-sans-3.woff2",
    "ui/web/fonts/stix-two-text.woff2",
  ]),
];

// A mirror publishes the three trees relative to build/, with no aliases.
const fontNotices = ["source-sans-3-LICENSE.txt", "stix-two-text-LICENSE.txt"];
const files = new Set([
  ...[...voter, ...organizer, ...rehearsal].map(([, file]) => file),
  "web/remote/offline.html",
  "web/ui/web/shadcn-solid-LICENSE.md",
  "organizer-review/shadcn-solid-LICENSE.md",
  ...fontNotices.map((name) => "web/ui/web/fonts/" + name),
  ...fontNotices.map((name) => "organizer-review/" + name),
  ...coreNotices.map((name) => "web/licenses/" + name),
]);
const mirror: Routes = [...files].map((file) => ["/" + file, file]);
export const serviceRoutes: ReadonlyMap<string, Routes> = new Map([
  ["voter", voter],
  ["organizer", organizer],
  ["rehearsal", rehearsal],
  ["mirror", mirror],
]);
export const webFiles: ReadonlySet<string> = new Set([...files].map((file) => "build/" + file));

/** Two builds can agree because both omitted a file. Check the release inventory independently. */
export function webInventoryError(web: Record<string, string>): string | undefined {
  for (const file of webFiles) {
    if (!Object.hasOwn(web, file)) return "Missing web file: " + file;
    if (!/^[0-9a-f]{64}$/.test(web[file] ?? "")) return "Invalid web SHA-256: " + file;
  }
  for (const file of Object.keys(web))
    if (!webFiles.has(file)) return "Unexpected web file: " + file;
  return undefined;
}
