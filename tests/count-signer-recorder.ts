// A real two-contest close. The recorder sees only the signer's public
// capability. The key holder reads its own handles to the two custody files.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { copyFileSync, mkdtempSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { AuthoritySigner } from "../remote/format2/authorities.ts";
import type { SQLiteCloseCustody } from "../remote/format2/sqlite-close-custody.ts";
import type { Outcome } from "../remote/format2/operator.ts";
import type { SignedRow } from "../remote/format2/close.ts";
import type { RecordingStore } from "../remote/format2/coordinator.ts";
import {
  makeTestCountSigner,
  type CountSignRequest,
  type CountSignerBinding,
  type TestCountSigner,
} from "../remote/format2/count-signer.ts";
import { authorizeCount, type CountSignerClient } from "../remote/format2/count-signer-adapter.ts";
import {
  openCountSignerCheckpoint,
  openCountSignerStore,
} from "../remote/format2/count-signer-store.ts";
import type { CustodyBinding } from "../remote/format2/custody-dispatch.ts";
import { openPrefix } from "../remote/format2/prefix.ts";
import { closeContext, type Mode } from "../remote/format2/finalize.ts";
import { frame, matchSignedRow, verifyHead, type Pins } from "../remote/format2/recording.ts";
import { withRetention } from "../remote/format2/retained-store.ts";
import { openSqliteCloseCustody } from "../remote/format2/sqlite-close-custody.ts";
import { openSqliteCustody } from "../remote/format2/sqlite-custody.ts";
import { startTestCountSignerEndpoint } from "../remote/format2/test-count-endpoint.ts";
import { openTestCountKey, provisionTestCountKey } from "../remote/format2/test-count-key.ts";
import { recoverCounts, type CountsBackend } from "./count-signer-ack.ts";
import { contestFixture } from "./two-contest-fixture.ts";

export const writer = "sv_keyside";
export type Primary = (
  pins: Pins,
  initial: Buffer | undefined,
  binding: CustodyBinding,
) => Promise<RecordingStore>;

function unreachable(): never {
  throw Error("unexpected signing call");
}

export interface Session {
  ballots: readonly { position: number; tracker: string; revision: number }[];
  binding: CountSignerBinding;
  ledger: SQLiteCloseCustody;
  tally(client: CountSignerClient, live?: SQLiteCloseCustody): Promise<Outcome>;
  rawTally(): Promise<Outcome>;
  close(): void;
}
interface RecorderFixture {
  keyDigest: string;
  pins: Pins;
  session: (create?: boolean, activeWriter?: string) => Promise<Session>;
}
export async function prepareSignerRecorder(
  dir: string,
  primary: Primary,
  mode: Mode,
  contests?: number | "districts",
  turnout: "east" | "west" | "both" = "both",
): Promise<RecorderFixture> {
  const path = join(dir, "count-key");
  const publicKey = provisionTestCountKey(path);
  const keyDigest = createHash("sha256").update(publicKey).digest("hex");
  const { pins, history, operators, guardians, submissions } = await contestFixture(
    contests,
    openTestCountKey(path, "close-row"),
  );
  const opening = await verifyHead(pins, history);
  async function session(create = false, activeWriter = writer) {
    const authority = openSqliteCustody(
      join(dir, "authority"),
      pins,
      create ? { writer, head: opening } : undefined,
    );
    const prefix = await openPrefix(join(dir, "prefix"), pins, create ? history : undefined);
    const db = await primary(pins, create ? history : undefined, {
      writer: activeWriter,
      authority,
    });
    const store = withRetention(db, pins, prefix);
    assert(store.bindClose && store.prepareTally);
    const ballots: Session["ballots"][number][] = [];
    if (create && submissions) {
      assert.equal(mode, "rehearsal");
      const witness = async (message: Buffer) => operators.witness(message);
      async function cast(packet: Buffer) {
        const { position, revision, tracker } = await store.record(
          authority.snapshot().head,
          packet,
          witness,
        );
        ballots.push({ position, revision, tracker });
      }
      if (turnout !== "east") {
        await cast(submissions.original);
        await store.reissue(
          authority.snapshot().head,
          submissions.amendment,
          submissions.credential,
          witness,
        );
      }
      if (turnout !== "west") await cast(submissions.east);
      if (turnout !== "east") await cast(submissions.replacement);
    }
    const head = authority.snapshot().head;
    if (create) await store.freeze(head);
    const ledger = openSqliteCloseCustody(join(dir, "ledger"), pins, authority, create);
    if (create) await store.bindClose(head, ledger);
    const prepare = store.prepareTally;
    const bound = authority.closeBinding();
    assert(bound?.acknowledged);
    return {
      ballots,
      binding: {
        pins,
        head,
        keyDigest,
        closeId: bound.binding.id,
        historyDigest: bound.binding.historyDigest,
        reservationId: bound.binding.reservationId,
      },
      ledger,
      rawTally() {
        return prepare(head, ledger, mode === "external" ? guardians : "rehearsal", {
          ...operators,
          count: unreachable,
        });
      },
      tally(client: CountSignerClient, live = ledger) {
        // A successor gets only the remaining count and witness capabilities.
        const shares = activeWriter === writer ? guardians : unreachable;
        return prepare(head, live, mode === "external" ? shares : "rehearsal", {
          voting: activeWriter === writer ? operators.voting : unreachable,
          canvass: activeWriter === writer ? operators.canvass : unreachable,
          witness: operators.witness,
          countSigner: client,
        });
      },
      close() {
        store.close();
        ledger.close();
        prefix.close();
        authority.close();
      },
    };
  }
  return { keyDigest, pins, session };
}

