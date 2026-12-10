// Compare public response bodies without opening a browser or executing the site.
// The target origin comes from the operator. Only fixed routes can be requested.
import { createHash } from "node:crypto";
import { readFileSync, statSync } from "node:fs";
import { get as http, type IncomingMessage } from "node:http";
import { get as https } from "node:https";
import { parse, serialize } from "./manifest.ts";
import { coreNotices } from "./web-notices.ts";

type Routes = [path: string, file: string][];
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
const allowed = new Set([...files].map((file) => "build/" + file));

function plan(path: string, service: string): Routes {
  const info = statSync(path);
  if (!info.isFile() || info.size > 2 * 1024 * 1024) throw Error();
  const text = readFileSync(path, "utf8");
  const manifest = parse(text);
  const web = manifest.files.web;
  // Canonical bytes also reject duplicate JSON keys. Never use manifest names as URLs.
  if (!web || Object.keys(web).length !== allowed.size || serialize(manifest) !== text)
    throw Error();
  for (const [file, digest] of Object.entries(web))
    if (!allowed.has(file) || !/^[0-9a-f]{64}$/.test(digest)) throw Error();
  const routes = new Map<string, Routes>([
    ["voter", voter],
    ["organizer", organizer],
    ["rehearsal", rehearsal],
    ["mirror", mirror],
  ]).get(service);
  if (!routes) throw Error();
  return routes.map(([route, file]) => {
    const expected = web["build/" + file];
    if (!expected) throw Error();
    return [route, expected];
  });
}

function originOf(input: string): string {
  const url = new URL(input);
  if (input !== url.origin && input !== url.origin + "/") throw Error();
  if (
    url.protocol !== "https:" &&
    !(url.protocol === "http:" && ["127.0.0.1", "[::1]", "localhost"].includes(url.hostname))
  )
    throw Error();
  return url.origin;
}

async function digestOf(url: string): Promise<string> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10_000);
  try {
    const target = new URL(url);
    const host = target.host;
    // The local organizer requires Host: localhost. Pin its actual connection
    // to loopback too. No cookies, credentials, redirects or shared agents.
    if (target.protocol === "http:" && target.hostname === "localhost")
      target.hostname = "127.0.0.1";
    const get = target.protocol === "https:" ? https : http;
    const response = await new Promise<IncomingMessage>((resolve, reject) => {
      get(
        target,
        {
          headers: { host, "Accept-Encoding": "identity", "Cache-Control": "no-cache" },
          agent: false,
          rejectUnauthorized: true,
          signal: controller.signal,
        },
        resolve,
      ).on("error", reject);
    });
    if (response.statusCode !== 200) return "HTTP " + String(response.statusCode);
    const encoding = response.headers["content-encoding"];
    if (encoding && encoding !== "identity") return "unexpected content encoding";
    const hash = createHash("sha256");
    let size = 0;
    for await (const data of response) {
      const chunk: unknown = data;
      if (!Buffer.isBuffer(chunk)) return "invalid response";
      size += chunk.length;
      if (size > 16 * 1024 * 1024) return "response exceeds 16 MiB";
      hash.update(chunk);
    }
    return hash.digest("hex");
  } catch {
    return controller.signal.aborted ? "timeout" : "request failed";
  } finally {
    clearTimeout(timer);
    controller.abort();
  }
}

async function main(): Promise<number> {
  const [file, service, target, ...extra] = process.argv.slice(2);
  if (!file || !service || !target || extra.length) throw Error();
  const origin = originOf(target);
  const requests = plan(file, service);
  let failures = 0;
  for (const [path, expected] of requests) {
    const actual = await digestOf(origin + path);
    if (actual !== expected) {
      failures++;
      console.error(`${path} expected ${expected}, received ${actual}`);
    }
  }
  if (failures) return 1;
  console.log(`Matched ${requests.length} public ${service} routes at ${origin}.`);
  return 0;
}

try {
  process.exitCode = await main();
} catch {
  // Do not echo an invalid URL, a credential, or untrusted manifest text.
  console.error(
    "Expected a complete, canonical SafeVote web manifest and a bare HTTPS origin (HTTP on loopback).",
  );
  console.error(
    "Usage: node scripts/check-served.ts <manifest> <voter|organizer|rehearsal|mirror> <origin>",
  );
  process.exitCode = 2;
}
