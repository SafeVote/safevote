// The two prepared signatures come from a real, freshly signed checkpoint.
// The durable per-key signer must request exactly those signed messages.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createAdmissionSigner, checkAdmissionSigner } from "../remote/format2/admission-signer.ts";
import type { CustodyBinding } from "../remote/format2/custody-dispatch.ts";
import type { RecordingStore } from "../remote/format2/coordinator.ts";
import { openRecordingStore } from "../remote/format2/store.ts";
import { withRetention } from "../remote/format2/retained-store.ts";
import { openSqliteCustody } from "../remote/format2/sqlite-custody.ts";
import { openPrefix } from "../remote/format2/prefix.ts";
import {
  frame,
  operatorField,
  verifiedWindowHead,
  checkSchedule,
  proposeSchedule,
  schedulePayload,
} from "../remote/format2/recording.ts";
import { checkedCheckpointKeys } from "../remote/format2/witness-signer.ts";
import { readNote, signedMessage } from "./reference/log.ts";
import { amendedFixture } from "./amended-fixture.ts";
import { parseDefinitionLines } from "./definition-fixture.ts";
import { item } from "./helpers.ts";

const fields = parseDefinitionLines(
  execFileSync(process.execPath, ["tests/generate-views.ts", "--schedule-example", "install"], {
    encoding: "utf8",
    maxBuffer: 8 << 20,
  }),
);
const { pin, election, prefixes } = amendedFixture(fields);
const pins = { definition: pin, election };
const before = item(prefixes, 0);
const after = item(prefixes, 1);
const head = await verifiedWindowHead(pins, before);
const body = item(fields, 39),
  def = item(fields, 40),
  payload = schedulePayload(body),
  note = item(fields, 44);
const proposed = await proposeSchedule(pins, before, payload, def);
const { text, lines } = readNote(note);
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
  const line = item(lines, index);
  const bytes = Buffer.from(line.signature);
  return {
    publicKey,
    async sign(message: Uint8Array) {
      assert(keysEnabled);
      assert.deepEqual(
        Buffer.from(message),
        Buffer.from(signedMessage("subtree/v1", line.name, Number(bytes.readBigUInt64BE()), text)),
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
    return Number(Buffer.from(item(lines, 0).signature).readBigUInt64BE());
  },
});
const folder = mkdtempSync(join(tmpdir(), "sv-schedule-install-"));
const writer = "sv_hours";
let seconds = 99;
let setTime = async (n: number) => {
  seconds = n;
};
let create = (history: Buffer | undefined, binding: CustodyBinding): Promise<RecordingStore> =>
  openRecordingStore(join(folder, "record.sqlite"), pins, history, () => seconds, binding);
let finish = async () => {};
if (process.argv[2]) {
  const { install, connect } = await import("../deploy/postgres/transfer-fixture.ts");
  const { grantFormat2, openPostgresRecordingStore } =
    await import("../deploy/postgres/format2.ts");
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
  setTime = async (n) => {
    await owner.query("UPDATE sv_format2.test_clock SET seconds=$1", [n]);
  };
  finish = async () => {
    await Promise.all([owner.end(), pool.end()]);
  };
}
async function open(initial?: Buffer) {
  const authority = openSqliteCustody(
    join(folder, "custody.sqlite"),
    pins,
    initial ? { writer, head } : undefined,
  );
  const journal = await openPrefix(join(folder, "prefix.sqlite"), pins, initial);
  const prefix = {
    ...journal,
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
    assert.equal(poll.authority.snapshot().serial, serial);
    assert.deepEqual(calls, [origin, name]);
  } finally {
    poll.close();
  }
  console.log(
    "Installed the signed closing extension from its timely reservation after restart; exact retry used no keys.",
  );
} finally {
  await finish();
  rmSync(folder, { recursive: true, force: true });
}