export async function signerFixture(
  dir: string,
  primary: Primary,
  mode: Mode = "rehearsal",
): Promise<RecorderFixture & { first: CountSignRequest }> {
  const { keyDigest, pins, session } = await prepareSignerRecorder(dir, primary, mode);
  let first: CountSignRequest | undefined;
  const started = await session(true);
  try {
    await assert.rejects(
      started.tally({
        keyDigest,
        async observe(observation) {
          assert.deepEqual(observation.pairs, []);
          assert(!observation.compacted);
        },
        async sign(request) {
          first = request;
          throw Error("recorder-paused");
        },
      }),
      { message: "recorder-paused" },
    );
    assert.equal(started.ledger.snapshot().serial, 16);
    assert.deepEqual(started.ledger.snapshot().countPrefix, []);
  } finally {
    started.close();
  }
  assert(first);
  return { keyDigest, pins, first, session };
}

export function signerSession(
  dir: string,
  first: CountSignRequest,
  key: AuthoritySigner,
  hooks?: Parameters<typeof makeTestCountSigner>[3],
  create = false,
): {
  signer: TestCountSigner;
  dispatch(command: CountSignRequest, caller?: string, generation?: number): Promise<SignedRow>;
  close(): void;
} {
  const { binding } = first;
  const authority = openSqliteCustody(join(dir, "authority"), binding.pins);
  const ledger = openSqliteCloseCustody(join(dir, "ledger"), binding.pins, authority);
  const checkpoint = openCountSignerCheckpoint(join(dir, "checkpoint"), create);
  const store = openCountSignerStore(
    join(dir, "signer"),
    checkpoint,
    binding,
    create ? writer : undefined,
  );
  const authorize = authorizeCount(authority, ledger);
  const signer = makeTestCountSigner(store, key, authorize, hooks);
  return {
    signer,
    dispatch(command, caller = writer, generation = 0) {
      return signer.writer(caller, generation)(command);
    },
    close() {
      store.close();
      checkpoint.close();
      ledger.close();
      authority.close();
    },
  };
}

