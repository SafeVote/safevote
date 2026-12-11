// Private worker. Use measure-index-history.ts to keep the observer out of the service tree.
import assert from "node:assert/strict";
import { hash } from "node:crypto";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { checkAdmissionSigner, createAdmissionSigner } from "../remote/format2/admission-signer.ts";
import type { RecordingStore } from "../remote/format2/coordinator.ts";
import type { ActivationPin, CustodyBinding } from "../remote/format2/custody-dispatch.ts";
import { openPrefix, readRetainedSnapshot, type PrefixStore } from "../remote/format2/prefix.ts";
import {
  verifyAdmissionPrefix,
  verifiedWindowHead,
  type Pins,
} from "../remote/format2/recording.ts";
import { withRetention } from "../remote/format2/retained-store.ts";
import { openSqliteCustody } from "../remote/format2/sqlite-custody.ts";
import { activateSQLiteWindow, openRecordingStore } from "../remote/format2/store.ts";
import { checkedCheckpointKeys } from "../remote/format2/witness-signer.ts";
import { prepareIndexTrial } from "./measure-index-fixture.ts";

export interface IndexStore {
  writer: string;
  open(pins: Pins, history: Buffer | undefined, binding: CustodyBinding): Promise<RecordingStore>;
  activate(
    pins: Pins,
    binding: CustodyBinding,
    prefix: PrefixStore,
    marker: ActivationPin,
  ): Promise<void>;
  close(): Promise<void>;
}

async function trial(
  folder: string,
  backend: IndexStore,
  profile: "last-counts" | "extended" | "reissue",
) {
  const f = await prepareIndexTrial(profile);
  const initial = f.schedule ? f.prior : f.history;
  const { pins } = f;
  const expectedBallots = { "last-counts": 249, extended: 248, reissue: 125 }[profile];
  const rotations = profile === "reissue" ? 124 : 0;
  assert.equal(f.history.readUInt32BE(12), expectedBallots - 1);
  const calls = { intake: 0, witness: 0 };
  const counted = (role: keyof typeof calls) => ({
    publicKey: f.checkpointKeys[role].publicKey,
    sign(message: Uint8Array) {
      calls[role]++;
      return f.checkpointKeys[role].sign(message);
    },
  });
  const keys = await checkedCheckpointKeys(pins, initial, {
    ...f.checkpointKeys,
    intake: counted("intake"),
    witness: counted("witness"),
  });
  const anchor = await verifiedWindowHead(pins, initial);
  assert.equal(anchor.size, f.schedule ? 254 : 255);
  const prefixFile = join(folder, "prefix.sqlite");
  const authority = openSqliteCustody(join(folder, "reservation.sqlite"), pins, {
    writer: backend.writer,
    head: anchor,
  });
  const binding = { authority, writer: backend.writer };
  const prefix = await openPrefix(prefixFile, pins, initial);
  async function open(history?: Buffer) {
    return withRetention(await backend.open(pins, history, binding), pins, prefix);
  }
  let store: RecordingStore | undefined;
  let finalHistory: Buffer;
  let stages: { installMs?: number; castMs: number; retryMs: number; overflowMs: number };
  try {
    store = await open(initial);
    const signerArgs = [folder, pins, backend.writer, authority, prefix, keys] as const;
    await checkAdmissionSigner(...signerArgs);
    const sign = createAdmissionSigner(...signerArgs);
    // The caller takes its idle reading before it authorizes the first measured operation.
    assert(typeof process.send === "function");
    const begin = once(process, "message");
    process.send("ready");
    assert.equal((await begin)[0], "begin");
    let installMs: number | undefined;
    if (f.schedule) {
      assert(store.installSchedule);
      const started = performance.now();
      const result = await store.installSchedule(
        anchor,
        f.schedule.body,
        f.schedule.successor,
        sign,
      );
      assert.equal(result.position, 254);
      assert.equal(result.closes, f.schedule.closes);
      await backend.activate(pins, binding, prefix, {
        size: 255,
        digest: hash("sha256", result.history),
      });
      store.close();
      store = await open();
      installMs = Math.round(performance.now() - started);
    }
    const before = await store.head();
    assert.equal(before.size, 255);
    const related = await verifyAdmissionPrefix(pins, f.history, before.history);
    assert.equal(related.prior.root, before.root);
    assert.equal(related.replacements, rotations);
    const start = performance.now();
    const receipt = await store.record(before, f.submission, sign);
    const castMs = Math.round(performance.now() - start);
    assert.equal(receipt.position, 255);
    assert.equal(receipt.revision, expectedBallots);
    assert.equal(receipt.tracker, f.tracker);
    assert.equal(receipt.history.readUInt32BE(12), expectedBallots);
    const retryStart = performance.now();
    assert.deepEqual(await store.record(before, f.submission, sign), receipt);
    const retryMs = Math.round(performance.now() - retryStart);
    const finalHead = { size: 256, root: receipt.root };
    const overflowStart = performance.now();
    await assert.rejects(store.record(finalHead, f.overflow, sign), { message: "limits.exceeded" });
    stages = {
      ...(installMs === undefined ? {} : { installMs }),
      castMs,
      retryMs,
      overflowMs: Math.round(performance.now() - overflowStart),
    };
    assert.equal((await store.head()).root, finalHead.root);
    assert.deepEqual((await prefix.read()).history, receipt.history);
    assert.deepEqual(calls, { intake: f.schedule ? 2 : 1, witness: f.schedule ? 2 : 1 });
    assert.equal(authority.snapshot().pending, null);
    // Authenticate both signed branches before recognizing the contradictory log.
    await assert.rejects(verifyAdmissionPrefix(pins, f.divergent, receipt.history), {
      message: "log.consistency",
    });
    finalHistory = receipt.history;
  } finally {
    try {
      store?.close();
    } finally {
      prefix.close();
      authority.close();
    }
  }
  const archived = await readRetainedSnapshot(prefixFile, pins, initial);
  assert.deepEqual(archived.history, finalHistory);
  return {
    profile,
    rows: 256,
    ballots: expectedBallots,
    revotes: expectedBallots - 1,
    credentialRotations: rotations,
    definitionAmendments: f.schedule ? 1 : 0,
    initialBytes: initial.length,
    finalBytes: finalHistory.length,
    calls,
    stages,
    returnedExactRetry: true,
    checkedArchive: true,
    refusedDivergence: true,
    refusedOverflow: "limits.exceeded",
  };
}

const profile = process.argv[2],
  socket = process.argv[3];
assert(
  process.send && (profile === "last-counts" || profile === "extended" || profile === "reissue"),
);
const folder = mkdtempSync(join(tmpdir(), "sv-index-history-"));
try {
  const path = join(folder, "primary.sqlite");
  const backend: IndexStore = socket
    ? await (await import("../deploy/postgres/index-history-store.ts")).indexPostgresStore(socket)
    : {
        writer: "supervisor",
        open: (pins, history, binding) =>
          openRecordingStore(path, pins, history, () => 150, binding),
        activate: (pins, binding, prefix, marker) =>
          activateSQLiteWindow(path, pins, binding, prefix, marker),
        close: async () => {},
      };
  try {
    const result = await trial(folder, backend, profile);
    const finish = once(process, "message");
    process.send(result);
    await finish;
  } finally {
    await backend.close();
  }
} finally {
  rmSync(folder, { recursive: true, force: true });
}
