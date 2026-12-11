// Use synthetic inputs in the offline browser. Check all reported
// lengths, refusal codes, leaf bytes and proof decisions against native Lean.
import assert from "node:assert/strict";
import { build } from "esbuild";
import { runPublicVerifier } from "../clients/typescript/public-input.ts";
import { districtsFixture } from "../tests/districts-fixture.ts";
import { tallyFixture } from "../tests/tally-fixture.ts";
import { type Page, chosenEngine, launchBrowser } from "../tests/browser.ts";
import { askLean, unhex } from "../tests/cbor/lines.ts";
import { fieldsOf, item, itemsOf, parse, textOf } from "../tests/helpers.ts";
import type * as Client from "./format2.ts";
import type * as WorkerClient from "./format2-worker.ts";
import {
  testAdmissions,
  testAmendedCanvass,
  testAmendedTally,
  testOpening,
} from "./test-admissions.ts";
import { testAgreementReport } from "./test-agreement-report.ts";
import { testAmendedAgreement } from "./test-amended-agreement.ts";
import { suiteBinary } from "./test-binary.ts";
import { testLogEntry } from "./test-log-entry.ts";
import { testDefinition } from "./test-definition.ts";
import { testCheckpoints } from "./test-checkpoint.ts";
import { testPending } from "./test-pending.ts";
import { testReview } from "./test-review.ts";
import { testRecorded, testRevision, testViews } from "./test-recorded.ts";
import { testWorkerLifecycle } from "./test-format2-worker.ts";
import { expected, requests, vectors } from "./format2-fixtures.ts";

declare global {
  var SafeVoteFormat2: typeof Client;
  var Format2Worker: typeof WorkerClient;
}