// Both writer and provisional authority report the same reordered statements.
// Earlier authenticated close stages still establish the original contest order.
async function wrongOrder(dir: string, first: CountSignRequest, key: AuthoritySigner, mode: Mode) {
  const { binding } = first;
  const context = closeContext(binding.pins, binding.head, mode, binding.keyDigest);
  const prefix = Buffer.concat([context, frame(Buffer.from("counts"))]);
  const remaining = first.request.subarray(prefix.length + 4 + frame(first.statement).length);
  assert.equal(remaining.length, 4 + remaining.readUInt32BE(0));
  const other = remaining.subarray(4);
  assert(!other.equals(first.statement));
  const swapped = Buffer.concat([
    prefix,
    frame(Buffer.concat([remaining, frame(first.statement)])),
  ]);
  const command = { ...first, request: swapped, statement: other };
  const authority = openSqliteCustody(join(dir, "authority"), binding.pins);
  const ledger = openSqliteCloseCustody(join(dir, "ledger"), binding.pins, authority);
  const checkpoint = openCountSignerCheckpoint(join(dir, "checkpoint"));
  const store = openCountSignerStore(join(dir, "signer"), checkpoint, binding);
  try {
    const inconsistent = {
      ...ledger,
      snapshot() {
        const state = ledger.snapshot();
        assert(state.counts);
        return { ...state, counts: { ...state.counts, request: swapped } };
      },
    };
    const signer = makeTestCountSigner(store, key, authorizeCount(authority, inconsistent));
    await assert.rejects(signer.writer(writer, 0)(command), { message: "custody-mismatch" });
    assert.deepEqual(
      store.atomic((s) => s.slots),
      [],
    );
  } finally {
    store.close();
    checkpoint.close();
    ledger.close();
    authority.close();
  }
}

// Simulate a supervisor who consistently provisioned the wrong private key,
// public digest, and signer binding. Only the signed election can distinguish it.
async function misprovisioned(dir: string, recorder: Session) {
  const keyPath = join(dir, "unenrolled-key");
  const keyDigest = createHash("sha256").update(provisionTestCountKey(keyPath)).digest("hex");
  const binding = { ...recorder.binding, keyDigest };
  const key = openTestCountKey(keyPath);
  const storePath = join(dir, "unenrolled-signer"),
    checkpointPath = join(dir, "unenrolled-checkpoint");
  const authorityPath = join(dir, "authority"),
    closePath = join(dir, "ledger");
  const authority = openSqliteCustody(authorityPath, binding.pins);
  const ledger = openSqliteCloseCustody(closePath, binding.pins, authority);
  const checkpoint = openCountSignerCheckpoint(checkpointPath, true);
  const store = openCountSignerStore(storePath, checkpoint, binding, writer);
  let invocations = 0;
  const config = join(dir, "unenrolled.json");
  writeFileSync(
    config,
    JSON.stringify({
      keyPath,
      storePath,
      checkpointPath,
      authorityPath,
      closePath,
      binding,
      writer,
      generation: 0,
    }),
    { flag: "wx", mode: 0o600 },
  );
  const endpoint = startTestCountSignerEndpoint(config, keyDigest);
  try {
    const anchor = checkpoint.snapshot();
    const signer = makeTestCountSigner(
      store,
      {
        publicKey: key.publicKey,
        sign(kind, message, scope) {
          invocations++;
          return key.sign(kind, message, scope);
        },
      },
      authorizeCount(authority, ledger),
    );
    await assert.rejects(
      recorder.tally({
        keyDigest,
        sign: signer.writer(writer, 0),
        observe: signer.observer(writer, 0),
      }),
      {
        message: "row.signature",
      },
    );
    await assert.rejects(recorder.tally(endpoint.client), { message: "count-signer-refused" });
    assert.equal(invocations, 0);
    assert.deepEqual(checkpoint.snapshot(), anchor);
    assert.deepEqual(
      store.atomic((s) => s.slots),
      [],
    );
    assert.deepEqual(recorder.ledger.snapshot().countPrefix, []);
  } finally {
    await endpoint.close();
    store.close();
    checkpoint.close();
    ledger.close();
    authority.close();
  }
}

export function writeSignerConfig(
  dir: string,
  binding: CountSignerBinding,
  successor?: string,
): string {
  const config = join(dir, successor ? "successor.json" : "endpoint.json");
  writeFileSync(
    config,
    JSON.stringify({
      keyPath: join(dir, "count-key"),
      storePath: join(dir, "signer"),
      checkpointPath: join(dir, "checkpoint"),
      authorityPath: join(dir, "authority"),
      closePath: join(dir, "ledger"),
      binding,
      writer: successor ?? writer,
      generation: successor ? 1 : 0,
    }),
    { flag: "wx", mode: 0o600 },
  );
  return config;
}

