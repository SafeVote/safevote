// Offline smoke comparison only. Each backend gets a fresh worker, the same
// signed fixture and an independent expected answer. Never install stdin bytes.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { build } from "esbuild";
import { runPublicVerifier } from "../clients/typescript/public-input.ts";
import { chosenEngine, launchBrowser } from "../tests/browser.ts";
import { draftFixture } from "../tests/draft-fixture.ts";
import { item } from "../tests/helpers.ts";
import { tallyFixture } from "../tests/tally-fixture.ts";

import type * as DraftWorker from "./draft-worker.ts";
import type * as PublicWorker from "./format2-worker.ts";

declare global {
  var PairDraft: typeof DraftWorker;
  var PairPublic: typeof PublicWorker;
}

const kind = process.argv[2];
assert(process.argv.length === 3 && (kind === "draft" || kind === "format2"));
const portable = readFileSync("build/wasm/" + kind + ".wasm");
const hacl = readFileSync(0);
const hash = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");
const abi = (bytes: Buffer) =>
  WebAssembly.Module.exports(new WebAssembly.Module(Uint8Array.from(bytes)))
    .map((entry) => entry.name + ":" + entry.kind)
    .toSorted();
assert.notEqual(hash(portable), hash(hacl), "expected distinct Wasm modules");
assert.deepEqual(abi(hacl), abi(portable), "different Wasm exports");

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
  const f = tallyFixture();
  const result = runPublicVerifier(
    ".lake/build/bin/safevote",
    ["verify-tally", "test", f.pin, f.election],
    f.valid,
    1 << 20,
  );
  assert.equal(result.status, 0);
  assert.equal(result.stdout.at(-1), 10);
  return {
    pin: b64(Buffer.from(f.pin, "hex")),
    code: b64(Buffer.from(f.election, "hex")),
    evidence: b64(f.valid),
    wrong: b64(f.wrongTotal),
    tally: b64(result.stdout.subarray(0, -1)),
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
  const times = [];
  for (const binary of [portable, hacl]) {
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
          const refusal = await verifier.verifyTally("test", pin, code, decode(input.wrong));
          if (new TextDecoder().decode(refusal) !== "refuse tally.combine")
            throw Error("wrong total was not refused as expected");
          return Math.round(elapsed);
        } finally {
          verifier.close();
        }
      },
      { wasm: b64(binary), thread: source, input: signed },
    );
    times.push(ms);
  }
  assert(!unexpected, "unexpected browser activity");
  console.log(chosenEngine(), kind, "signed fixture parity including worker startup", {
    portableMs: times[0],
    haclMs: times[1],
    portableSha256: hash(portable),
    haclSha256: hash(hacl),
  });
} finally {
  rmSync(scratch, { recursive: true, force: true });
  await browser.close();
}
