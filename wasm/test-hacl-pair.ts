// Offline paired comparison. Each backend gets a fresh worker, the same
// signed fixture and an independent expected answer. Never install stdin bytes.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { hash } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { build } from "esbuild";
import { runPublicVerifier } from "../clients/typescript/public-input.ts";
import { chosenEngine, launchBrowser } from "../tests/browser.ts";
import { districtsFixture, districtContestTotals } from "../tests/districts-fixture.ts";
import { draftFixture } from "../tests/draft-fixture.ts";
import { fieldsOf, item, parse } from "../tests/helpers.ts";
import { tallyFixture } from "../tests/tally-fixture.ts";
import { pairedBinaries } from "./test-binary.ts";

import type * as DraftWorker from "./draft-worker.ts";
import type * as PublicWorker from "./format2-worker.ts";

declare global {
  var PairDraft: typeof DraftWorker;
  var PairPublic: typeof PublicWorker;
}

const kind = process.argv[2];
const districts = process.argv[3] === "--districts";
assert(kind === "draft" || kind === "format2");
assert(process.argv.length === 3 || (process.argv.length === 4 && districts && kind === "format2"));
const configured = process.env["SV_HACL_PAIRS"] ?? "1";
assert(/^(?:[1-9]|10)$/.test(configured), "SV_HACL_PAIRS must be between 1 and 10");
const pairs = Number(configured);
const { hacl, portable, portableSha256, haclSha256 } = pairedBinaries(kind);

const b64 = (bytes: Buffer) => bytes.toString("base64");
function fixture() {
  if (kind === "draft") {
    const f = draftFixture();
    return {
      pin: b64(f.pin),
      code: b64(f.code),
      handle: b64(f.handle),
      credential: b64(f.credential),
      evidence: b64(f.evidence),
      choices: b64(f.choices),
      seed: b64(f.seed),
      signature: b64(f.signature),
      review: b64(f.review),
      submission: b64(f.submission),
    };
  }
  const f = districts ? districtsFixture() : tallyFixture();
  const result = runPublicVerifier(
    ".lake/build/bin/safevote",
    ["verify-tally", "test", f.pin, f.election],
    f.valid,
    1 << 20,
  );
  assert.equal(result.status, 0);
  assert.equal(result.stdout.at(-1), 10);
  const tally = result.stdout.subarray(0, -1);
  if (districts) {
    const report = fieldsOf(parse(tally.toString()));
    assert.equal(report["counted"], 2);
    assert.deepEqual(report["contests"], districtContestTotals("city-first"));
  }
  return {
    pin: b64(Buffer.from(f.pin, "hex")),
    code: b64(Buffer.from(f.election, "hex")),
    evidence: b64(f.valid),
    wrong: "wrongTotal" in f ? b64(f.wrongTotal) : undefined,
    tally: b64(tally),
  };
}

async function bundle(part: "thread" | "worker") {
  const result = await build({
    entryPoints: ["wasm/" + kind + "-" + part + ".ts"],
    bundle: true,
    format: "iife",
    target: "es2022",
    write: false,
    globalName: kind === "draft" ? "PairDraft" : "PairPublic",
  });
  return item(result.outputFiles, 0).text;
}

function median(values: number[]) {
  const sorted = values.toSorted((a, b) => a - b);
  return (
    (item(sorted, Math.floor((sorted.length - 1) / 2)) +
      item(sorted, Math.floor(sorted.length / 2))) /
    2
  );
}

