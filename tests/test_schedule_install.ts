// The two prepared signatures come from a real, freshly signed checkpoint.
// The durable per-key signer must request exactly those signed messages.
import assert from "node:assert/strict";
import { hash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createAdmissionSigner, checkAdmissionSigner } from "../remote/format2/admission-signer.ts";
import type { ActivationPin, CustodyBinding } from "../remote/format2/custody-dispatch.ts";
import { runPublicVerifier } from "../clients/typescript/public-input.ts";
import { verifyAmendedReceipt } from "../clients/typescript/safevote.ts";
import { receiptRequest } from "../ui/receipt/request.ts";
import { entryTracker } from "./dispute-districts.ts";
import type { RecordingStore } from "../remote/format2/coordinator.ts";
import {
  activateSQLiteWindow,
  openRecordingStore,
  recoverSQLiteAcknowledgment,
} from "../remote/format2/store.ts";
import { withRetention } from "../remote/format2/retained-store.ts";
import { openSqliteCustody, type SQLiteCustody } from "../remote/format2/sqlite-custody.ts";
import { openPollRecording } from "../scripts/dev/poll-recording.ts";
import { openPrefix, type PrefixStore } from "../remote/format2/prefix.ts";
import {
  frame,
  operatorField,
  operationReport,
  verifiedWindowHead,
  checkSchedule,
  proposeSchedule,
  schedulePayload,
  type Head,
} from "../remote/format2/recording.ts";
import { checkedCheckpointKeys } from "../remote/format2/witness-signer.ts";
import { readNote, signedMessage } from "./reference/log.ts";
import { amendedFixture } from "./amended-fixture.ts";
import { parseDefinitionLines } from "./definition-fixture.ts";
import { fieldsOf, item, itemsOf, parse } from "./helpers.ts";
import { checkAmendedRetention } from "./amended-retention.ts";
import { checkScheduleClock } from "./schedule-clock-recovery.ts";
import { withScheduleVoter } from "./schedule-http.ts";

const fields = parseDefinitionLines(
  execFileSync(
    process.execPath,
    ["tests/generate-views.ts", "--schedule-example", "install-close"],
    {
      encoding: "utf8",
      maxBuffer: 8 << 20,
    },
  ),
);
const { pin, election, prefixes, view } = amendedFixture(fields.slice(0, 64));
const pins = { definition: pin, election };
const before = item(prefixes, 0);
const after = item(prefixes, 1);
function submission(index: number, position: number) {
  const [header, credential, parts] = item(view.ballots, index);
  const partCount = Buffer.alloc(4);
  partCount.writeUInt32BE(parts.length);
  return Buffer.concat([
    Buffer.from("SVB1"),
    frame(item(view.rules.entries, position)),
    frame(header),
    frame(credential),
    partCount,
    ...parts.map((p) => frame(p)),
  ]);
}
const ballot = submission(1, 9);
const head = await verifiedWindowHead(pins, before);
const body = item(fields, 39),
  def = item(fields, 40),
  payload = schedulePayload(body),
  note = item(fields, 44);
const proposed = await proposeSchedule(pins, before, payload, def);
let currentNote = readNote(note);
const { text } = currentNote;
assert.deepEqual(proposed.checkpoint, Buffer.from(text));
assert.deepEqual((await checkSchedule(pins, before, payload, def, note)).history, after);
await assert.rejects(checkSchedule(pins, before, payload, def, item(fields, 43)));
const roster = await operatorField(pins, "checkpoint-roster", frame(before), "roster", 8192);
let at = 0;
function field() {
  const length = roster.readUInt32BE(at);
  at += 4;
  const raw = roster.subarray(at, at + length);
  at += length;
  return raw;
}
const origin = field().toString(),
  intakeKey = field(),
  name = field().toString(),
  witnessKey = field();
