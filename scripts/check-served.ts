// Compare public response bodies without opening a browser or executing the site.
// The target origin comes from the operator. Only fixed routes can be requested.
import { createHash } from "node:crypto";
import { readFileSync, statSync } from "node:fs";
import { get as http, type IncomingMessage } from "node:http";
import { get as https } from "node:https";
import { parse, serialize } from "./manifest.ts";
import { coreNotices, haclNotices } from "./web-notices.ts";

const shared = [
  "ui/web/example.js",
  "ui/web/verifier.js",
  "ui/web/fonts/source-sans-3.woff2",
  "ui/web/fonts/stix-two-text.woff2",
];
const direct = (files: string[]): [string, string][] => files.map((file) => ["/" + file, file]);
type Routes = [path: string, file: string][];
// Keep the aliases in remote/server.ts, remote/organizer/server.ts and
// scripts/dev/server.ts. The organizer serves one page at two addresses.
const voter: Routes = [
  ["/", "remote/index.html"],
  ...["style.css", "client.js", "vault.js", "protocol.js", "recount.js"].map(
    (file): [string, string] => ["/" + file, "remote/" + file],
  ),
  ...direct(shared),
];
const organizer: Routes = [
  ["/", "remote/organizer/index.html"],
  ["/register", "remote/organizer/index.html"],
  ["/organizer.js", "remote/organizer/organizer.js"],
  ["/organizer.css", "remote/organizer/organizer.css"],
  ["/protocol.js", "remote/protocol.js"],
  ["/example.js", "ui/web/example.js"],
  ["/verifier.js", "ui/web/verifier.js"],
  ["/sans.woff2", "ui/web/fonts/source-sans-3.woff2"],
  ["/serif.woff2", "ui/web/fonts/stix-two-text.woff2"],
];
const rehearsal: Routes = [
  ["/", "scripts/dev/index.html"],
  ...direct([
    "scripts/dev/style.css",
    "scripts/dev/app.js",
    "remote/protocol.js",
    "remote/recount.js",
    ...shared,
  ]),
];
// A separate static mirror can also publish the disk-only desk, licenses and offline page.
const mirror = new Set([
  ...[...voter, ...organizer, ...rehearsal].map(([, file]) => file),
  "remote/offline.html",
  "ui/web/index.html",
  "ui/web/desk.css",
  "ui/web/desk.js",
  "ui/web/practice.js",
  "ui/web/fonts/source-sans-3-LICENSE.txt",
  "ui/web/fonts/stix-two-text-LICENSE.txt",
  "ui/web/shadcn-solid-LICENSE.md",
  "remote/wasm.enabled",
  ...coreNotices.map((name) => "licenses/" + name),
]);
const hacl = haclNotices.map((name) => "licenses/" + name);
const prefix = "build/web/";
const allowed = new Set([...mirror, ...hacl].map((file) => prefix + file));

function plan(path: string, service: string): Routes {
  const info = statSync(path);
  if (!info.isFile() || info.size > 2 * 1024 * 1024) throw Error();
  const text = readFileSync(path, "utf8");
  const manifest = parse(text);
  const web = manifest.files.web;
  // Canonical bytes also reject duplicate JSON keys. Never use manifest names as URLs.
  if (!web || serialize(manifest) !== text) throw Error();
  for (const [file, digest] of Object.entries(web))
    if (!allowed.has(file) || !/^[0-9a-f]{64}$/.test(digest)) throw Error();
  const routes = new Map<string, Routes>([
    ["voter", voter],
    ["organizer", organizer],
    ["rehearsal", rehearsal],
    ["mirror", direct([...mirror, ...(hacl.some((name) => web[prefix + name]) ? hacl : [])])],
  ]).get(service);
  if (!routes) throw Error();
  return routes.map(([route, file]) => {
    const expected = web[prefix + file];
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
