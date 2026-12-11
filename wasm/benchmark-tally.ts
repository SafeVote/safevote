// Opt-in local measurement with public, synthetic SVT1 packets only.
// SV_ENGINE=chromium node wasm/benchmark-tally.ts 4 16 64
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { loadavg, tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { build } from "esbuild";
import { chosenEngine, launchBrowser } from "../tests/browser.ts";
import { districtsFixture, districtContestTotals } from "../tests/districts-fixture.ts";
import { fieldsOf, item, parse } from "../tests/helpers.ts";
import { runPublicVerifier } from "../clients/typescript/public-input.ts";
import { decode } from "../tests/reference/cbor.ts";
import type * as WorkerClient from "./format2-worker.ts";

declare global {
  var Format2Worker: typeof WorkerClient;
}

const sizes = process.argv.slice(2);
const paired = sizes[0] === "--compare";
const baseline = paired ? sizes.splice(0, 2)[1] : undefined;
if (paired) assert(baseline, "Pass the trusted baseline Wasm path after --compare");
assert(
  sizes.length >= 1 &&
    sizes.length <= 8 &&
    sizes.every((n) => /^[1-9][0-9]?$/.test(n) && Number(n) <= 64),
  "Usage: node wasm/benchmark-tally.ts [--compare BASELINE.wasm] N [N ...] (1–8 sizes, each 1–64 synthetic ballots)",
);

async function bundle(entry: string, globalName: string): Promise<string> {
  const result = await build({
    entryPoints: [entry],
    bundle: true,
    format: "iife",
    globalName,
    target: "es2022",
    write: false,
  });
  return item(result.outputFiles, 0).text;
}

function artifact(name: string, path: string) {
  const wasm = readFileSync(path);
  return { name, wasm, wasmSha256: createHash("sha256").update(wasm).digest("hex") };
}
const sha256 = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");

// These generated SVT1 records have already passed the native verifier.
// Read the last signed ceremony-final to identify the 512-byte joint key.
function jointKey(packet: Buffer) {
  const count = 5 + packet.readUInt32BE(4) + packet.readUInt32BE(8);
  let offset = 32;
  let body: Buffer = Buffer.alloc(0);
  for (let i = 0; i < count; i++) {
    const length = packet.readUInt32BE(offset);
    body = packet.subarray(offset + 4, offset + 4 + length);
    offset += 4 + length;
  }
  const final = decode({ depth: 16, size: 1 << 20 }, body);
  assert(final.ok && Array.isArray(final.value));
  const key: unknown = final.value[3];
  assert(key instanceof Uint8Array && key.length === 512);
  return sha256(Buffer.from(key));
}

const encodeControl = (pin: Buffer, code: Buffer, packet: Buffer, report: Buffer) => ({
  pin: pin.toString("base64"),
  code: code.toString("base64"),
  packet: packet.toString("base64"),
  report: report.toString("base64"),
  identity: {
    jointKeySha256: jointKey(packet),
    evidenceSha256: sha256(packet),
    reportSha256: sha256(report),
  },
});

function keySequence(parent: string) {
  const district = districtsFixture();
  const native = runPublicVerifier(
    ".lake/build/bin/safevote",
    ["verify-tally", "test", district.pin, district.election],
    district.valid,
    1 << 20,
  );
  assert.equal(native.status, 0);
  assert.equal(native.stdout.at(-1), 10);
  const districtReport = native.stdout.subarray(0, -1);
  const result = fieldsOf(parse(districtReport.toString()));
  assert.equal(result["counted"], 2);
  assert.deepEqual(result["contests"], districtContestTotals("city-first"));

  const directory = join(parent, "other-key");
  execFileSync(process.execPath, ["tests/generate-views.ts", "--scale-key", "1", directory], {
    stdio: ["ignore", "ignore", "inherit"],
  });
  const read = (name: string) => readFileSync(join(directory, name));
  const a = encodeControl(
    Buffer.from(district.pin, "hex"),
    Buffer.from(district.election, "hex"),
    district.valid,
    districtReport,
  );
  const b = encodeControl(
    read("definition.bin"),
    read("election.bin"),
    read("evidence.bin"),
    read("report.json"),
  );
  assert.notEqual(a.identity.jointKeySha256, b.identity.jointKeySha256);
  return [a, b, a];
}
const current = artifact("current", "build/wasm/format2.wasm");
const previous = baseline ? artifact("baseline", baseline) : undefined;
const worker = await bundle("wasm/format2-worker.ts", "Format2Worker");
const thread = await bundle("wasm/format2-thread.ts", "Format2Thread");
const browser = await launchBrowser(process.env["CHROMIUM"]);
const scratch = mkdtempSync(join(tmpdir(), "safevote-tally-page-"));
try {
  const empty = join(scratch, "empty.html");
  writeFileSync(empty, "<!doctype html>");
  const url = pathToFileURL(empty).href;
  const context = await browser.newContext({ offline: true });
  const traffic: string[] = [];
  context.on("request", (request) => {
    if (request.url() !== url && !request.url().startsWith("blob:")) traffic.push(request.url());
  });
  const page = await context.newPage();
  await page.goto(url);
  await page.addScriptTag({ content: worker });
  const engine = chosenEngine();
  const version = browser.version();
  const defaultTimeoutMs = 30_000;
  const timeoutMs = 600_000;
  for (const size of sizes) {
    const parent = mkdtempSync(join(tmpdir(), "safevote-browser-tally-"));
    try {
      const directory = join(parent, "sample");
      // The generator checks the native report against the synthetic election
      // before writing it. No caller-supplied path or evidence is accepted.
      execFileSync(process.execPath, ["tests/generate-views.ts", "--scale", size, directory], {
        stdio: ["ignore", "ignore", "inherit"],
      });
      const read = (file: string) => readFileSync(join(directory, file));
      const evidence = read("evidence.bin");
      const report = read("report.json");
      const evidenceSha256 = createHash("sha256").update(evidence).digest("hex");
      const controls =
        paired && size === "4" && process.env["SV_TALLY_KEY_CHECK"] === "1"
          ? keySequence(parent)
          : [];
      // Run both orders on one packet to reduce warm-up and background-load bias.
      const trials = previous ? [previous, current, current, previous] : [current];
      for (const [index, { name, wasm, wasmSha256 }] of trials.entries()) {
        const trialStarted = new Date().toISOString();
        const loadBefore = loadavg();
        const sample = await page.evaluate(
          async (data) => {
            // Playwright executes this decoder in the page's JavaScript realm.
            // oxlint-disable-next-line unicorn/consistent-function-scoping
            const bytes = (text: string) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0));
            const binary = bytes(data.wasm);
            const pin = bytes(data.pin),
              code = bytes(data.code),
              packet = bytes(data.packet);
            // A fresh worker for each sample. Exclude Playwright transport,
            // generation, base64 conversion and output comparison from both clocks.
            const start = performance.now();
            const client = await Format2Worker.createFormat2Worker(binary, data.thread, {
              timeoutMs: data.timeoutMs,
            });
            const ready = performance.now();
            try {
              const reply = await client.verifyTally("test", pin, code, packet);
              const done = performance.now();
              const controlMs = [];
              for (const control of data.controls) {
                const cp = bytes(control.pin),
                  cc = bytes(control.code),
                  controlPacket = bytes(control.packet);
                const expected = bytes(control.report);
                const before = performance.now();
                const result = await client.verifyTally("test", cp, cc, controlPacket);
                controlMs.push(Math.round(performance.now() - before));
                if (result.length !== expected.length || !result.every((b, i) => b === expected[i]))
                  throw Error("report changed when the authenticated election key changed");
              }
              return {
                initMs: ready - start,
                verifyMs: done - ready,
                reply: [...reply],
                controlMs,
              };
            } finally {
              client.close();
            }
          },
          {
            wasm: wasm.toString("base64"),
            thread,
            controls,
            timeoutMs,
            pin: read("definition.bin").toString("base64"),
            code: read("election.bin").toString("base64"),
            packet: evidence.toString("base64"),
          },
        );
        assert.deepEqual(traffic, [], "unexpected offline browser request");
        assert.deepEqual(Buffer.from(sample.reply), report, "worker and native reports differ");
        console.log(
          JSON.stringify({
            engine,
            version,
            artifact: name,
            sample: index + 1,
            trialStarted,
            loadBefore,
            loadAfter: loadavg(),
            wasmSha256,
            evidenceSha256,
            nativeReportSha256: sha256(report),
            ...(controls.length
              ? {
                  keySequence: controls.map((control) => control.identity),
                  keySequenceMs: sample.controlMs,
                }
              : {}),
            ballots: Number(size),
            evidenceBytes: evidence.length,
            initMs: Math.round(sample.initMs),
            verifyMs: Math.round(sample.verifyMs),
            nativeMatch: true,
            timeoutMs,
            defaultTimeoutMs,
            initOverDefault: sample.initMs >= defaultTimeoutMs,
            verifyOverDefault: sample.verifyMs >= defaultTimeoutMs,
          }),
        );
      }
    } finally {
      rmSync(parent, { recursive: true, force: true });
    }
  }
} finally {
  await browser.close();
  rmSync(scratch, { recursive: true, force: true });
}