assert.equal(at, roster.length);
const calls: string[] = [];
let keysEnabled = true;
let interruptBeforeGrant = false;
let interruptRetention = false;
function key(index: number, publicKey: Buffer) {
  return {
    publicKey,
    async sign(message: Uint8Array) {
      assert(keysEnabled);
      const line = item(currentNote.lines, index),
        bytes = Buffer.from(line.signature);
      assert.deepEqual(
        Buffer.from(message),
        Buffer.from(
          signedMessage("subtree/v1", line.name, Number(bytes.readBigUInt64BE()), currentNote.text),
        ),
      );
      calls.push(line.name);
      return bytes.subarray(8);
    },
  };
}
const keys = await checkedCheckpointKeys(pins, before, {
  origin,
  name,
  intake: key(0, intakeKey),
  witness: key(1, witnessKey),
  now() {
    if (interruptBeforeGrant) throw Error("interrupted");
    return Number(Buffer.from(item(currentNote.lines, 0).signature).readBigUInt64BE());
  },
});
const folder = mkdtempSync(join(tmpdir(), "sv-schedule-install-"));
const operatorPage = process.argv[2] === "--operator-page";
const postgres = operatorPage ? undefined : process.argv[2];
const writer = postgres ? "sv_hours" : "supervisor";
let seconds = 99;
let setTime = async (n: number) => {
  seconds = n;
};
let create = (history: Buffer | undefined, binding: CustodyBinding): Promise<RecordingStore> =>
  openRecordingStore(join(folder, "test.sqlite"), pins, history, () => seconds, binding);
let activate = (binding: CustodyBinding, prefix: PrefixStore, marker: ActivationPin) =>
  activateSQLiteWindow(join(folder, "test.sqlite"), pins, binding, prefix, marker);