export async function countSignerRecorder(
  dir: string,
  primary: (directory: string) => Primary,
  mode: Mode,
  extraCopies: readonly string[],
  backend: CountsBackend,
): Promise<void> {
  const isolated = mkdtempSync(join(dir, "bad-"));
  const setupBad = await prepareSignerRecorder(isolated, primary(isolated), mode);
  const before = await setupBad.session(true);
  try {
    await misprovisioned(isolated, before);
  } finally {
    before.close();
  }
  const { first, keyDigest, pins, session } = await signerFixture(dir, primary(dir), mode);
  const local = openTestCountKey(join(dir, "count-key"));
  let calls = 0;
  const counted: AuthoritySigner = {
    publicKey: local.publicKey,
    sign(kind, bytes, scope) {
      calls++;
      return local.sign(kind, bytes, scope);
    },
  };
  const setup = signerSession(dir, first, counted, undefined, true);
  setup.close();
  await wrongOrder(dir, first, counted, mode);
  assert.equal(calls, 0);
  // Every SQLite file is stopped here. At the next interruption the
  // recorder's primary still has the same five pre-count journal rows.
  const originals = ["authority", "ledger", "prefix", "signer", ...extraCopies];
  for (const name of originals) copyFileSync(join(dir, name), join(dir, name + ".before"));
  const keys = signerSession(dir, first, counted);
  const wrong = "ff".repeat(32);
  const b = first.binding;
  for (const binding of [
    { ...b, pins: { ...pins, definition: wrong } },
    { ...b, pins: { ...pins, election: wrong } },
    { ...b, head: { ...b.head, root: wrong } },
    { ...b, head: { ...b.head, size: b.head.size + 1 } },
    { ...b, historyDigest: wrong },
    { ...b, reservationId: wrong },
    { ...b, closeId: wrong },
    { ...b, keyDigest: wrong },
  ])
    await assert.rejects(keys.dispatch({ ...first, binding }), {
      message: "count-signer-mismatch",
    });
  await assert.rejects(keys.dispatch(first, "sv_wrong", 0), { message: "count-signer-mismatch" });
  await assert.rejects(keys.dispatch(first, writer, 1), { message: "count-signer-mismatch" });
  await assert.rejects(keys.dispatch({ ...first, statement: Buffer.from("other") }), {
    message: "count-signer-mismatch",
  });
  await assert.rejects(keys.dispatch({ ...first, index: 1 }), { message: "invalid-count-signer" });
  assert.equal(calls, 0);
  const config = writeSignerConfig(dir, first.binding);
  const endpoint = startTestCountSignerEndpoint(config, keyDigest);
  const stageA = await session();
  let winnerA: SignedRow | undefined;
  try {
    await assert.rejects(
      stageA.tally({
        keyDigest,
        async observe(update) {
          if (update.pairs.length === 1) throw Error("lost-append-notification");
          await endpoint.client.observe(update);
        },
        async sign(command) {
          assert.equal(command.index, 0);
          assert.deepEqual(command, first);
          winnerA = await endpoint.client.sign(command);
          return winnerA;
        },
      }),
      { message: "lost-append-notification" },
    );
    assert(winnerA);
    assert.equal(stageA.ledger.snapshot().countPrefix.length, 1);
  } finally {
    stageA.close();
    await endpoint.close();
    keys.close();
  }
  // The recorder committed A but never notified the signer. Restoring []
  // can still recover the exact retained winner without invoking the key.
  const afterA = readFileSync(join(dir, "ledger"));
  copyFileSync(join(dir, "ledger.before"), join(dir, "ledger"));
  const lostAppend = signerSession(dir, first, { publicKey: local.publicKey, sign: unreachable });
  try {
    assert.deepEqual(await lostAppend.dispatch(first), winnerA);
  } finally {
    lostAppend.close();
    writeFileSync(join(dir, "ledger"), afterA);
  }

  const observing = startTestCountSignerEndpoint(config, keyDigest);
  const postAppend = await session();
  try {
    await assert.rejects(
      postAppend.tally({
        keyDigest,
        sign: unreachable,
        async observe(update) {
          assert.equal(update.pairs.length, 1);
          await observing.client.observe(update);
          throw Error("lost-append-ack");
        },
      }),
      { message: "lost-append-ack" },
    );
  } finally {
    postAppend.close();
    await observing.close();
  }
  // The same restored [] is now stale, even before B has reached the signer.
  copyFileSync(join(dir, "ledger.before"), join(dir, "ledger"));
  const refused = await session();
  const restarted = startTestCountSignerEndpoint(config, keyDigest);
  try {
    await assert.rejects(refused.tally({ ...restarted.client, sign: unreachable }), {
      message: "count-signer-refused",
    });
    await assert.rejects(restarted.client.sign(first), { message: "count-signer-refused" });
  } finally {
    refused.close();
    await restarted.close();
    writeFileSync(join(dir, "ledger"), afterA);
  }

  const next = signerSession(dir, first, counted);
  let second: CountSignRequest | undefined;
  let retained: SignedRow | undefined;
  const recording = await session();
  try {
    const dispatch = next.dispatch.bind(next);
    await assert.rejects(
      recording.tally({
        keyDigest,
        observe: next.signer.observer(writer, 0),
        async sign(command) {
          if (command.index === 1) {
            const predecessor = command.prior[0];
            assert(predecessor);
            const altered = Buffer.from(predecessor);
            altered.writeUInt8(altered.readUInt8(altered.length - 1) ^ 1, altered.length - 1);
            await assert.rejects(dispatch({ ...command, prior: [altered] }));
            assert.equal(calls, 0);
          }
          const reply = await dispatch(command);
          assert.equal(command.index, 1);
          second = command;
          retained = reply;
          throw Error("lost-key-reply");
        },
      }),
      { message: "lost-key-reply" },
    );
    assert.equal(calls, 1);
    assert(second && retained);
    assert.equal(recording.ledger.snapshot().serial, 16);
    assert.deepEqual(recording.ledger.snapshot().countPrefix, second.prior);
    await matchSignedRow(
      pins,
      second.statement,
      Buffer.from(retained.entry),
      Buffer.from(retained.body),
    );
  } finally {
    recording.close();
    next.close();
  }
  // Simulate a shorter count prefix at the same serial. The key holder
  // must remember it reached contest one even when the ledger forgot.
  const current = readFileSync(join(dir, "ledger"));
  copyFileSync(join(dir, "ledger.before"), join(dir, "ledger"));
  const stale = signerSession(dir, first, counted);
  try {
    await assert.rejects(stale.dispatch(first), { message: "count-signer-mismatch" });
    assert.equal(calls, 1);
  } finally {
    stale.close();
    writeFileSync(join(dir, "ledger"), current);
  }
  // Restore all co-located state together. The independent checkpoint is
  // the only file outside this restore and must detect the older signer.
  for (const name of originals) {
    copyFileSync(join(dir, name), join(dir, name + ".current"));
    copyFileSync(join(dir, name + ".before"), join(dir, name));
  }
  const checkpoint = openCountSignerCheckpoint(join(dir, "checkpoint"));
  try {
    assert.throws(() => openCountSignerStore(join(dir, "signer"), checkpoint, first.binding), {
      message: "count-signer-mismatch",
    });
  } finally {
    checkpoint.close();
    for (const name of originals) copyFileSync(join(dir, name + ".current"), join(dir, name));
  }
  assert(second && retained);
  const retry = signerSession(dir, first, { publicKey: local.publicKey, sign: unreachable });
  // With an exact durable winner, losing the checkpoint or custody authority
  // must prevent a fresh release while keeping the key disabled.
  for (const name of ["checkpoint", "authority"]) {
    const path = join(dir, name);
    renameSync(path, path + ".unavailable");
    try {
      await assert.rejects(retry.dispatch(second));
    } finally {
      renameSync(path + ".unavailable", path);
    }
  }
  assert.deepEqual(await retry.dispatch(second), retained);
  retry.close();
  await recoverCounts({ dir, config, session, first, second, retained, backend });
  assert.equal(calls, 1);
}