async function testTally(page: Page, wasm: string, thread: string): Promise<void> {
  const { pin: definition, election, valid, wrongTotal, empty } = tallyFixture();
  const districts = districtsFixture();
  const oracle = (input: Buffer, refusal?: string, pin = definition, code = election) => {
    const { status, stdout, stderr, error } = runPublicVerifier(
      ".lake/build/bin/safevote",
      ["verify-tally", "test", pin, code],
      input,
      1 << 20,
    );
    if (error) throw error;
    assert.equal(status, refusal ? 1 : 0, stderr.toString());
    assert.equal(stdout.at(-1), 10);
    const reply = stdout.subarray(0, -1);
    if (refusal) assert.equal(reply.toString(), "refuse " + refusal);
    else {
      assert(!reply.includes(10) && !reply.includes(0));
      assert.equal(fieldsOf(parse(reply.toString()))["counted"], 2);
    }
    return [...reply];
  };
  const expectedReplies = [
    oracle(valid),
    oracle(wrongTotal, "tally.combine"),
    oracle(valid.subarray(0, -1), "invalid-wire"),
  ];
  const report = fieldsOf(parse(Buffer.from(item(expectedReplies, 0)).toString()));
  const agreed = "agreed " + textOf(report["root"]) + " " + String(report["size"]);
  const districtCases: [Buffer, string | undefined][] = [
    [districts.valid, undefined],
    [districts.reordered, undefined],
    ...districts.refusals.map(([, bytes, reason]): [Buffer, string] => [bytes, reason]),
  ];
  for (const [input, reason] of districtCases)
    expectedReplies.push(oracle(input, reason, districts.pin, districts.election));
  const results = await page.evaluate(
    async (data) => {
      const bytes = (key: Exclude<keyof typeof data, "districtCases">) =>
        Uint8Array.from(atob(data[key]), (c) => c.charCodeAt(0));
      const binary = bytes("wasm");
      const direct = await SafeVoteFormat2.createFormat2(binary);
      const worker = await Format2Worker.createFormat2Worker(binary, data.thread, {
        timeoutMs: 120000,
      });
      const pin = bytes("pin"),
        code = bytes("code");
      const input = bytes("valid"),
        wrong = bytes("wrong");
      const limit = 16 * 1024 * 1024;
      const large = new Uint8Array(limit + 1);
      const answers: number[][][] = [];
      const elapsed: number[] = [];
      try {
        for (const client of [direct, worker]) {
          for (const [d, e, evidence] of [
            [pin.slice(1), code, input],
            [pin, new Uint8Array(33), input],
            [pin, code, large],
          ] as const) {
            try {
              await client.verifyTally("test", d, e, evidence);
              throw Error("accepted invalid tally input");
            } catch (error) {
              if (!(error instanceof RangeError) || error.message !== "invalid-format2-input")
                throw error;
            }
          }
          for (const [mode, d, e, evidence, reason] of [
            ["test", pin, code, large.subarray(0, limit), "invalid-wire"],
            ["test", code, code, input, "row.body-digest"],
            ["test", pin, pin, input, "lock.code"],
            ["live", pin, code, input, "definition.invalid"],
          ] as const) {
            const reply = await client.verifyTally(mode, d, e, evidence);
            if (new TextDecoder().decode(reply) !== "refuse " + reason)
              throw Error("expected tally refusal " + reason);
          }
          const replies: Uint8Array[] = [];
          for (const evidence of [input, wrong, input.subarray(0, -1)]) {
            const start = performance.now();
            const request = client.verifyTally("test", pin, code, evidence);
            if (request instanceof Promise !== (client === worker))
              throw Error("unexpected tally dispatch");
            const result = await request;
            if (evidence === input) elapsed.push(Math.round(performance.now() - start));
            if (!(result instanceof Uint8Array)) throw Error("expected raw tally reply");
            replies.push(result);
          }
          const districtPin = bytes("districtPin");
          const districtCode = bytes("districtCode");
          const packets = data.districtCases.map((packet) =>
            Uint8Array.from(atob(packet), (c) => c.charCodeAt(0)),
          );
          for (const packet of packets)
            replies.push(await client.verifyTally("test", districtPin, districtCode, packet));

          // A refusal must identify an invalid view before comparing the signed logs.
          const [one, reordered] = packets;
          if (!one || !reordered) throw Error("missing district views");
          const zero = new Uint8Array();
          for (const [d, e, left, right] of [
            [pin.slice(1), code, input, input],
            [pin, new Uint8Array(33), input, input],
            [pin, code, zero, input],
            [pin, code, input, zero],
            [pin, code, large, input],
            [pin, code, input, large],
          ] as const) {
            try {
              await client.verifyAgreement("test", d, e, left, right);
              throw Error("accepted invalid agreement input");
            } catch (error) {
              if (!(error instanceof RangeError) || error.message !== "invalid-format2-input")
                throw error;
            }
          }
          const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
          const copy = input.slice();
          const pending = client.verifyAgreement("test", pin, code, input, copy);
          copy.fill(0);
          const same = await pending;
          for (const [d, e, left, right, reason] of [
            [pin, code, input.subarray(1), input, "invalid-wire"],
            [pin, code, input, wrong, "tally.combine"],
            [pin, code, input, bytes("empty"), "log.canvass-conflict"],
            [districtPin, districtCode, one, bytes("alternateVoting"), "log.voting-conflict"],
            [districtPin, districtCode, one, reordered, "log.tally-conflict"],
          ] as const) {
            const reply =
              client === direct
                ? direct.verifyAgreement("test", d, e, left, right)
                : await worker.verifyAgreement("test", d, e, right, left);
            if (decoder.decode(reply) !== "refuse " + reason)
              throw Error("expected agreement refusal " + reason);
          }
          if (decoder.decode(same) !== data.agreed)
            throw Error("agreement differs from native tally");
          // Subsequent calls must not overwrite an earlier caller-owned reply.
          answers.push(replies.map((reply) => Array.from(reply)));
        }
        return { answers, elapsed };
      } finally {
        worker.close();
      }
    },
    {
      wasm,
      thread,
      pin: Buffer.from(definition, "hex").toString("base64"),
      code: Buffer.from(election, "hex").toString("base64"),
      valid: valid.toString("base64"),
      wrong: wrongTotal.toString("base64"),
      empty: empty.toString("base64"),
      alternateVoting: districts.alternateVoting.toString("base64"),
      agreed,
      districtPin: Buffer.from(districts.pin, "hex").toString("base64"),
      districtCode: Buffer.from(districts.election, "hex").toString("base64"),
      districtCases: districtCases.map(([input]) => input.toString("base64")),
    },
  );
  assert.deepEqual(results.answers, [expectedReplies, expectedReplies]);
  console.log(chosenEngine() + ": two-voter signed tally in ms (direct, worker)", results.elapsed);
}

