// Replay real SQLite vault claims and encrypted retry writes. The envelope,
// signature, network and verified receipt are symbolic. A restart drops
// volatile handles and reopens the existing slot with the original assignment.
import assert from "node:assert/strict";
import { hash } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { consumeVault, createVault, readVault } from "../../remote/format2/device-vault.ts";
import { privateAssignment } from "../../scripts/dev/assignment.ts";
import { openHolderAssignment } from "../../scripts/dev/holder-retry.ts";
import { item } from "../../tests/helpers.ts";
import type { Pending, Retry } from "../../ui/format2-voter/retry.ts";
import { trace } from "./trace.ts";

const envelope = Buffer.of(0, 17, 255);
const spent = /^Error: device-vault-spent$/;
const integer = (n: number) => ({ "#bigint": String(n) });
function packet(n: number): Pending {
  return {
    head: { size: 7, root: "ab".repeat(32) },
    tracker: new Uint8Array(32).fill(n),
    submission: new Uint8Array(120).fill(n + 1),
  };
}
const a = packet(1),
  b = packet(2);
type Opener = "A" | "B";
function job(value: Buffer | string) {
  return typeof value === "string" ? value : "open";
}

async function replay(dir: string, name: string) {
  const states = trace(dir, "voter-signing", "voterSigning", name);
  const folder = mkdtempSync(join(dir, "terminal-"));
  const raw = privateAssignment(
    { definition: "12".repeat(32), election: "34".repeat(32) },
    Buffer.alloc(32, 5),
    { credential: Buffer.of(1), history: Buffer.of(2) },
  );
  const file = new File([Uint8Array.from(raw)], "original.json");
  const open = async (create: boolean) =>
    (await openHolderAssignment(file, hash("sha256", raw), folder, create)).retry;
  createVault(folder, envelope);
  let retry = await open(true);
  let held: Pending | undefined;
  let peer: Retry | undefined;
  let cached: Pending | undefined;
  const jobs: Record<Opener, Buffer | string> = { A: "", B: "" };
  let grants = 0,
    calls = 0,
    first = "",
    flight = "",
    recorded = "",
    receipt = "";
  const start = (p: Opener) => () => {
    jobs[p] = readVault(folder);
  };
  const claim = (p: Opener) => () => {
    const snapshot = jobs[p];
    assert(Buffer.isBuffer(snapshot));
    consumeVault(folder, snapshot);
    grants++;
    jobs[p] = "granted";
  };
  const restart = async () => {
    jobs.A = jobs.B = flight = "";
    peer?.close();
    peer = cached = undefined;
    retry.close();
    retry = await open(false);
    held = await retry.read();
  };
  const refused = () => assert.throws(() => readVault(folder), spent);
  const sign = () => {
    assert.equal(jobs.A, "granted");
    refused();
    calls++;
    jobs.A = "signed";
  };
  const save = async () => {
    assert.equal(jobs.A, "signed");
    await retry.save(a);
    held = a;
    first = "A";
    jobs.A = "";
  };
  const send = () => {
    assert.deepEqual(held, a);
    flight = "A";
  };
  const record = () => {
    assert.equal(flight, "A");
    recorded = flight;
  };
  const confirm = () => {
    assert.equal(recorded, "A");
    receipt = recorded;
    flight = "";
  };
  const clear = async () => {
    assert.equal(receipt, "A");
    assert(held);
    await retry.clear(held);
    held = undefined;
  };
  const cache = async () => {
    peer = await open(false);
    cached = await peer.read();
    assert.deepEqual(cached, a);
  };
  const sendCached = () => {
    // The peer sends from memory, even though the first reader has cleared.
    assert.equal(held, undefined);
    assert.deepEqual(cached, a);
    flight = "A";
  };
  const finishCached = async () => {
    assert(peer && cached);
    assert.equal(receipt, "A");
    assert.equal(recorded, flight);
    await assert.rejects(peer.clear(cached), { message: "retry-conflict" });
    assert.equal(await peer.read(), undefined);
    cached = undefined;
    flight = "";
  };
  const claimed = [start("A"), claim("A")];
  const signed = [...claimed, sign];
  const saved = [...signed, save];
  const admitted = [...saved, send, record];
  const plans: Record<string, (() => void | Promise<void>)[]> = {
    correctedMessageTest: [
      start("A"),
      // A symbolic invalid message is refused before the spend callback.
      () => assert.deepEqual(readVault(folder), jobs.A),
      claim("A"),
      sign,
    ],
    concurrentTest: [
      start("A"),
      start("B"),
      claim("A"),
      () => {
        assert.throws(claim("B"), spent);
        jobs.B = "";
      },
      sign,
    ],
    beforeSpendTest: [start("A"), restart, start("B"), claim("B")],
    beforeKeyTest: [...claimed, restart, refused],
    beforeSaveTest: [
      ...signed,
      async () => assert.equal(await retry.read(), undefined),
      restart,
      refused,
    ],
    afterSaveTest: [...saved, restart, () => assert.notDeepEqual(held, b), send],
    lostReplyTest: [
      ...admitted,
      restart,
      () => assert.notEqual(recorded, "B"),
      async () => assert.rejects(retry.clear(b), /retry-conflict/),
      send,
      record,
      confirm,
      restart,
      clear,
      refused,
    ],
    checkOnlyTest: [...admitted, restart, confirm, clear],
    cachedRetryTest: [
      ...admitted,
      restart,
      cache,
      confirm,
      clear,
      () => assert.notDeepEqual(cached, b),
      sendCached,
      record,
      finishCached,
    ],
  };
  try {
    const plan = plans[name];
    assert(plan);
    assert.equal(states.length, plan.length + 1, name);
    for (const [i, state] of states.entries()) {
      if (i > 0) await item(plan, i - 1)();
      if (grants) refused();
      else assert.deepEqual(readVault(folder), envelope);
      const pending = await retry.read();
      if (pending) assert.deepEqual(pending, a);
      assert.deepEqual(
        state,
        {
          spent: grants !== 0,
          saved: pending ? "A" : "",
          cached: cached ? "A" : "",
          receipt,
          recorded,
          flight,
          jobs: {
            "#map": [
              ["A", job(jobs.A)],
              ["B", job(jobs.B)],
            ],
          },
          calls: integer(calls),
          grants: integer(grants),
          early: false,
          first,
        },
        name + " state " + i,
      );
    }
    if (name === "concurrentTest") {
      // Identical two opens and first claim. Only the weakened model lets
      // the stale B handle take a second grant at the next step.
      const weak = trace(dir, "voter-signing", "voterSigning", "splitTest");
      assert.deepEqual(weak.slice(0, 4), states.slice(0, 4));
      assert.deepEqual(item(weak, 4)["grants"], integer(2));
      assert.deepEqual(item(states, 4)["grants"], integer(1));
    }
    return states.length;
  } finally {
    peer?.close();
    retry.close();
  }
}

const dir = mkdtempSync(join(tmpdir(), "sv-voter-signing-"));
try {
  const traces = [
    "correctedMessageTest",
    "concurrentTest",
    "beforeSpendTest",
    "beforeKeyTest",
    "beforeSaveTest",
    "afterSaveTest",
    "lostReplyTest",
    "checkOnlyTest",
    "cachedRetryTest",
  ];
  let total = 0;
  for (const name of traces) total += await replay(dir, name);
  console.log(
    "Voter signing: " +
      total +
      " states across " +
      traces.length +
      " traces. SQLite refused the split-claim control.",
  );
} finally {
  rmSync(dir, { recursive: true, force: true });
}