const signed = fixture();
const source = await bundle("thread");
const browser = await launchBrowser(process.env["CHROMIUM"]);
const scratch = mkdtempSync(join(tmpdir(), "safevote-pair-"));
try {
  const file = join(scratch, "empty.html");
  writeFileSync(file, "<!doctype html>");
  const url = pathToFileURL(file).href;
  const context = await browser.newContext({ offline: true });
  const page = await context.newPage();
  let unexpected = false;
  context.on("request", (request) => {
    if (request.url() !== url && !request.url().startsWith("blob:")) unexpected = true;
  });
  const flag = () => {
    unexpected = true;
  };
  page.on("pageerror", flag);
  page.on("console", flag);
  page.on("websocket", flag);
  await page.goto(url);
  await page.addScriptTag({ content: await bundle("worker") });
  const modules = { portable: b64(portable), hacl: b64(hacl) };
  const measure = async (backend: keyof typeof modules) => {
    const ms = await page.evaluate(
      async ({ wasm, thread, input }) => {
        // Playwright sends this function to a separate browser realm.
        /* oxlint-disable unicorn/consistent-function-scoping */
        const decode = (text: string) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0));
        const same = (a: Uint8Array, b: Uint8Array) =>
          a.length === b.length && a.every((byte, i) => byte === b[i]);
        /* oxlint-enable unicorn/consistent-function-scoping */
        const module = decode(wasm);
        const pin = decode(input.pin),
          code = decode(input.code),
          evidence = decode(input.evidence);
        if (input.signature !== undefined) {
          const draft = {
            pin,
            code,
            evidence,
            handle: decode(input.handle),
            credential: decode(input.credential),
            seed: decode(input.seed),
            choices: decode(input.choices),
          };
          const signature = decode(input.signature);
          const expected = decode(input.review);
          const start = performance.now();
          const review = await PairDraft.beginDraft(module, thread, draft);
          if (
            !review.ok ||
            !same(review.tracker, expected.subarray(4, 36)) ||
            !same(review.signingInput, expected.subarray(36))
          )
            throw Error("draft review mismatch");
          const result = await review.finish({ pin, code, evidence, signature });
          const elapsed = performance.now() - start;
          if (!result.ok || !same(result.submission, decode(input.submission)))
            throw Error("signed submission mismatch");
          return Math.round(elapsed);
        }
        const start = performance.now();
        const verifier = await PairPublic.createFormat2Worker(module, thread, {
          timeoutMs: 120000,
        });
        try {
          const result = await verifier.verifyTally("test", pin, code, evidence);
          const elapsed = performance.now() - start;
          if (!same(result, decode(input.tally))) throw Error("tally mismatch");
          if (input.wrong !== undefined) {
            const refusal = await verifier.verifyTally("test", pin, code, decode(input.wrong));
            if (new TextDecoder().decode(refusal) !== "refuse tally.combine")
              throw Error("wrong total was not refused as expected");
          }
          return Math.round(elapsed);
        } finally {
          verifier.close();
        }
      },
      { wasm: modules[backend], thread: source, input: signed },
    );
    assert(Number.isSafeInteger(ms) && ms >= 0, "invalid worker timing");
    return ms;
  };
  const samples = [];
  for (let i = 0; i < pairs; i++) {
    const order = i % 2 === 0 ? (["portable", "hacl"] as const) : (["hacl", "portable"] as const);
    const ms = { portable: 0, hacl: 0 };
    const host =
      process.env["SV_HACL_HOST_WINDOWS"] === "1"
        ? parse(
            execFileSync("python3", ["-IB", ".github/scripts/wasm-pair-host.py"], {
              encoding: "utf8",
            }),
          )
        : undefined;
    for (const backend of order) ms[backend] = await measure(backend);
    samples.push({ order, host, portableMs: ms.portable, haclMs: ms.hacl });
  }
  assert(!unexpected, "unexpected browser activity");
  console.log(
    JSON.stringify({
      engine: chosenEngine(),
      kind,
      fixture: districts ? "districts" : kind === "draft" ? "draft" : "tally",
      browserVersion: browser.version(),
      evidenceSha256: hash("sha256", Buffer.from(signed.evidence, "base64")),
      ...(signed.tally !== undefined
        ? {
            nativeReportSha256: hash("sha256", Buffer.from(signed.tally, "base64")),
            nativeMatch: true,
          }
        : {
            reviewSha256: hash("sha256", Buffer.from(signed.review, "base64")),
            submissionSha256: hash("sha256", Buffer.from(signed.submission, "base64")),
          }),
      installed: "hacl",
      disposable: "portable",
      includesWorkerStartup: true,
      portableSha256,
      haclSha256,
      samples,
      medianMs: {
        portable: median(samples.map((sample) => sample.portableMs)),
        hacl: median(samples.map((sample) => sample.haclMs)),
      },
    }),
  );
} finally {
  rmSync(scratch, { recursive: true, force: true });
  await browser.close();
}
