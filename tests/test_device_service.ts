// Run the operator, timed store, and independent verifier as distinct processes.
import assert from "node:assert/strict";
import { execFile, spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { startDeviceServer } from "../remote/format2/device-server.ts";
import { deviceInclusionFixture } from "./device-inclusion-fixture.ts";
import { parse } from "./helpers.ts";

const received = Math.floor(Date.now() / 1000) - 2;
const sample = deviceInclusionFixture(["draft-check", "second-device"], 600, 2, received);
const pins = [sample.pins.definition, sample.pins.election];
const query = Buffer.from(sample.packet.subarray(0, 36));
const directory = mkdtempSync(join(tmpdir(), "sv-inclusion-"));
const db = join(directory, "requests.sqlite");
const operator = (action: string) => ["scripts/dev/serve-device.ts", action, db, ...pins];
const checker = (origin: string) => ["scripts/dev/check-device.ts", origin, ...pins];

async function run(args: string[], input: Buffer, success: boolean) {
  return new Promise<string>((resolve, reject) => {
    const child = execFile(
      process.execPath,
      args,
      { timeout: 30000, encoding: "utf8" },
      (error, out, err) => {
        try {
          assert(!err.includes(sample.tracker));
          assert.equal(error?.code ?? 0, success ? 0 : 1, err);
          if (!success) assert.equal(out, "");
          resolve(out);
        } catch (e) {
          reject(e);
        }
      },
    );
    assert(child.stdin);
    child.stdin.on("error", reject);
    child.stdin.end(input);
  });
}

async function serve(test: (origin: string) => Promise<void>) {
  const child = spawn(process.execPath, operator("serve"), {
    stdio: ["ignore", "pipe", "inherit"],
    timeout: 60000,
  });
  const exit = once(child, "exit");
  const output = createInterface({ input: child.stdout });
  try {
    const event: unknown[] = await Promise.race([
      once(output, "line", { signal: AbortSignal.timeout(10000) }),
      exit,
    ]);
    const line = event[0];
    assert(typeof line === "string");
    assert.match(line, /^http:\/\/127\.0\.0\.1:\d+$/);
    await test(line);
  } finally {
    output.close();
    child.kill("SIGTERM");
    const stopped: unknown[] = await exit;
    assert.equal(stopped[0], 0);
  }
}

async function present(origin: string) {
  const result = parse(await run(checker(origin), query, true));
  assert.deepEqual(result, {
    status: "present",
    size: 8,
    root: sample.root,
    received,
    window: 600,
    fetches: 2,
  });
}

try {
  await run(operator("serve"), Buffer.alloc(0), false);
  assert(!existsSync(db));
  assert.equal(await run(operator("install"), sample.packet, true), "");
  await serve(async (origin) => {
    const url = origin + "/api/check-inclusion";
    const headers = { Origin: origin, "Content-Type": "application/octet-stream" };
    const request = { method: "POST", headers, body: query };
    for (const [path, options, status] of [
      [url, {}, 404],
      [url + "?revision=1", request, 404],
      [url, { ...request, headers: { ...headers, Origin: "https://example.org" } }, 403],
      [url, { ...request, headers: { ...headers, Cookie: "session=test" } }, 403],
      [url, { ...request, headers: { ...headers, "Content-Type": "text/plain" } }, 400],
      [url, { ...request, body: query.subarray(0, 35) }, 400],
      // A seed appended to the recorded tracker's inclusion query cannot open the ballot.
      [url, { ...request, body: Buffer.concat([query, Buffer.alloc(32, 0x53)]) }, 400],
    ] as const) {
      const response = await fetch(path, { ...options, signal: AbortSignal.timeout(5000) });
      assert.equal(response.status, status);
      assert.equal(response.headers.get("cache-control"), "no-store");
      assert.equal(await response.text(), "");
    }
    const other = Buffer.from(query);
    other.writeUInt32BE(2, 32);
    await run(checker(origin), other, false);
    await present(origin);
  });
  await serve(async (origin) => {
    await present(origin);
    await run(checker(origin), query, false);
  });
  // Even a service that returns success and echoes the query must supply valid evidence.
  const damaged = Buffer.from(sample.packet);
  const last = 40 + sample.receivedStatement.length - 1;
  damaged[last] = damaged.readUInt8(last) ^ 1;
  const server = await startDeviceServer({ fetch: () => damaged });
  try {
    await run(checker(server.origin), query, false);
  } finally {
    await server.close();
  }
} finally {
  rmSync(directory, { recursive: true, force: true });
}
console.log("Verified two timed downloads across restart and refused damaged evidence.");
