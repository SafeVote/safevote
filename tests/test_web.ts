/* Cross-check real browser-format transcripts with the native Lean executable. */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
const root = path.resolve(import.meta.dirname, "..");
import "../ui/web/example.ts";
import "../ui/web/verifier.ts";
import "../ui/web/practice.ts";
import type { DeskRequest } from "../ui/web/practice.ts";

function lean(request: unknown) {
  const p = spawnSync(path.join(root, ".lake/build/bin/safevote"), [], {
    input: JSON.stringify(request),
    encoding: "utf8",
  });
  return JSON.parse(p.stdout);
}
async function compare(request: unknown, ok: boolean) {
  const browser = await SafeVoteWeb.evaluate(request);
  const native = lean(request);
  assert.equal(browser.ok, ok);
  assert.equal(native.ok, ok);
  if (ok) assert.deepEqual(browser.result, native.result);
}
async function main() {
  for (const op of ["receipt", "result", "private-audit", "prefix"]) {
    const request = JSON.parse(
      fs.readFileSync(path.join(root, "examples/remote-v1", "remote-" + op + ".json"), "utf8"),
    );
    await compare(request, true);
    request[2][0] = "00".repeat(32);
    await compare(request, false);
  }
  const receipt = [
    "safevote-1",
    "remote-receipt",
    SafeVoteExample.trust,
    structuredClone(SafeVoteExample.receipt),
  ];
  const pathNodes = receipt[3][2][1];
  assert.ok(Array.isArray(pathNodes));
  pathNodes.reverse();
  await compare(receipt, false);
  const tally = [
    "safevote-1",
    "remote-result",
    SafeVoteExample.trust,
    structuredClone(SafeVoteExample.result),
  ];
  const signatures = tally[3][2];
  assert.ok(Array.isArray(signatures));
  signatures[2] = signatures[0];
  await compare(tally, false);
  const inputScalar = SafeVoteWeb.scalar(0xabcdefn);
  await compare(
    [
      "safevote-1",
      "remote-prepare",
      SafeVoteExample.trust,
      ["no", inputScalar, inputScalar, [inputScalar, inputScalar]],
    ],
    true,
  );
  await compare(
    [
      "safevote-1",
      "remote-prepare",
      SafeVoteExample.trust,
      ["no", inputScalar.toUpperCase(), inputScalar, [inputScalar, inputScalar]],
    ],
    false,
  );
  for (const nativeBridge of [false, true]) {
    if (nativeBridge)
      globalThis.webkit = {
        messageHandlers: {
          safeVote: {
            postMessage: async (s) => JSON.stringify(lean(JSON.parse(s))),
          },
        },
      };
    const p = await SafeVoteDesk.Practice.create();
    await p.prepare("yes");
    await p.challenge();
    await assert.rejects(p.cast(), /prepare-again/);
    await p.prepare("yes");
    const [a, b] = await Promise.all([p.cast(), p.cast()]);
    assert.deepEqual(a, b);
    assert.equal(p.receipts.length, 1);
    await compare(a, true);
    await p.prepare("no");
    await p.cast();
    const emptyClose = await p.checkpoint("close", []);
    const emptyHistory = p.request("remote-prefix", [emptyClose.wire, emptyClose.wire, []]);
    assert.equal(
      (await SafeVoteDesk.updateReceipt(a, emptyHistory)).verified.status,
      "outside-close",
    );
    const swapped = p.entries.slice().reverse();
    const forkClose = await p.checkpoint("close", swapped);
    const forkHistory = p.request("remote-prefix", [
      forkClose.wire,
      forkClose.wire,
      swapped.map(SafeVoteWeb.hex),
    ]);
    assert.equal(
      (await SafeVoteDesk.updateReceipt(a, forkHistory)).verified.status,
      "slot-conflict",
    );
    const requests = await Promise.all([p.close(), p.close()]);
    assert.deepEqual(requests[0], requests[1]);
    await compare(requests[0], true);
    assert.equal(lean(requests[0]).result.no, 1);
    const final = await p.currentReceipt();
    assert.equal(lean(final).result.status, "in-close");
    const history = p.closingHistory();
    await compare(history, true);
    const updated = await SafeVoteDesk.updateReceipt(a, history);
    assert.equal(updated.verified.status, "in-close");
    assert.equal(updated.verified.position, 0);
    assert.deepEqual(updated.req[3][0], a[3][0]);
    await compare(updated.req, true);
    const exampleReceipt: DeskRequest<"remote-receipt"> = [
      "safevote-1",
      "remote-receipt",
      [String(SafeVoteExample.trust[0]), SafeVoteExample.trust[1]],
      SafeVoteExample.receipt,
    ];
    await assert.rejects(
      SafeVoteDesk.updateReceipt(exampleReceipt, history),
      /election-pin-mismatch/,
    );
    const changed = structuredClone(history);
    changed[3][2].reverse();
    await assert.rejects(SafeVoteDesk.updateReceipt(a, changed), /inconsistent-history/);
    await assert.rejects(p.prepare("yes"), /practice-closed/);
    delete globalThis.webkit;
  }
  const interrupted = await SafeVoteDesk.Practice.create();
  let failedOperation = "remote-receipt";
  globalThis.webkit = {
    messageHandlers: {
      safeVote: {
        postMessage: async (text) => {
          const req = JSON.parse(text);
          if (req[1] === failedOperation) {
            failedOperation = null;
            throw new Error("interrupted");
          }
          return JSON.stringify(lean(req));
        },
      },
    },
  };
  await interrupted.prepare("yes");
  await assert.rejects(interrupted.cast(), /interrupted/);
  const signedReceipt = await interrupted.currentReceipt();
  assert.deepEqual(await interrupted.cast(), signedReceipt);
  assert.equal(interrupted.receipts.length, 1);
  failedOperation = "remote-result";
  await assert.rejects(interrupted.close(), /interrupted/);
  const signedResult = interrupted.resultRequest;
  await assert.rejects(interrupted.prepare("no"), /practice-closed/);
  assert.deepEqual(await interrupted.close(), signedResult);
  delete globalThis.webkit;
  console.log(
    "Browser and Lean agreed on public and private fixtures, failures, and live cast/revote/close sessions.",
  );
}
main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
