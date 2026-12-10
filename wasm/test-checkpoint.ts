// Sign only in the Node test harness. The page gets the public inputs alone.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as log from "../tests/reference/log.ts";
import { chosenEngine, type Page } from "../tests/browser.ts";
import { fieldsOf, item, itemsOf, textOf } from "../tests/helpers.ts";
import { hex, unhex } from "../tests/log/answer.ts";
import { makeComposite } from "../tests/log/checkpoint.ts";
import { testReceipts } from "./test-receipt.ts";
import { leanReplies } from "../tests/log/lean.ts";
import type { CheckpointResult, CheckpointTrust } from "./format2.ts";

const utf8 = (text: string): log.Bytes => new TextEncoder().encode(text);
const origin = "log.example/wasm";
const opaque = Uint8Array.of(0); // Canonical CBOR, but not a six-field log entry.
const root = log.leafHash(opaque);
const head = log.printCheckpoint({ origin, size: 1, root, extensions: [] });
const time = 1796083200;
const intake = makeComposite(head, time, origin);
const first = makeComposite(head, time, "witness.example/one");
const second = makeComposite(head, time, "witness.example/two");
const policy = {
  origin: utf8(origin),
  intake: unhex(intake.pk),
  threshold: 1,
  witnesses: [first, second].map((w) => ({ name: utf8(w.line.name), key: unhex(w.pk) })),
};
const signed = (...lines: log.NoteLine[]): log.Bytes => log.printNote({ text: head, lines });
function change(line: log.NoteLine, offset: number): log.NoteLine {
  const signature = line.signature.slice();
  signature[offset] = (signature[offset] ?? 0) ^ 1;
  return { ...line, signature };
}
const valid = signed(intake.line, second.line);
const cases = [
  { trust: policy, note: valid, expected: "ok" },
  {
    trust: { ...policy, threshold: 2 },
    note: signed(intake.line, second.line, first.line),
    expected: "ok",
  },
  { trust: { ...policy, threshold: 2 }, note: valid, expected: "log.cosignature" },
  { trust: policy, note: signed(intake.line), expected: "log.cosignature" },
  { trust: policy, note: signed(change(intake.line, 8), second.line), expected: "log.signature" },
  {
    trust: policy,
    note: signed(intake.line, first.line, change(second.line, second.line.signature.length - 1)),
    expected: "log.signature",
  },
  { trust: policy, note: signed(intake.line, second.line, second.line), expected: "log.signature" },
  { trust: { ...policy, threshold: 0 }, note: valid, expected: "definition.invalid" },
  { trust: { ...policy, intake: unhex(first.pk) }, note: valid, expected: "definition.invalid" },
  {
    trust: { ...policy, origin: utf8("foreign.example/log") },
    note: valid,
    expected: "log.origin",
  },
  { trust: policy, note: valid.slice(0, -1), expected: "log.checkpoint" },
];