const example = "86617801005820" + "11".repeat(32) + "5820" + "22".repeat(32) + "80";
const entries = [example, example.slice(0, -2), example + "00", "80", "00".repeat(65536)].map(
  (hex) => "log-entry 16 65536 " + hex,
);
const native = [...expected, ...askLean(entries)];
const inputs = [...requests, ...entries].map((line) => {
  const [entry, depth, size, hex = ""] = line.split(" ");
  assert(
    entry === "item" ||
      entry === "prefix" ||
      entry === "token" ||
      entry === "text" ||
      entry === "log-entry",
  );
  return { entry, depth: Number(depth), size: Number(size), bytes: [...unhex(hex)] } as const;
});

const proofs = vectors.filter((vector) => {
  const r = vector["request"];
  return Array.isArray(r) && (r[0] === "inclusion-verify" || r[0] === "consistency-verify");
});
assert(proofs.length >= 206);
const hash = (value: unknown): number[] => [...unhex(textOf(value))];
const cases = proofs.map((vector) => {
  const [op, a, b, first, left, right] = itemsOf(vector["request"]);
  const inclusion = op === "inclusion-verify";
  return {
    inclusion,
    a: Number(textOf(a)),
    b: Number(textOf(b)),
    first: hash(first),
    second: hash(inclusion ? right : left),
    path: itemsOf(inclusion ? left : right).map(hash),
  };
});
const wasm = suiteBinary("format2");
async function bundle(file: string, globalName: string): Promise<string> {
  const result = await build({
    entryPoints: ["wasm/" + file + ".ts"],
    bundle: true,
    format: "iife",
    globalName,
    target: "es2022",
    write: false,
  });
  return item(result.outputFiles, 0).text;
}
const thread = await bundle("format2-thread", "Format2Thread");
const browser = await launchBrowser(process.env["CHROMIUM"]);
try {
  const context = await browser.newContext({ offline: true });
  const traffic: string[] = [];
  context.on("request", (request) => traffic.push(request.url()));
  const page = await context.newPage();
  await page.addScriptTag({ content: await bundle("format2", "SafeVoteFormat2") });
  await page.addScriptTag({ content: await bundle("format2-worker", "Format2Worker") });
  await testWorkerLifecycle(page, wasm, thread);
  await testLogEntry(page, wasm, thread);
  await testReview(page, wasm, thread);
  console.log(chosenEngine() + ": checked witness windows and signed source deliveries.");
  await testAgreementReport(page, wasm, thread);
  console.log(chosenEngine() + ": checked signed checkpoint times from each source.");
  await testAmendedAgreement(page, wasm, thread);
  console.log(chosenEngine() + ": verified agreement and disagreement of amended tally views.");
  await testAmendedTally(page, wasm, thread);
  console.log(chosenEngine() + ": verified amended tallies and rejected voided contributions.");
  await testAmendedCanvass(page, wasm, thread);
  console.log(chosenEngine() + ": verified witnessed closes and amended canvass selections.");
  await testPending(page, wasm, thread);
  console.log(chosenEngine() + ": checked saved ballots against witnessed admission histories.");
  await testOpening(page, wasm, thread);
  console.log(chosenEngine() + ": verified witnessed opening statements and zero reports.");
  await testAdmissions(page, wasm, thread);
  console.log(chosenEngine() + ": verified amended multi-voter admission reports and refusals.");
  await testDefinition(page, wasm, thread);
  console.log(chosenEngine() + ": verified signed definition changes and the amended ballot.");
  await testTally(page, wasm, thread);
  console.log(
    chosenEngine() +
      ": verified tally replies and distinguished voting, canvass and count-row conflicts.",
  );
  await testViews(page, wasm, thread);
  console.log(chosenEngine() + ": verified signed extensions and refused a fork and rollback.");
  await testCheckpoints(page, wasm, thread);
  await testRecorded(page, wasm, thread);
  await testRevision(page, wasm, thread);
  console.log(
    chosenEngine() + ": verified both revisions, tracker checks and earlier part refusal.",
  );
  const answers = await page.evaluate(
    async ({ wasm: encoded, inputs: encoding, cases: checks, thread: source }) => {
      const { createFormat2 } = SafeVoteFormat2;
      const binary = Uint8Array.from(atob(encoded), (c) => c.charCodeAt(0));
      const verifier = await createFormat2(binary);
      try {
        await createFormat2(Uint8Array.of(0, 97, 115, 109, 1, 0, 0, 0));
        throw Error("accepted empty module");
      } catch (error) {
        if (!(error instanceof Error) || error.message !== "wasm-abi") throw error;
      }
      function invalid(args: unknown[]): void {
        try {
          Reflect.apply(verifier.check, verifier, args);
          throw Error("accepted unsupported operation or bounds");
        } catch (error) {
          if (!(error instanceof RangeError) || error.message !== "invalid-format2-input")
            throw error;
        }
      }
      const limits = { depth: 16, size: 65536 };
      const value = Uint8Array.of(0);
      invalid(["row", limits, value]);
      invalid(["__proto__", limits, value]);
      invalid(["item", limits, new Uint8Array(1048577)]);
      invalid(["item", limits, [0]]);
      for (const depth of [-1, 0.5, 65, NaN, Infinity])
        invalid(["item", { ...limits, depth }, value]);
      for (const size of [-1, 0.5, 1048577, NaN, Infinity])
        invalid(["item", { ...limits, size }, value]);
      const h = new Uint8Array(32);
      if (
        verifier.verifyInclusion(
          0,
          1,
          h,
          Array.from({ length: 65 }, () => new Uint8Array(32)),
          h,
        ) ||
        verifier.verifyInclusion(0, 1, h, [], h.slice(1)) ||
        verifier.verifyConsistency(0.5, 0.5, h, h, []) ||
        verifier.verifyConsistency(2 ** 53, 2 ** 53, h, h, [])
      )
        throw Error("invalid proof accepted");
      const worker = await Format2Worker.createFormat2Worker(binary, source);
      try {
        const results: string[] = [],
          decisions: boolean[] = [];
        const digits = "0123456789abcdef";
        function render(result: Client.Check): string {
          if (!result.ok) return "refuse " + result.error;
          const leaf = result.leaf
            ? " " +
              Array.from(result.leaf, (c) => digits.charAt(c >>> 4) + digits.charAt(c & 15)).join(
                "",
              )
            : "";
          return "accept " + result.consumed + leaf;
        }
        for (const { entry, depth, size, bytes } of encoding) {
          const input = Uint8Array.from(bytes);
          const direct = render(verifier.check(entry, { depth, size }, input));
          const background = render(await worker.check(entry, { depth, size }, input));
          if (direct !== background) throw Error("worker encoding mismatch " + results.length);
          results.push(background);
        }
        for (const { inclusion, a, b, first, second, path } of checks) {
          const x = Uint8Array.from(first),
            y = Uint8Array.from(second);
          const hashes = path.map((bytes) => Uint8Array.from(bytes));
          const direct = inclusion
            ? verifier.verifyInclusion(a, b, x, hashes, y)
            : verifier.verifyConsistency(a, b, x, y, hashes);
          const background = inclusion
            ? await worker.verifyInclusion(a, b, x, hashes, y)
            : await worker.verifyConsistency(a, b, x, y, hashes);
          if (direct !== background) throw Error("worker proof mismatch " + decisions.length);
          decisions.push(background);
        }
        return { checks: results, decisions };
      } finally {
        worker.close();
      }
    },
    { wasm, inputs, cases, thread },
  );
  assert.equal(answers.checks.length, native.length);
  for (const [i, answer] of native.entries()) {
    const parts = answer.split(" ");
    assert(parts[0] === "accept" || parts[0] === "refuse");
    const count = parts[0] === "accept" && item(inputs, i).entry === "log-entry" ? 3 : 2;
    assert.equal(item(answers.checks, i), parts.slice(0, count).join(" "), "encoding " + i);
  }
  assert.equal(answers.decisions.length, proofs.length);
  for (const [i, vector] of proofs.entries()) {
    const reply = fieldsOf(vector["reply"]);
    const accept = reply["ok"] === true && fieldsOf(reply["result"])["accept"];
    assert.equal(item(answers.decisions, i), accept, textOf(vector["name"]));
  }
  // Only the local worker bundles may load. Any network or file request fails.
  assert.deepEqual(
    traffic.filter((url) => !url.startsWith("blob:null/")),
    [],
  );
  console.log(
    chosenEngine() +
      ": offline direct and worker APIs match native Lean on " +
      inputs.length +
      " encoding and entry checks, " +
      proofs.length +
      " Merkle decisions",
  );
} finally {
  await browser.close();
}
