// Replay a signed reissue one key at a time. The test drives the individual
// signer ports so a trace can stop between grant, key use, reply and save.
// The recorder itself selects the winner, commits the slot and recovers ACK.
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { prepareCheckpointPorts } from "../../remote/format2/checkpoint-ports.ts";
import type { CountSignerCheckpoint } from "../../remote/format2/count-signer-checkpoint.ts";
import { witnessWinner } from "../../remote/format2/custody-dispatch.ts";
import { openPrefix } from "../../remote/format2/prefix.ts";
import { checkReissue, proposeReissue, verifyHead } from "../../remote/format2/recording.ts";
import { guardSigning } from "../../remote/format2/reservation-custody.ts";
import { withRetention } from "../../remote/format2/retained-store.ts";
import { openSqliteCustody } from "../../remote/format2/sqlite-custody.ts";
import { openRecordingStore, recoverSQLiteAcknowledgment } from "../../remote/format2/store.ts";
import { openWitnessStore, type WitnessStore } from "../../remote/format2/witness-store.ts";
import { fieldsOf, item, itemsOf, parse } from "../../tests/helpers.ts";
import { setupTestElection } from "../../tests/setup-election.ts";
import { trace } from "./trace.ts";

const { pins, history, reissue: payload, replacement, checkpointKeys } = await setupTestElection();
const { credential } = replacement;
const head = await verifyHead(pins, history);
const reservation = { position: head.size, payload, credential };
const { checkpoint: text } = await proposeReissue(pins, history, payload, credential);
const { origin, name, intake, witness } = checkpointKeys;
const signedAt = 1800000000; // Quint's first clock value, 10
const plan = await prepareCheckpointPorts({
  mode: "test",
  origin,
  text,
  intake: { signer: intake, signedAt },
  witnesses: [{ signer: witness, name, signedAt }],
});
const integer = (n: number) => ({ "#bigint": String(n) });
const mismatch = { message: "custody-mismatch" };
const wrongSigner = { message: "witness-signer-mismatch" };
const unresolved = { message: "witness-signer-unresolved" };
const pause = Error("interrupt");
const writer = "sv_first";
const scenarios = [
  "Complete",
  "Concurrent",
  "LostGrant",
  "LostReply",
  "Resume",
  "Fence",
  "Serial",
  "Early",
];