export async function testCheckpoints(page: Page, wasm: string, thread: string): Promise<void> {
  const native = await leanReplies(
    cases.map(({ trust, note }) => [
      "checkpoint-sv2",
      [
        hex(trust.origin),
        hex(trust.intake),
        trust.witnesses.map((w) => [hex(w.name), hex(w.key)]),
        String(trust.threshold),
      ],
      hex(note),
    ]),
  );
  const inputs = cases.map(({ trust, note }) => ({
    origin: [...trust.origin],
    intake: [...trust.intake],
    threshold: trust.threshold,
    witnesses: trust.witnesses.map((w) => ({ name: [...w.name], key: [...w.key] })),
    note: [...note],
  }));
  // The same lock, replacement and recorded ballot as the compiled Lean test.
  const fixture = readFileSync("tests/fixtures/lock.txt", "utf8").trim().split(/\r?\n/);
  assert.equal(fixture.length, 9);
  await testReceipts(page, wasm, thread, fixture, { trust: policy, entry: opaque, note: valid });
  const answers = await page.evaluate(
    async ({ requests, encoded, source, recording }) => {
      const binary = Uint8Array.from(atob(encoded), (c) => c.charCodeAt(0));
      const direct = await SafeVoteFormat2.createFormat2(binary);
      const worker = await Format2Worker.createFormat2Worker(binary, source);
      const results = [];
      try {
        const invalid: CheckpointTrust = {
          origin: new Uint8Array(),
          intake: new Uint8Array(),
          threshold: 1,
          witnesses: [],
        };
        for (const client of [direct, worker]) {
          for (const [trust, note] of [
            [invalid, new Uint8Array(1048577)],
            [{ ...invalid, threshold: 1.5 }, new Uint8Array()],
            [{ ...invalid, origin: new Uint8Array(256) }, new Uint8Array()],
            [{ ...invalid, intake: new Uint8Array(4097) }, new Uint8Array()],
            [
              {
                ...invalid,
                witnesses: Array.from({ length: 257 }, () => ({
                  name: new Uint8Array(),
                  key: new Uint8Array(),
                })),
              },
              new Uint8Array(),
            ],
          ] as const) {
            try {
              await client.verifyCheckpoint(trust, note);
              throw Error("unbounded checkpoint command");
            } catch (error) {
              if (!(error instanceof RangeError) || error.message !== "invalid-format2-input")
                throw error;
            }
          }
        }
        // A faulty worker cannot report duplicate, unordered, unknown or too
        // few cosigners as a successful quorum, even on a well-formed message.
        for (const indices of [[0, 0], [1, 0], [0, 2], [0]]) {
          const bad = await Format2Worker.createFormat2Worker(
            binary,
            `onmessage = ({data}) => postMessage({id:data.id,value: data.job.kind === 'init' ?
              'ready' : {ok:true,size:1,root:new Uint8Array(32),cosigners:${JSON.stringify(indices)}}})`,
          );
          try {
            const mock = { name: new Uint8Array(), key: new Uint8Array() };
            await bad.verifyCheckpoint(
              { ...invalid, threshold: 2, witnesses: [mock, mock] },
              new Uint8Array(),
            );
            throw Error("malformed checkpoint reply accepted");
          } catch (error) {
            if (!(error instanceof Error) || error.message !== "wasm-reply") throw error;
          } finally {
            bad.close();
          }
        }
        const render = (result: CheckpointResult) => {
          if (!result.ok) return result.error;
          if (result.root.length !== 32) throw Error("invalid root in case " + results.length);
          return { size: result.size, root: [...result.root], cosigners: result.cosigners };
        };
        for (const request of requests) {
          const trust = {
            origin: Uint8Array.from(request.origin),
            intake: Uint8Array.from(request.intake),
            witnesses: request.witnesses.map((w) => ({
              name: Uint8Array.from(w.name),
              key: Uint8Array.from(w.key),
            })),
            threshold: request.threshold,
          };
          const note = Uint8Array.from(request.note);
          const start = performance.now();
          const a = direct.verifyCheckpoint(trust, note);
          const split = performance.now();
          const b = await worker.verifyCheckpoint(trust, note);
          const end = performance.now();
          results.push({
            direct: render(a),
            worker: render(b),
            directMs: split - start,
            workerMs: end - split,
          });
        }
        const bytes = (key: keyof typeof recording) =>
          Uint8Array.from(atob(recording[key]), (c) => c.charCodeAt(0));
        const config = {
          origin: new TextEncoder().encode("log.example/lock"),
          intake: bytes("intake"),
          threshold: 1,
          witnesses: [
            {
              name: new TextEncoder().encode("witness.example/review"),
              key: bytes("witness"),
            },
          ],
        };
        for (const client of [direct, worker]) {
          const before = await client.verifyCheckpoint(config, bytes("before"));
          const after = await client.verifyCheckpoint(config, bytes("after"));
          const entry = await client.check(
            "log-entry",
            { depth: 16, size: 65535 },
            bytes("ballot"),
          );
          if (
            !before.ok ||
            !after.ok ||
            !entry.ok ||
            !entry.leaf ||
            before.size !== 2 ||
            after.size !== 3
          )
            throw Error("recorded ballot fixture refused");
          if (
            !(await client.verifyConsistency(before.size, after.size, before.root, after.root, [
              entry.leaf,
            ])) ||
            !(await client.verifyInclusion(2, after.size, entry.leaf, [before.root], after.root)) ||
            (await client.verifyInclusion(1, after.size, entry.leaf, [before.root], after.root))
          )
            throw Error("recorded ballot proof mismatch");
        }
        return results;
      } finally {
        worker.close();
      }
    },
    {
      requests: inputs,
      encoded: wasm,
      source: thread,
      recording: {
        intake: item(fixture, 4),
        witness: item(fixture, 5),
        before: item(fixture, 6),
        after: item(fixture, 7),
        ballot: item(fixture, 8),
      },
    },
  );
  assert.equal(answers.length, cases.length);
  for (const [i, reply] of native.entries()) {
    const actual = item(answers, i);
    assert.equal(reply.ok ? "ok" : reply.error, item(cases, i).expected);
    assert.deepEqual(actual.worker, actual.direct, "worker checkpoint " + i);
    if (reply.ok) {
      const result = fieldsOf(reply.result);
      const checkpoint = fieldsOf(result["checkpoint"]);
      assert.deepEqual(actual.direct, {
        size: Number(textOf(checkpoint["size"])),
        root: [...unhex(textOf(checkpoint["root"]))],
        cosigners: itemsOf(result["cosigners"]).map((value) => Number(textOf(value))),
      });
    } else assert.equal(actual.direct, reply.error, "checkpoint " + i);
  }
  const sample = item(answers, 0);
  console.log(
    chosenEngine() +
      ": " +
      answers.length +
      " signed checkpoint cases match native Lean. First valid note after initialization, direct " +
      sample.directMs.toFixed(1) +
      " ms, worker " +
      sample.workerMs.toFixed(1) +
      " ms.",
  );
}
