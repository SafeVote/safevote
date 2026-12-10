// Public fixture shared with tests/RollAmendment.lean. Compare the browser
// operation with the native canonical-entry reader followed by receipt-sv2.
import assert from "node:assert/strict";
import * as log from "../tests/reference/log.ts";
import { chosenEngine, type Page } from "../tests/browser.ts";
import { askLean } from "../tests/cbor/lines.ts";
import { fieldsOf, item, itemsOf, textOf } from "../tests/helpers.ts";
import { hex } from "../tests/log/answer.ts";
import { leanReplies } from "../tests/log/lean.ts";
import type { CheckpointTrust, ReceiptResult } from "./format2.ts";

const base64 = (raw: Uint8Array): string => Buffer.from(raw).toString("base64");

type Evidence = { trust: CheckpointTrust; entry: Uint8Array; note: Uint8Array };
function changed(input: Uint8Array): log.Bytes {
  const bytes = new Uint8Array(input);
  bytes[bytes.length - 1] = (bytes.at(-1) ?? 0) ^ 1;
  return bytes;
}
export async function testReceipts(
  page: Page,
  wasm: string,
  thread: string,
  fixture: string[],
  opaque: Evidence,
): Promise<void> {
  const bytes = (i: number): log.Bytes => new Uint8Array(Buffer.from(item(fixture, i), "base64"));
  const trust: CheckpointTrust = {
    origin: new TextEncoder().encode("log.example/lock"),
    intake: bytes(4),
    witnesses: [{ name: new TextEncoder().encode("witness.example/review"), key: bytes(5) }],
    threshold: 1,
  };
  const before = bytes(6),
    note = bytes(7),
    entry = bytes(8);
  const sibling = log.readCheckpoint(log.readNote(before).text).root;
  const recorded = { trust, entry, index: 2, path: [sibling], note };
  const signed = log.readNote(note);
  const damaged = log.printNote({
    ...signed,
    lines: signed.lines.map((line) => ({
      name: line.name,
      id: line.id,
      signature: changed(line.signature),
    })),
  });
  const cases = [
    { ...recorded, expected: "ok" },
    { ...recorded, entry: changed(entry), expected: "log.inclusion" },
    { ...recorded, index: 1, expected: "log.inclusion" },
    { ...recorded, index: Number.MAX_SAFE_INTEGER, expected: "log.inclusion" },
    { ...recorded, path: [changed(sibling)], expected: "log.inclusion" },
    { ...recorded, path: [], expected: "log.inclusion" },
    { ...recorded, note: before, expected: "log.inclusion" },
    { ...recorded, note: damaged, expected: "log.signature" },
    { ...recorded, trust: { ...trust, threshold: 0 }, expected: "definition.invalid" },
    { ...recorded, entry: entry.slice(0, -1), expected: "encoding.truncated" },
    { ...recorded, entry: Uint8Array.of(...entry, 0), expected: "encoding.trailing" },
    { ...recorded, entry: new Uint8Array(65536), expected: "row.oversize" },
    { ...opaque, index: 0, path: [], expected: "encoding.shape" },
  ];
  const codec = askLean(cases.map((c) => "log-entry 16 65535 " + hex(c.entry)));
  const native = await leanReplies(
    cases.map((c) => [
      "receipt-sv2",
      [
        hex(c.trust.origin),
        hex(c.trust.intake),
        c.trust.witnesses.map((w) => [hex(w.name), hex(w.key)]),
        String(c.trust.threshold),
      ],
      hex(c.entry),
      String(c.index),
      c.path.map(hex),
      hex(c.note),
    ]),
  );
  // The generic receipt really authenticates the opaque bytes. The browser
  // operation must still refuse them at the canonical log-entry boundary.
  assert.equal(native.at(-1)?.ok, true);
  const inputs = cases.map((c) => ({
    origin: base64(c.trust.origin),
    intake: base64(c.trust.intake),
    threshold: c.trust.threshold,
    witnesses: c.trust.witnesses.map((w) => ({ name: base64(w.name), key: base64(w.key) })),
    entry: base64(c.entry),
    index: c.index,
    path: c.path.map(base64),
    note: base64(c.note),
  }));
  const answers = await page.evaluate(
    async ({ encoded, source, requests }) => {
      const unbase64 = window.atob.bind(window);
      const decode = (text: string) => Uint8Array.from(unbase64(text), (c) => c.charCodeAt(0));
      const binary = decode(encoded);
      const direct = await SafeVoteFormat2.createFormat2(binary);
      const worker = await Format2Worker.createFormat2Worker(binary, source);
      const results = [];
      try {
        const empty = new Uint8Array();
        const mock = {
          origin: empty,
          intake: empty,
          witnesses: [{ name: empty, key: empty }],
          threshold: 1,
        };
        for (const client of [direct, worker]) {
          for (const [data, position, steps] of [
            [empty, -1, []],
            [empty, 0.5, []],
            [empty, 2 ** 53, []],
            [new Uint8Array(1048577), 0, []],
            [empty, 0, [new Uint8Array(31)]],
            [empty, 0, Array.from({ length: 65 }, () => new Uint8Array(32))],
          ] as const) {
            try {
              await client.verifyReceipt(mock, data, position, steps, empty);
              throw Error("unbounded receipt input");
            } catch (error) {
              if (!(error instanceof RangeError) || error.message !== "invalid-format2-input")
                throw error;
            }
          }
        }
        // A valid-looking checkpoint alone, a different index or a short leaf
        // cannot stand in for a receipt from a worker.
        for (const extra of [
          "",
          ",index:1,leaf:new Uint8Array(32)",
          ",index:0,leaf:new Uint8Array(31)",
        ]) {
          const bad = await Format2Worker.createFormat2Worker(
            binary,
            `onmessage=({data})=>postMessage({id:data.id,value:data.job.kind==='init'?'ready':
              {ok:true,size:2,root:new Uint8Array(32),cosigners:[0]${extra}}})`,
          );
          try {
            await bad.verifyReceipt(mock, empty, 0, [], empty);
            throw Error("malformed receipt reply accepted");
          } catch (error) {
            if (!(error instanceof Error) || error.message !== "wasm-reply") throw error;
          } finally {
            bad.close();
          }
        }
        for (const request of requests) {
          const pins = {
            origin: decode(request.origin),
            intake: decode(request.intake),
            witnesses: request.witnesses.map((w) => ({ name: decode(w.name), key: decode(w.key) })),
            threshold: request.threshold,
          };
          const raw = decode(request.entry),
            proof = request.path.map(decode),
            checkpoint = decode(request.note);
          const a = direct.verifyReceipt(pins, raw, request.index, proof, checkpoint);
          const b = await worker.verifyReceipt(pins, raw, request.index, proof, checkpoint);
          const render = (value: ReceiptResult) => {
            if (!value.ok) return value.error;
            if (value.index !== request.index) throw Error("index not bound to request");
            return {
              size: value.size,
              root: [...value.root],
              leaf: [...value.leaf],
              cosigners: value.cosigners,
            };
          };
          results.push({ direct: render(a), worker: render(b) });
        }
        return results;
      } finally {
        worker.close();
      }
    },
    { encoded: wasm, source: thread, requests: inputs },
  );
  assert.equal(answers.length, cases.length);
  for (const [i, response] of native.entries()) {
    const actual = item(answers, i);
    assert.deepEqual(actual.direct, actual.worker, "worker receipt " + i);
    const [status, code, leaf] = item(codec, i).split(" ");
    const expected = item(cases, i).expected;
    if (status === "refuse") {
      assert.equal(code, expected);
      assert.equal(actual.direct, code, "entry " + i);
    } else if (!response.ok) {
      assert.equal(response.error, expected);
      assert.equal(actual.direct, response.error, "receipt " + i);
    } else {
      assert.equal(status, "accept");
      assert(leaf);
      assert.equal(item(cases, i).expected, "ok");
      const result = fieldsOf(response.result);
      const cp = fieldsOf(result["checkpoint"]);
      assert.deepEqual(actual.direct, {
        size: Number(textOf(cp["size"])),
        root: [...Buffer.from(textOf(cp["root"]), "hex")],
        leaf: [...Buffer.from(leaf, "hex")],
        cosigners: itemsOf(result["cosigners"]).map((v) => Number(textOf(v))),
      });
    }
  }
  console.log(
    chosenEngine() +
      ": " +
      cases.length +
      " recorded-entry receipt checks match native Lean, including an authenticated opaque leaf refusal.",
  );
}
