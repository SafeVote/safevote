// Start the real three web routers with disposable loopback state. The voter
// needs only a public fixture. Every ballot, status or clock call is a failure.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { startOrganizer } from "../remote/organizer/server.ts";
import { serve } from "../remote/server.ts";
import { B } from "../remote/shared.ts";
import { startDev } from "../scripts/dev/server.ts";
import { hashParts, serialize } from "../scripts/manifest.ts";
import { item, recordRowsOf } from "./helpers.ts";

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
  const first = item(
    recordRowsOf(readFileSync(join(root, "examples/box-1/record.ndjson"), "utf8")),
    0,
  );
  assert(first[0] === "sv-box-1");
  const pin = readFileSync(join(root, "examples/box-1/fingerprint.txt"), "utf8").trim();
  const vote = await serve(folder, {
    port: 0,
    hostedBox: {
      trust: [pin, first[1]],
      e: await B.election(pin, first[1]),
      votingTime: forbidden,
      accept: forbidden,
      enrolled: forbidden,
      lookup: forbidden,
      close: () => undefined,
    },
  });
  try {
    assert.match(await run("voter", vote.origin), /Matched 10 public voter routes/);
  } finally {
    await close(vote.server);
  }
  const organizer = await startOrganizer(join(folder, "org"), { port: 0 });
  try {
    assert.match(await run("organizer", organizer.origin), /Matched 9 public organizer routes/);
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
    Object.keys(web).map((name) => [
      name.slice("build/web".length),
      readFileSync(join(root, name)),
    ]),
  );
  const seen: string[] = [];
  let attack = false;
  const server = createServer((req, res) => {
    const route = req.url ?? "";
    seen.push(route);
    assert.equal(req.method, "GET");
    assert.equal(req.headers.authorization, undefined);
    assert.equal(req.headers.cookie, undefined);
    if (attack) {
      if (route === "/ui/web/example.js")
        return res.writeHead(302, { Location: "/untrusted" }).end();
      if (route === "/remote/index.html") return res.end("different");
      if (route === "/ui/web/verifier.js") return res.writeHead(200).flushHeaders();
      if (route === "/remote/client.js") return res.end(Buffer.alloc(16 * 1024 * 1024 + 1));
      if (route === "/remote/vault.js") return res.writeHead(404).end();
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
    await run("mirror", origin + "/");
    assert.deepEqual(seen.toSorted(), [...files.keys()].toSorted());
    attack = true;
    const failures = await run("mirror", origin, 1);
    assert.match(failures, /example\.js .*HTTP 302/);
    assert.match(failures, /index\.html expected [\da-f]{64}, received [\da-f]{64}/);
    assert.match(failures, /vault\.js .*HTTP 404/);
    assert.match(failures, /client\.js .*exceeds 16 MiB/);
    assert.match(failures, /verifier\.js .*timeout/);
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
    const omitted = { ...web };
    delete omitted["build/web/remote/client.js"];
    const digest = "a".repeat(64);
    for (const bad of [
      document(omitted),
      document({ ...web, "build/web/remote/client.js": "bad" }),
      document({ ...web, "build/web/../cast": digest }),
      document({ ...web, "build/web//secret": digest }),
      document({ ...web, "build/web/%2e%2e/secret": digest }),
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
