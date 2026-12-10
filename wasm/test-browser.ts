// Run with SV_ENGINE=chromium or webkit. Compare both successful verdicts and
// refusals, including a changed final total, against the native Lean binary.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { build } from "esbuild";
import { W } from "../remote/shared.ts";
import { chosenEngine, launchBrowser } from "../tests/browser.ts";
import { item, recordRowsOf } from "../tests/helpers.ts";
import type * as Client from "./client.ts";

declare global {
  var SafeVoteLean: typeof Client;
}

const wasm = readFileSync(process.argv[2] ?? "build/wasm/safevote.wasm");
const read = (name: string): string => readFileSync("examples/box-1/" + name, "utf8");
const pin = read("fingerprint.txt").trim();
const record = read("record.ndjson");
const rows = recordRowsOf(record);
const header = item(rows, 0);
const voter = item(rows, 1);
const tally = item(rows, rows.length - 1);
assert(header[0] === "sv-box-1" && voter[0] === "key" && tally[0] === "tally");
tally[2][0] = "2";
const edited = rows.map((row) => JSON.stringify(row) + "\n").join("");
const counted = read("counted.json").trim();
const superseded = read("superseded.json");
const cases = [
  { name: "counted", text: record, ticket: counted },
  { name: "superseded", text: record, ticket: superseded },
  { name: "wrong-total", text: edited, ticket: counted },
  { name: "not-requested", text: record },
  { name: "empty-record", text: "" },
  { name: "invalid-wire", text: "[0]\n" },
];
const expected = cases.map(({ name, text, ticket }) => {
  const args = ticket === undefined ? ["recount", pin] : ["recount-with-receipt", pin];
  const native = spawnSync(".lake/build/bin/safevote", args, {
    encoding: "utf8",
    input: ticket === undefined ? text : ticket.trimEnd() + "\n" + text,
  });
  assert.equal(
    native.status,
    ["counted", "superseded", "not-requested"].includes(name) ? 0 : 1,
    native.stderr,
  );
  assert(native.stdout.includes(JSON.stringify(name)));
  return native.stdout.trimEnd();
});

// The deterministic draws in tests/Seal.lean are only for this public fixture.
const draws = Array.from({ length: 30 }, (_, i) => W.scalar(W.Q - BigInt(i + 1)));
const request = JSON.stringify([
  "safevote-1",
  "box-seal",
  [pin, header[1]],
  [voter[1], "4294967295", ["1", "2"], draws],
]);
const body = execFileSync(
  process.env["LAKE"] ?? "lake",
  ["env", "lean", "--run", "tests/Seal.lean"],
  { encoding: "utf8" },
).trimEnd();
const bundle = await build({
  entryPoints: [join(import.meta.dirname, "client.ts")],
  bundle: true,
  format: "iife",
  globalName: "SafeVoteLean",
  target: "es2022",
  minify: true,
  write: false,
});
const browser = await launchBrowser(process.env["CHROMIUM"]);
try {
  const page = await browser.newPage();
  const requests: string[] = [];
  page.on("request", (r) => {
    if (!r.url().startsWith("blob:")) requests.push(r.url());
  });
  await page.context().setOffline(true);
  await page.addScriptTag({ content: item(bundle.outputFiles, 0).text });
  page.on("console", (msg) => console.log(chosenEngine(), msg.text()));
  const result = await page.evaluate(
    async ({ source, recordCases, expectedPin, sealRequest }) => {
      const api = globalThis.SafeVoteLean;
      const bytes = Uint8Array.from(atob(source), (c) => c.charCodeAt(0));
      const encoder = new TextEncoder();
      const encode = (s: string): Uint8Array => encoder.encode(s);
      const errors: string[] = [];
      const refusal = async (operation: Promise<string>): Promise<void> => {
        try {
          await operation;
          throw Error("unexpected-success");
        } catch (error) {
          errors.push(error instanceof Error ? error.message : String(error));
        }
      };
      const invalid = new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0]);
      // A valid module requesting x.y, outside the host's WASI subset.
      const foreign = Uint8Array.of(...invalid, 1, 4, 1, 96, 0, 0, 2, 7, 1, 1, 120, 1, 121, 0, 0);
      await refusal(api.seal(invalid, invalid));
      await refusal(api.seal(foreign, invalid));
      await refusal(api.seal(bytes, new Uint8Array(1048577)));
      await refusal(api.recount(bytes, expectedPin, invalid, new Uint8Array(1048577)));
      await refusal(api.recount(bytes, expectedPin, invalid, encode("[]\n[]")));
      await refusal(api.recount(bytes, expectedPin + "\0", invalid));
      const controller = new AbortController();
      const pending = api.seal(bytes, invalid, controller.signal);
      controller.abort(Error("cancelled"));
      await refusal(pending);
      await refusal(api.seal(bytes, invalid, controller.signal));
      const cancelRead = new AbortController();
      async function* interrupted(cancel: boolean): AsyncGenerator<Uint8Array> {
        yield encode("[");
        if (cancel) cancelRead.abort(Error("interrupted"));
        else throw Error("read-failed");
      }
      await refusal(api.recount(bytes, expectedPin, interrupted(false)));
      await refusal(
        api.recount(bytes, expectedPin, interrupted(true), undefined, cancelRead.signal),
      );
      const results: string[] = [];
      for (const { name, text, ticket } of recordCases) {
        const input = encode(text);
        const receipt = ticket === undefined ? undefined : encode(ticket);
        const started = performance.now();
        async function* sourceChunks(): AsyncGenerator<Uint8Array> {
          // Force boundaries inside a line and across the host's 64 KiB split.
          yield new Uint8Array();
          yield input.subarray(0, 1);
          yield input.subarray(1);
          if (name === "invalid-wire") throw Error("read past first rejection");
        }
        const sourceRecord = name === "counted" ? input : sourceChunks();
        const reply = await api.recount(bytes, expectedPin, sourceRecord, receipt);
        console.log(name, Math.round(performance.now() - started), "ms");
        results.push(reply);
      }
      const payload = encode(sealRequest);
      const started = performance.now();
      const sealed = await api.seal(bytes, payload);
      console.log("seal", Math.round(performance.now() - started), "ms");
      if (new TextDecoder().decode(payload) !== sealRequest) throw Error("changed request");
      const refusedSeal = await api.seal(bytes, encode("[]"));
      return { errors, results, sealed, refusedSeal };
    },
    { source: wasm.toString("base64"), recordCases: cases, expectedPin: pin, sealRequest: request },
  );
  assert.deepEqual(requests, []);
  assert.deepEqual(result.errors, [
    "wasm-abi",
    "wasm-import",
    "request-limit",
    "request-limit",
    "invalid-receipt",
    "invalid-pin",
    "cancelled",
    "cancelled",
    "read-failed",
    "interrupted",
  ]);
  assert.deepEqual(result.results, expected);
  assert.equal(
    result.refusedSeal,
    JSON.stringify({ error: "invalid-wire", ok: false, version: 1 }),
  );
  assert.equal(
    result.sealed,
    JSON.stringify({
      ok: true,
      result: { body: JSON.parse(body) as unknown, check: "box-seal", electionPin: pin },
      version: 1,
    }),
  );
  console.log(
    "Lean Wasm matches native ballot sealing and recount in",
    chosenEngine(),
    browser.version(),
  );
} finally {
  await browser.close();
}
