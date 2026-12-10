// Run with SV_ENGINE=chromium or webkit. Compare both successful verdicts and
// refusals, including a changed final total, against the native Lean binary.
import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { text as readText } from "node:stream/consumers";
import { pipeline } from "node:stream/promises";
import { build } from "esbuild";
import { W } from "../remote/shared.ts";
import { chosenEngine, launchBrowser } from "../tests/browser.ts";
import { buildBase, catalogue, poolKey, poolOf, poolSize } from "../tests/fuzz/corpus.ts";
import { ticketFor } from "../tests/fuzz/forge.ts";
import { serialize } from "../tests/fuzz/wire.ts";
import { item, recordRowsOf } from "../tests/helpers.ts";
import type * as Client from "./client.ts";
import { checkElectionLimits } from "./test-limits.ts";

declare global {
  var SafeVoteLean: typeof Client;
}

const wasm = readFileSync(process.argv[2] ?? "build/wasm/safevote.wasm");
// The developer profiler is intentionally incompatible with the voter worker.
assert(
  !WebAssembly.Module.imports(new WebAssembly.Module(new Uint8Array(wasm))).some(
    (entry) => entry.module === "safevote_profile",
  ),
);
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
// The public example has no signing keys. Use a synthetic one-cast election
// to sign evidence of a different ballot at the same slot and past the close.
// Only the public record and receipts go to the browser.
const seed = 42;
const pool = poolOf(Array.from({ length: poolSize }, (_, i) => poolKey(seed, i)));
const index = catalogue([]).findIndex((candidate) => candidate.name === "first-second");
const base = await buildBase(seed, index, [], pool);
assert.equal(base.summary.admissions, 1);
const other = base.rows.join("\n") + "\n";
const signed = async (slot: number): Promise<string> =>
  serialize(await ticketFor(base.pin, slot, 0, "02".repeat(32), pool.intake));