let recover = (
  binding: CustodyBinding,
  prefix: PrefixStore,
  prior: ReturnType<SQLiteCustody["snapshot"]>,
) => recoverSQLiteAcknowledgment(join(folder, "test.sqlite"), pins, binding, prefix, prior);
let loseWinner = false;
let loseAck = false;
let interruptFreeze = false;
let finish = async () => {};
if (postgres) {
  const { install, connect } = await import("../deploy/postgres/transfer-fixture.ts");
  const {
    activatePostgresWindow,
    grantFormat2,
    openPostgresRecordingStore,
    recoverPostgresAcknowledgment,
  } = await import("../deploy/postgres/format2.ts");
  const owner = connect("sv_owner"),
    pool = connect(writer);
  await install(owner);
  await owner.query(`CREATE ROLE sv_hours LOGIN;
    CREATE TABLE sv_format2.test_clock(seconds bigint NOT NULL);
    INSERT INTO sv_format2.test_clock VALUES (99);
    CREATE OR REPLACE FUNCTION sv_format2.clock() RETURNS bigint LANGUAGE sql VOLATILE
      SET search_path=pg_catalog,pg_temp AS $$ SELECT seconds FROM sv_format2.test_clock $$`);
  await grantFormat2(owner, writer, "guarded");
  create = (history, binding) => openPostgresRecordingStore(pool, pins, history, binding);
  recover = (binding, prefix, prior) =>
    recoverPostgresAcknowledgment(pool, pins, binding, prefix, prior);
  setTime = async (n) => {
    await owner.query("UPDATE sv_format2.test_clock SET seconds=$1", [n]);
  };
  activate = async (binding, prefix, marker) => {
    await assert.rejects(activatePostgresWindow(pool, pins, binding, prefix, marker), {
      message: "activation-authority",
    });
    await assert.rejects(
      pool.query("UPDATE sv_format2.election SET closes=251"),
      /permission denied/,
    );
    await activatePostgresWindow(owner, pins, binding, prefix, marker);
  };
  finish = async () => {
    await Promise.all([owner.end(), pool.end()]);
  };
}
async function open(initial?: Buffer) {
  const custody = openSqliteCustody(
    join(folder, "reservation.sqlite"),
    pins,
    initial ? { writer, head } : undefined,
  );
  const authority: SQLiteCustody = {
    ...custody,
    change(prior, action) {
      if (loseAck && action.kind === "acknowledge") throw Error("ack-outage");
      const state = custody.change(prior, action);
      if (loseWinner && action.kind === "retain") throw Error("winner-reply-lost");
      return state;
    },
  };
  const journal = await openPrefix(join(folder, "prefix.sqlite"), pins, initial);
  const prefix = {
    ...journal,
    async freeze(expected: Parameters<PrefixStore["freeze"]>[0]) {
      if (interruptFreeze) throw Error("retained-freeze-offline");
      await journal.freeze(expected);
    },
    async retain(history: Buffer) {
      if (interruptRetention) throw Error("retention-interrupted");
      return journal.retain(history);
    },
  };
  const store = withRetention(await create(initial, { authority, writer }), pins, prefix);
  const args = [folder, pins, writer, authority, prefix, keys] as const;
  await checkAdmissionSigner(...args);
  assert(store.installSchedule);
  return {
    store,
    authority,
    prefix,
    sign: createAdmissionSigner(...args),
    install: store.installSchedule,
    close() {
      store.close();
      prefix.close();
      authority.close();
    },
  };
}
try {
  let poll = await open(before);
  try {
    await assert.rejects(poll.install(head, body, def, poll.sign), { message: "outside-window" });
    await setTime(199);
    await assert.rejects(poll.install({ ...head, root: "00".repeat(32) }, body, def, poll.sign), {
      message: "stale-head",
    });
    await assert.rejects(poll.install(head, body, item(fields, 42), poll.sign));
    assert.equal(poll.authority.snapshot().pending, null);
    assert.deepEqual(calls, []);
    await assert.rejects(
      poll.install(head, body, def, async () => note),
      { message: "witness-signer-mismatch" },
    );
    assert.equal(poll.authority.snapshot().pending, null);
    interruptBeforeGrant = true;
    await assert.rejects(poll.install(head, body, def, poll.sign), { message: "interrupted" });
    interruptBeforeGrant = false;
    assert.equal(poll.authority.snapshot().pending?.position, 8);
    await assert.rejects(poll.store.reissue(head, item(fields, 29), item(fields, 5), poll.sign), {
      message: "recording-pending",
    });
    await assert.rejects(poll.store.resume(poll.sign), { message: "schedule-install-pending" });
    assert.deepEqual(calls, []);
  } finally {
    poll.close();
  }
  await setTime(225);
  poll = await open();
  try {
    interruptRetention = true;
    await assert.rejects(poll.install(head, body, def, poll.sign), {
      message: "retention-interrupted",
    });
    assert.deepEqual((await poll.prefix.read()).history, before);
    assert.equal(poll.authority.snapshot().head.size, 9);
    interruptRetention = false;
    assert.deepEqual(calls, [origin, name]);
    assert.equal(poll.authority.snapshot().pending, null);
  } finally {
    poll.close();
  }
  keysEnabled = false;
  poll = await open();
  try {
    const serial = poll.authority.snapshot().serial;
    const result = await poll.install(head, body, def, poll.sign);
    assert.deepEqual(result.history, after);
    assert.deepEqual((await poll.prefix.read()).history, after);
    assert.deepEqual([result.opens, result.oldCloses, result.closes], [100, 200, 250]);
    assert.deepEqual((await poll.install(head, body, def, poll.sign)).history, after);
    await assert.rejects(poll.install({ ...head, size: head.size + 1 }, body, def, poll.sign), {
      message: "stale-head",
    });
    await assert.rejects(poll.store.head(), { message: "class.unsupported" });
    await assert.rejects(poll.store.freeze({ size: result.position + 1, root: result.root }), {
      message: "class.unsupported",
    });
    assert.equal(poll.authority.snapshot().freeze, "open");
    assert.equal((await poll.prefix.state()).frozen, false);
    assert.equal(poll.authority.snapshot().serial, serial);
    assert.deepEqual(calls, [origin, name]);
    const marker = { size: 9, digest: hash("sha256", after) };
    const binding = { writer, authority: poll.authority };
    await assert.rejects(activate(binding, poll.prefix, { ...marker, digest: "00".repeat(32) }), {
      message: "schedule-mismatch",
    });
    const older = await openPrefix(join(folder, "unadvanced.sqlite"), pins, before);
    try {
      await assert.rejects(activate(binding, older, marker), { message: "stale-prefix" });
    } finally {
      older.close();
    }
    await activate(binding, poll.prefix, marker);
    const restored = await openPrefix(join(folder, "unadvanced.sqlite"), pins);
    const stale = withRetention(await create(undefined, binding), pins, restored);
    try {
      await assert.rejects(stale.head(), { message: "stale-prefix" });
    } finally {
      stale.close();
      restored.close();
    }
    await activate(binding, poll.prefix, marker);
    await assert.rejects(poll.store.head(), { message: "schedule-mismatch" });
  } finally {
    poll.close();
  }
  poll = await open();
  try {
    keysEnabled = true;
    currentNote = readNote(item(fields, 45));
    const installed = await poll.store.head();
    assert.deepEqual(installed.history, after);
    await setTime(225);
    loseWinner = true;
    // Observe the same recording promise the HTTP route awaits. The custodian
    // keeps the winner even when the caller loses its acknowledgment.
    let attempt: ReturnType<RecordingStore["record"]> | undefined;
    const recording: RecordingStore = {
      ...poll.store,
      record: (...args) => (attempt = poll.store.record(...args)),
    };
    await withScheduleVoter(pins, recording, poll.sign, async (voter) => {
      await voter.head(installed, after);
      await voter.cast(installed, ballot, 500, "service-failed");
    });
    assert(attempt);
    await assert.rejects(attempt, { message: "winner-reply-lost" });
    const prior = poll.authority.snapshot();
    assert.equal(prior.signer?.revision, 5);
    assert(prior.winner);
    assert.deepEqual((await poll.prefix.read()).history, after);
    poll.close();
    keysEnabled = false;
    loseWinner = false;
    poll = await open();
    loseAck = true;
    await assert.rejects(poll.store.record(installed, ballot, poll.sign), {
      message: "ack-outage",
    });
    loseAck = false;
    const binding = { authority: poll.authority, writer };
    await recover(binding, poll.prefix, prior);
    await recover(binding, poll.prefix, prior);
    await withScheduleVoter(pins, poll.store, poll.sign, async (voter) => {
      await voter.cast(installed, ballot, 200, item(prefixes, 2));
      const acknowledged = await poll.store.head();
      assert.equal(acknowledged.size, installed.size + 1);
      await voter.head(acknowledged, item(prefixes, 2));
    });
    assert.deepEqual(
      (await poll.store.record(installed, ballot, poll.sign)).history,
      item(prefixes, 2),
    );
    assert.deepEqual(calls, [origin, name, origin, name]);
  } finally {
    poll.close();
  }
  await checkScheduleClock(
    folder,
    pins,
    writer,
    before,
    after,
    item(prefixes, 2),
    setTime,
    async () => {
      const stopped = await open();
      try {
        await assert.rejects(stopped.store.head(), { message: "stale-prefix" });
      } finally {
        stopped.close();
      }
    },
    postgres,
  );
  poll = await open();
  try {
    const latest = await poll.store.head();
    assert.deepEqual(latest.history, item(prefixes, 2));
    await assert.rejects(poll.store.freeze(latest), { message: "still-open" });
    assert.equal(poll.authority.snapshot().freeze, "open");
    assert.equal((await poll.prefix.state()).frozen, false);
    await setTime(250);
    await withScheduleVoter(pins, poll.store, poll.sign, async (voter) => {
      // A retained receipt is still available at close. The original opening
      // ballot, carried in the initial history, has no receipt in this recorder.
      await voter.cast(latest, ballot, 200, item(prefixes, 2));
      await voter.cast(latest, submission(0, 7), 409, "outside-window");
      await voter.head(latest, item(prefixes, 2));
    });
    await assert.rejects(poll.store.record(latest, Buffer.of(1), poll.sign), {
      message: "outside-window",
    });
    await setTime(249);
    await assert.rejects(poll.store.record(latest, Buffer.of(1), poll.sign), {
      message: "outside-window",
    });
    await setTime(250);
    await assert.rejects(poll.store.freeze({ ...latest, root: "00".repeat(32) }), {
      message: "stale-head",
    });
    interruptFreeze = true;
    await assert.rejects(poll.store.freeze(latest), { message: "retained-freeze-offline" });
    assert.equal(poll.authority.snapshot().freeze, "intent");
    assert.equal((await poll.store.state()).frozen, true);
    assert.equal((await poll.prefix.state()).frozen, false);
    poll.close();
    poll = await open();
    interruptFreeze = false;
    await setTime(249);
    await assert.rejects(poll.store.record(latest, Buffer.of(1), poll.sign), {
      message: "recording-frozen",
    });
    const frozen = await poll.store.freeze(latest);
    assert.deepEqual(frozen.history, latest.history);
    assert.equal((await poll.prefix.state()).frozen, true);
    assert.equal(poll.authority.snapshot().freeze, "frozen");
    poll.close();
    poll = await open();
    assert.deepEqual((await poll.store.freeze(latest)).history, latest.history);
    assert.equal((await poll.store.state()).frozen, true);
    assert.deepEqual(calls, [origin, name, origin, name]);
  } finally {
    poll.close();
  }

  const backend = {
    writer,
    open: (_pins: typeof pins, history: Buffer, binding: CustodyBinding) =>
      create(history, binding),
    reopen: (_pins: typeof pins, binding: CustodyBinding) => create(undefined, binding),
  };
  const resume = () =>
    openPollRecording(
      folder,
      pins,
      before,
      backend,
      true,
      item(fields, 72).toString("hex"),
      item(fields, 73).toString("hex"),
      keys,
    );
  let archived: { head: Head; tally: Buffer };
  let hosted = await resume();
  try {
    const latest = await hosted.store.state();
    assert(latest.frozen);
    assert.deepEqual(latest.history, item(prefixes, 2));
    const invoked: string[] = [];
    function signedRow(stage: string, offset: number) {
      assert(keysEnabled, "unexpected fresh signature on restart");
      invoked.push(stage);
      return { entry: item(fields, offset), body: item(fields, offset + 1) };
    }
    const ops = {
      voting: () => signedRow("voting", 64),
      canvass: () => signedRow("canvass", 66),
      count() {
        currentNote = readNote(item(fields, 71));
        return signedRow("count", 69);
      },
    };
    const verify = (command: string, packet: Buffer) => {
      const reply = runPublicVerifier(
        ".lake/build/bin/safevote",
        [command, "test", pin, election],
        packet,
        1 << 20,
      );
      if (reply.error) throw reply.error;
      assert.equal(reply.status, 0, reply.stdout.toString() + reply.stderr.toString());
      return fieldsOf(parse(reply.stdout.toString()));
    };
    keysEnabled = true;
    currentNote = readNote(item(fields, 68));
    // The voters saved revision-one receipts on opposite sides of the signed extension.
    const trackers = [7, 9].map((position) => entryTracker(item(view.rules.entries, position)));
    assert.notDeepEqual(trackers[0], trackers[1]);
    const finishHead = (expected: Head) => hosted.finish(expected, ops);
    let result;
    if (operatorPage) {
      const { finishScheduleOnPage } = await import("./schedule-browser.ts");
      const { electionService } = await import("../remote/format2/service.ts");
      result = await finishScheduleOnPage({
        directory: join(folder, "organizer"),
        pins,
        head: latest,
        service: electionService(hosted.store, hosted.witness),
        definition: def,
        body: item(fields, 29),
        credential: item(fields, 5),
        trackers,
        finish: finishHead,
        finalRoot(tally) {
          const root = verify("verify-amended-tally", tally)["root"];
          assert(typeof root === "string");
          return root;
        },
      });
    } else {
      result = await finishHead(latest);
    }
    const { closed } = result;
    assert.equal(closed.toString("ascii", 0, 4), "SVC1");
    const reviewed = verify("verify-amended-canvass", closed);
    assert.equal(reviewed["size"], 12);
    assert.equal(reviewed["votingRoot"], latest.root);
    assert.deepEqual(
      itemsOf(reviewed["selected"])
        .map((value) => {
          const row = fieldsOf(value);
          return [row["position"], row["state"], row["parts"]];
        })
        .toSorted((a, b) => Number(a[0]) - Number(b[0])),
      [
        [7, 0, ["city"]],
        [9, 1, ["city"]],
      ],
    );
    assert.equal(result.tally.toString("ascii", 0, 4), "SVX1");
    assert.deepEqual(await operationReport(pins, latest, result.tally), {
      counted: 2,
      totals: [2, 0],
    });
    await assert.rejects(operationReport(pins, head, result.tally), { message: "stale-head" });
    const report = verify("verify-amended-tally", result.tally);
    assert.equal(report["canvassRoot"], reviewed["canvassRoot"]);
    assert.equal(report["size"], 13);
    assert.equal(report["counted"], 2);
    assert.deepEqual(report["contests"], [
      {
        id: "city",
        unknown: [],
        groups: [{ cells: [{ unit: "ward", category: "voter" }], ballots: 2, totals: [2, 0] }],
      },
    ]);
    for (const tracker of trackers) {
      const receipt = { pin, code: election, tracker: tracker.toString("hex"), revision: 1 };
      const request = receiptRequest(result.tally, receipt);
      assert(request.amended);
      const reply = await verifyAmendedReceipt(
        ".lake/build/bin/safevote",
        "test",
        Buffer.from(pin, "hex"),
        Buffer.from(election, "hex"),
        request.input,
      );
      assert.deepEqual(parse(new TextDecoder().decode(reply)), {
        status: "selected",
        parts: ["city"],
        size: 13,
        root: report["root"],
        unchecked: [],
      });
    }
    assert.deepEqual(invoked, ["voting", "canvass", "count"]);
    assert.deepEqual(calls, [origin, name, origin, name, origin, name, origin, name]);
    keysEnabled = false;
    hosted.close();
    hosted = await resume();
    assert.deepEqual(await hosted.finish(latest, ops), result);
    archived = { head: latest, tally: result.tally };
    assert.deepEqual(invoked, ["voting", "canvass", "count"]);
  } finally {
    hosted.close();
  }
  await checkAmendedRetention(folder, pins, archived.head, archived.tally);
  console.log(
    "Verified amended public delivery and separately retained archive at both signed cutoffs.",
  );
  console.log(
    "Recovered the HTTP cast at 225 with its exact signed history, refused a cast at 250, and reproduced the signed amended canvass and tally after restarting the frozen poll.",
  );
} finally {
  await finish();
  rmSync(folder, { recursive: true, force: true });
}
