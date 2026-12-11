// Start the real three web routers with disposable loopback state. The voter
// and organizer have no authority to perform election operations.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { startOrganizer } from "../remote/organizer/server.ts";
import { startVoterServer } from "../remote/format2/voter-server.ts";
import { voterAssets } from "../scripts/dev/voter-assets.ts";
import { startDev } from "../scripts/dev/server.ts";
import { hashParts, serialize } from "../scripts/manifest.ts";

const root = resolve(import.meta.dirname, "..");
const folder = mkdtempSync(join(tmpdir(), "safevote-served-"));
const file = join(folder, "manifest.json");
const web = hashParts(root, ["web"], "linux-x64").web;
assert(web);
const document = (files: Record<string, string>): string =>
  serialize({
    format: "safevote-build-1",
    commit: "fixture",
    platform: "test",
    tools: {},
    files: { web: files },
  });
const clean = document(web);
writeFileSync(file, clean);
function run(profile: string, origin: string, status = 0): Promise<string> {
  return new Promise((resolveRun, reject) => {
    execFile(
      process.execPath,
      [join(root, "scripts/check-served.ts"), file, profile, origin],
      { timeout: 20000 },
      (error, stdout, stderr) => {
        const code = error ? error.code : 0;
        if (status !== code) reject(Error(`expected ${status}, got ${String(code)}: ${stderr}`));
        else resolveRun(stdout + stderr);
      },
    );
  });
}
function close(server: Server): Promise<void> {
  return new Promise((done) => server.close(() => done()));
}
function forbidden(): never {
  throw Error("not an asset");
}

try {
  const vote = await startVoterServer({
    pins: { definition: "11".repeat(32), election: "22".repeat(32) },
    voter: { head: forbidden, cast: forbidden },
    assets: voterAssets(join(root, "build/format2-voter")),
  });
  try {
    assert.match(await run("voter", vote.origin), /Matched 12 public voter routes/);
  } finally {
    await vote.close();
  }
  const organizer = await startOrganizer(join(folder, "org"), { port: 0, review: forbidden });
  try {
    assert.match(await run("organizer", organizer.origin), /Matched 6 public organizer routes/);
  } finally {
    await close(organizer.server);
  }
  const dev = await startDev();
  try {
    assert.match(await run("rehearsal", dev.origin), /Matched 5 public rehearsal routes/);
  } finally {
    await dev.close();
  }

  // Extra fixtures are served only from a fixed in-memory map.
  const files = new Map(
    Object.keys(web).map((name) => [name.slice("build".length), readFileSync(join(root, name))]),
  );
  const seen: string[] = [];
  let attack = false;
  const server = createServer((req, res) => {
    const route = req.url ?? "";
    seen.push(route);
    assert.equal(req.method, "GET");
    assert.equal(req.headers.authorization, undefined);
    assert.equal(req.headers.cookie, undefined);
    assert.equal(req.headers["accept-encoding"], "identity");
    if (attack) {
      if (route === "/web/licenses/HACL-LICENSE") return res.end("wrong license");
      if (route === "/format2-voter/KaRaMeL-NOTICE") return res.writeHead(404).end();
      if (route === "/organizer-review/organizer.js")
        return res.writeHead(302, { Location: "/untrusted" }).end();
      if (route === "/format2-voter/index.html") return res.end("different");
      if (route === "/web/scripts/dev/app.js") return res.writeHead(200).flushHeaders();
      if (route === "/format2-voter/app.js") return res.end(Buffer.alloc(16 * 1024 * 1024 + 1));
      if (route === "/organizer-review/sans.woff2") return res.writeHead(404).end();
      if (route === "/web/remote/offline.html")
        return res.writeHead(200, { "Content-Encoding": "gzip" }).end();
    }
    const content = files.get(route);
    if (!content) return res.writeHead(404).end();
    res.setHeader("Set-Cookie", "secret=test");
    return res.end(content);
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  try {
    const address = server.address();
    assert(address && typeof address === "object");
    const origin = "http://127.0.0.1:" + address.port;
    assert(files.has("/web/remote/offline.html"));
    assert(files.has("/format2-voter/app.js"));
    assert(files.has("/organizer-review/organizer.js"));
    await run("mirror", origin + "/");
    assert.deepEqual(seen.toSorted(), [...files.keys()].toSorted());
    attack = true;
    const failures = await run("mirror", origin, 1);
    assert.match(failures, /HACL-LICENSE expected [\da-f]{64}, received [\da-f]{64}/);
    assert.match(failures, /KaRaMeL-NOTICE .*HTTP 404/);
    assert.match(failures, /organizer\.js .*HTTP 302/);
    assert.match(failures, /index\.html expected [\da-f]{64}, received [\da-f]{64}/);
    assert.match(failures, /sans\.woff2 .*HTTP 404/);
    assert.match(failures, /format2-voter\/app\.js .*exceeds 16 MiB/);
    assert.match(failures, /scripts\/dev\/app\.js .*timeout/);
    assert.match(failures, /offline\.html .*unexpected content encoding/);
    assert(!seen.includes("/untrusted"));
    seen.length = 0;
    for (const invalid of [
      "http://192.0.2.1",
      origin + "/?secret",
      origin + "/#secret",
      origin + "/../",
      origin.replace("//", "//secret@"),
    ])
      assert.doesNotMatch(await run("voter", invalid, 2), /secret/);
    // Reject incomplete or substituted entries even when the missing file
    // would not be requested by this service. The request list stays fixed.
    const omitted = { ...web };
    delete omitted["build/organizer-review/index.html"];
    const digest = "a".repeat(64);
    for (const bad of [
      document(omitted),
      document({ ...web, "build/format2-voter/app.js": "bad" }),
      document({ ...omitted, "build/web/remote/client.js": digest }),
      document({ ...omitted, "build/organizer-review/../secret": digest }),
      document({ ...omitted, "build/format2-voter/%2e%2e/secret": digest }),
      document({ ...omitted, "build/web/../cast": digest }),
      document({ ...omitted, "build/web//secret": digest }),
      document({ ...omitted, "build/web/%2e%2e/secret": digest }),
      clean.replace('"web": {', '"web": {}, "web": {'),
    ]) {
      writeFileSync(file, bad);
      assert.doesNotMatch(await run("voter", origin, 2), /secret/);
    }
    assert.deepEqual(seen, []);
  } finally {
    await close(server);
  }
} finally {
  rmSync(folder, { recursive: true, force: true });
}
console.log("Served voter, organizer, rehearsal and mirror bytes checked on loopback.");