async function replay(dir: string, run: string) {
  const scenario = "admission" + run + "Test";
  const rows = trace(dir, "admission-signer", "admissionSigner", scenario);
  // This model adds a reservation journal j to the checkpoint signer's s.
  const itf = parse(readFileSync(join(dir, scenario + ".itf.json"), "utf8"));
  const journal = itemsOf(fieldsOf(itf)["states"]).map((state) => fieldsOf(fieldsOf(state)["j"]));
  assert.equal(rows.length, journal.length);
  const path = join(dir, run);
  const signerPath = path + ".signer";
  let authority = openSqliteCustody(path + ".journal", pins, { writer, head });
  let prefix = await openPrefix(path + ".prefix", pins, history);
  let store: WitnessStore | undefined;
  const checkpoint: CountSignerCheckpoint = {
    snapshot: () => authority.snapshot().signer,
    change(prior, next) {
      const state = authority.snapshot();
      assert.deepEqual(state.signer, prior);
      authority.change(state, { kind: "checkpoint", reservation, next });
    },
  };
  const authorize = () => guardSigning(authority.snapshot(), pins, writer, head, reservation);

  // Pause immediately after the actual pending reservation, winner CAS, or
  // primary commit. An already saved winner must bypass the callback.
  async function interrupt(at: "reserve" | "retain" | "acknowledge", note?: Buffer) {
    const primary = await openRecordingStore(
      path,
      pins,
      at === "reserve" ? history : undefined,
      undefined,
      {
        writer,
        authority: {
          ...authority,
          change(prior, action) {
            if (action.kind === "acknowledge") {
              assert.equal(at, action.kind);
              throw pause;
            }
            const next = authority.change(prior, action);
            if (action.kind === "retain") {
              assert.equal(at, action.kind);
              throw pause;
            }
            return next;
          },
        },
      },
    );
    const recorder = withRetention(primary, pins, prefix);
    try {
      await assert.rejects(
        recorder.reissue(head, payload, credential, async (message) => {
          assert.deepEqual(message, text);
          if (at === "reserve") throw pause;
          assert(at === "retain" && note);
          return note;
        }),
        pause,
      );
    } finally {
      recorder.close();
    }
  }

  let identity: string | undefined;
  let work = "";
  let lost = false;
  let sent: Buffer | undefined;
  let winner: ReturnType<typeof witnessWinner> | undefined;
  const calls: Buffer[] = [];
  const retained: Buffer[] = [];
  let index = 0;
  function check(event: string) {
    const state = authority.snapshot();
    const anchor = state.signer;
    const ack = !state.pending;
    assert.deepEqual(state.pending, ack ? null : reservation);
    assert.equal(state.serial, 1 + Number(ack) + Number(state.fenced));
    assert.deepEqual(state.head, ack ? winner?.head : head);
    assert.deepEqual(state.winner, winner ?? null);
    assert.equal(anchor?.identity, ack ? undefined : identity);
    if (ack) {
      const retired = store;
      assert(retired);
      assert.throws(() => retired.snapshot(), wrongSigner);
    } else {
      const saved = store?.snapshot();
      assert.deepEqual(saved?.signatures ?? [], retained);
      assert.equal(saved?.pending ?? false, anchor?.revision === 2 || anchor?.revision === 4);
      if (saved) {
        assert.equal(saved.requestDigest, plan.digest);
        assert.equal(saved.signedAt, signedAt);
      }
    }
    const db = new DatabaseSync(path, { readOnly: true });
    let committed: boolean;
    try {
      const slot = db.prepare("SELECT note FROM slots WHERE position=?").get(head.size);
      assert(slot);
      committed = slot["note"] !== null;
      if (committed) {
        assert(winner);
        assert.deepEqual(slot["note"], Uint8Array.from(winner.note));
      }
    } finally {
      db.close();
    }
    const phase = ack
      ? "ack"
      : committed
        ? "committed"
        : state.winner
          ? "winner"
          : sent
            ? "sent"
            : "pending";
    const here = scenario + " state " + index;
    assert.deepEqual({ anchor: anchor ? "A" : "", phase, committed }, item(journal, index), here);
    const revision = anchor?.revision ?? (ack ? 5 : 0);
    assert.deepEqual(
      {
        event,
        revision: integer(revision),
        request: revision ? "Q" : "",
        signedAt: integer(revision ? 10 : 0),
        intake: retained[0] ? "A" : "",
        witness: retained[1] ? "B" : "",
        firstIntake: retained[0] ? "A" : "",
        firstWitness: retained[1] ? "B" : "",
        intakeCalls: integer(Number(!!calls[0])),
        witnessCalls: integer(Number(!!calls[1])),
        writer: state.fenced ? "fenced" : "active",
        work,
        lost,
        stale: false,
      },
      item(rows, index),
      here,
    );
    index++;
  }
  try {
    await interrupt("reserve");
    const initial = authority.snapshot();
    check("init");
    store = openWitnessStore(signerPath, checkpoint, plan.digest, true);
    identity = checkpoint.snapshot()?.identity;
    assert(identity);
    check("provision");
    if (run === "Serial") {
      // A second file races using the exact prior from before provisioning.
      const before = authority.snapshot();
      assert.equal(item(journal, index)["anchor"], "B");
      assert.throws(
        () =>
          openWitnessStore(
            path + ".rival",
            {
              snapshot: () => initial.signer,
              change: (_, next) => {
                authority.change(initial, { kind: "checkpoint", reservation, next });
              },
            },
            plan.digest,
            true,
          ),
        mismatch,
      );
      assert.deepEqual(authority.snapshot(), before);
      assert.deepEqual(store.snapshot(), null);
      assert.equal(index + 1, rows.length);
      return index;
    }
    store.begin(plan.digest, signedAt);
    check("bind");
    const recover = () =>
      recoverSQLiteAcknowledgment(path, pins, { writer, authority }, prefix, authority.snapshot());
    while (index < rows.length) {
      const event = item(rows, index)["event"];
      assert(typeof event === "string");
      const key = retained.length;
      switch (event) {
        case "grant":
          store.grant(key, authorize);
          work = "granted";
          break;
        case "invoke":
          authorize();
          assert.equal(calls.length, key);
          calls.push(await plan.sign(key));
          work = "invoked";
          break;
        case "receive":
          await plan.verify(key, item(calls, key));
          work = key === 0 ? "A" : "B";
          break;
        case "retain":
          store.retain(key, item(calls, key));
          retained.push(item(calls, key));
          work = "";
          break;
        case "authority":
          authority.change(authority.snapshot(), { kind: "fence" });
          break;
        case "release": {
          authorize();
          const round = store.snapshot();
          assert(round && !round.pending);
          sent = await plan.finish(round.signatures);
          break;
        }
        case "choose": {
          assert(sent);
          const next = await checkReissue(pins, history, payload, credential, sent);
          await interrupt("retain", sent);
          winner = witnessWinner({ ...head, history }, sent, {
            size: head.size + 1,
            root: next.root,
            history: next.history,
          });
          break;
        }
        case "restart":
          store.close();
          authority.close();
          prefix.close();
          authority = openSqliteCustody(path + ".journal", pins);
          prefix = await openPrefix(path + ".prefix", pins);
          store = openWitnessStore(signerPath, checkpoint, plan.digest);
          lost = store.snapshot()?.pending === true;
          sent = undefined;
          work = "stopped";
          break;
        case "resume":
          assert.equal(store.begin(plan.digest, signedAt + 10).signedAt, signedAt);
          work = "";
          break;
        case "commit":
          await interrupt("acknowledge");
          break;
        case "refused": {
          const current = store;
          if (run === "Complete") {
            await assert.rejects(
              openRecordingStore(path, pins, undefined, undefined, { writer, authority }),
              mismatch,
            );
          } else if (run === "Resume") {
            assert.throws(() => current.begin("ff".repeat(32), signedAt + 10), wrongSigner);
          } else if (run === "Concurrent") {
            const peer = openWitnessStore(signerPath, checkpoint, plan.digest);
            try {
              peer.begin(plan.digest, signedAt + 10);
              assert.throws(() => peer.grant(0, authorize), key ? wrongSigner : unresolved);
            } finally {
              peer.close();
            }
          } else if (run === "Fence") {
            assert.throws(() => current.retain(key, item(calls, key)), mismatch);
          } else {
            assert(current.begin(plan.digest, signedAt + 10).pending);
            assert.throws(() => current.grant(key, authorize), unresolved);
            assert.throws(() => current.retain(key, Buffer.alloc(3405)), wrongSigner);
          }
          break;
        }
        case "ack":
          if (run === "Early") {
            assert.deepEqual(item(journal, index), { anchor: "", committed: false, phase: "ack" });
            const before = authority.snapshot();
            await assert.rejects(recover(), mismatch);
            assert.deepEqual(authority.snapshot(), before);
            assert.equal(index + 1, rows.length);
            return index;
          }
          await recover();
          break;
        default:
          assert.fail(event);
      }
      check(event);
    }
    return index;
  } finally {
    store?.close();
    authority.close();
    prefix.close();
  }
}
const dir = mkdtempSync(join(tmpdir(), "sv-admission-mbt-"));
try {
  let states = 0;
  for (const run of scenarios) states += await replay(dir, run);
  console.log(
    "Compared",
    states,
    "admission signer states in",
    scenarios.length,
    "traces and blocked both unsafe transitions.",
  );
} finally {
  rmSync(dir, { recursive: true, force: true });
}