const conflict = await signed(0);
const outside = await signed(1);
const forged = conflict.replace(/.(?="\]$)/, (digit) => (digit === "0" ? "1" : "0"));
assert.notEqual(forged, conflict);
const isolated = [
  { name: "slot-conflict", text: other, pin: base.pin, ticket: conflict },
  { name: "outside-close", text: other, pin: base.pin, ticket: outside },
  { name: "invalid-receipt", text: other, pin: base.pin, ticket: forged },
  { name: "election-pin-mismatch", text: other, pin, ticket: undefined },
  { name: "invalid-receipt", text: other, pin: base.pin, ticket: counted },
];
const cases = [
  { name: "counted", text: record, ticket: counted },
  { name: "superseded", text: record, ticket: superseded },
  { name: "wrong-total", text: edited, ticket: counted },
  { name: "not-requested", text: record },
  { name: "truncated-record", text: record.slice(0, -1) },
  { name: "empty-record", text: "" },
  { name: "invalid-wire", text: "[0]\n" },
];
const expected = [...cases.map((c) => ({ ...c, pin })), ...isolated].map(
  ({ name, text, ticket, pin: checkPin }) => {
    const args = ticket === undefined ? ["recount", checkPin] : ["recount-with-receipt", checkPin];
    const native = spawnSync(".lake/build/bin/safevote-reference", args, {
      encoding: "utf8",
      input: ticket === undefined ? text : ticket.trimEnd() + "\n" + text,
    });
    assert.equal(
      native.status,
      ["counted", "superseded", "not-requested", "slot-conflict", "outside-close"].includes(name)
        ? 0
        : 1,
      native.stderr,
    );
    assert(native.stdout.includes(JSON.stringify(name)));
    return native.stdout.trimEnd();
  },
);

// A complete header distinguishes an unfinished second line from an empty
// record. At the exact limit LF must reach the parser, EOF must report a
// partial line, and one more data byte must fail without requesting LF.
const firstLine = record.slice(0, record.indexOf("\n") + 1);
const boundaries = [
  { tail: "\n", error: "invalid-wire" },
  { tail: "", error: "truncated-record" },
  { tail: "x", error: "request-limit" },
];
const block = Buffer.alloc(65536);
const blocks = 16;
for (const { tail, error } of boundaries) {
  const child = spawn(".lake/build/bin/safevote-reference", ["recount", pin]);
  const [status, reply, diagnostic] = await Promise.all([
    once(child, "close"),
    readText(child.stdout),
    readText(child.stderr),
    pipeline(
      [Buffer.from(firstLine), ...Array.from({ length: blocks }, () => block), Buffer.from(tail)],
      child.stdin,
    ),
  ]);
  assert.equal(status[0], 1, diagnostic);
  assert.equal(reply.trimEnd(), JSON.stringify({ error, ok: false, version: 1 }));
  expected.push(reply.trimEnd());
}

// The deterministic draws in tests/Seal.lean are only for this public fixture.
const draws = Array.from({ length: 30 }, (_, i) => W.scalar(W.Q - BigInt(i + 1)));
const request = JSON.stringify([
  "safevote-1",
  "box-seal",
  [pin, header[1]],
  [voter[1], "4294967295", ["1", "2"], draws],
]);
const fixture = execFileSync(
  process.env["LAKE"] ?? "lake",
  ["env", "lean", "--run", "tests/Seal.lean", "with-check"],
  { encoding: "utf8" },
)
  .trimEnd()
  .split("\n");
const body = item(fixture, 0);
const checked = item(fixture, 1);
const bundle = await build({
  entryPoints: [join(import.meta.dirname, "client.ts")],
  bundle: true,
  format: "iife",
  globalName: "SafeVoteLean",
  target: "es2022",
  minify: true,
  write: false,
});
const expectedRefusal = (error: string): string => JSON.stringify({ error, ok: false, version: 1 });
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
    async ({ source, recordCases, expectedPin, sealRequest, parallel, limits }) => {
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
      // A broken reactor must fail even when the record would otherwise pass.
      await refusal(api.recount(invalid, expectedPin, encode(recordCases[0]?.text ?? "")));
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
        // A private receipt does not count against the public record budget.
        // Exercise the inclusive boundary for both contiguous and fragmented input.
        const budget = receipt === undefined ? undefined : input.byteLength;
        const reply = await api.recount(
          bytes,
          expectedPin,
          sourceRecord,
          receipt,
          undefined,
          budget,
        );
        console.log(name, Math.round(performance.now() - started), "ms");
        results.push(reply);
      }
      // Concurrent checks deliberately share one Wasm byte array. Each reader
      // must keep its own election pin and receipt even when another refuses.
      const concurrent = await Promise.all(
        parallel.map(({ pin: checkPin, text, ticket }) =>
          api.recount(
            bytes,
            checkPin,
            encode(text),
            ticket === undefined ? undefined : encode(ticket),
          ),
        ),
      );
      results.push(...concurrent);
      // Transfer only the recipe to Playwright. Reuse one fragment across
      // pulls and put the final byte of the 1 MiB line in its own chunk.
      const fragment = new Uint8Array(limits.width);
      for (const { tail, error } of limits.cases) {
        async function* fragmented(): AsyncGenerator<Uint8Array> {
          yield encode(limits.header);
          for (let i = 1; i < limits.count; i++) yield fragment;
          yield fragment.subarray(0, -1);
          yield fragment.subarray(-1);
          if (tail) {
            yield encode(tail);
            throw Error("read past " + error);
          }
        }
        results.push(await api.recount(bytes, expectedPin, fragmented()));
      }

      const payload = encode(sealRequest);
      const started = performance.now();
      const sealed = await api.seal(bytes, payload);
      console.log("seal", Math.round(performance.now() - started), "ms");
      if (new TextDecoder().decode(payload) !== sealRequest) throw Error("changed request");
      const refusedSeal = await api.seal(bytes, encode("[]"));
      return { errors, results, sealed, refusedSeal };
    },
    {
      source: wasm.toString("base64"),
      recordCases: cases,
      limits: { header: firstLine, width: block.length, count: blocks, cases: boundaries },
      parallel: isolated,
      expectedPin: pin,
      sealRequest: request,
    },
  );
  assert.deepEqual(requests, []);
  assert.deepEqual(result.errors, [
    "wasm-abi",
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
  await checkElectionLimits(page, wasm, seed, pool);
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
  const packet = JSON.stringify([
    "safevote-1",
    "box-check-body",
    [pin, header[1]],
    JSON.parse(body) as unknown,
  ]);
  const proofResults = await page.evaluate(
    async ({ source, inputs }) => {
      const api = globalThis.SafeVoteLean;
      const bytes = Uint8Array.from(atob(source), (c) => c.charCodeAt(0));
      const out: string[] = [];
      for (const input of inputs) {
        const original = new TextEncoder().encode(input);
        out.push(await api.checkBody(bytes, original));
        if (new TextDecoder().decode(original) !== input) throw Error("changed check request");
      }
      try {
        await api.checkBody(bytes, new Uint8Array(1048577));
        throw Error("oversize request accepted");
      } catch (error) {
        if (!(error instanceof Error && error.message === "request-limit")) throw error;
      }
      return out;
    },
    {
      source: wasm.toString("base64"),
      inputs: [
        packet,
        packet.replace('"4294967295"', '"1"'),
        packet.replace(pin, "0".repeat(64)),
        packet + "\n",
        request,
      ],
    },
  );
  assert.deepEqual(proofResults, [
    checked,
    expectedRefusal("invalid-selection-proof"),
    expectedRefusal("election-pin-mismatch"),
    expectedRefusal("noncanonical-record"),
    expectedRefusal("invalid-wire"),
  ]);
  // Each bit consumes four draws. The final draw for each contest is its
  // proof witness. Only the first draw of each bit opens the ciphertext.
  const nonces = [
    [0, 4, 8, 12],
    [17, 21, 25],
  ].map((row) => row.map((i) => item(draws, i)));
  const duplicate = structuredClone(nonces);
  item(duplicate, 0)[0] = item(item(nonces, 0), 1);
  const openPacket = (marks: string[], nonceRows: string[][]): string =>
    JSON.stringify([
      "safevote-1",
      "box-challenge",
      [pin, header[1]],
      [JSON.parse(body) as unknown, marks, nonceRows],
    ]);
  const opening = openPacket(["1", "2"], nonces);
  const opened = await page.evaluate(
    async ({ source, inputs }) => {
      const wasmBytes = Uint8Array.from(atob(source), (c) => c.charCodeAt(0));
      const results: string[] = [];
      for (const input of inputs) {
        const packetBytes = new TextEncoder().encode(input);
        results.push(await globalThis.SafeVoteLean.challenge(wasmBytes, packetBytes));
        packetBytes.fill(0);
      }
      return results;
    },
    {
      source: wasm.toString("base64"),
      inputs: [
        opening,
        openPacket(["1", "0"], nonces),
        openPacket(["1", "2"], duplicate),
        opening.replace('"4294967295"', '"1"'),
        opening.replace(pin, "0".repeat(64)),
      ],
    },
  );
  assert.deepEqual(opened, [
    JSON.stringify({ ok: true, result: { check: "box-challenge", electionPin: pin }, version: 1 }),
    expectedRefusal("opening-mismatch"),
    expectedRefusal("opening-mismatch"),
    expectedRefusal("invalid-selection-proof"),
    expectedRefusal("election-pin-mismatch"),
  ]);
  assert.deepEqual(requests, []);
  console.log(
    "Lean Wasm matches native ballot sealing, proof checks, challenge and recount in",
    chosenEngine(),
    browser.version(),
  );
} finally {
  await browser.close();
}
