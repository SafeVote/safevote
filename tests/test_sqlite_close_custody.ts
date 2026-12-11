// Storage-level checks. The caller supplies an acknowledged freeze and
// already verified row bytes. No signing or election decisions happen here.
import assert from "node:assert/strict";
import { once } from "node:events";
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdtempSync,
  renameSync,
  rmSync,
  statSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { parentPort, Worker } from "node:worker_threads";
import {
  initialClose,
  type CloseAction,
  type CloseState,
} from "../remote/format2/close-custody.ts";
import { advanceCustody, initialCustody } from "../remote/format2/reservation-custody.ts";
import { openSqliteCustody, type SQLiteCustody } from "../remote/format2/sqlite-custody.ts";
import { openSqliteCloseCustody as open } from "../remote/format2/sqlite-close-custody.ts";

const pins = { definition: "01".repeat(32), election: "02".repeat(32) };
const head = { size: 12, root: "03".repeat(32) };
const start = initialCustody(pins, "sv_writer", head);
const intent = advanceCustody(start, { kind: "begin-freeze", head });
const frozen = advanceCustody(intent, { kind: "acknowledge-freeze", head });
const mismatch = { message: "custody-mismatch" };
const invalid = { message: "invalid-custody" };
const freeze = { stage: "freeze", request: Buffer.of(0, 1, 0, 2) } as const;
const voting = { stage: "voting", request: Buffer.of(3, 0, 4) } as const;
const sentinel = Buffer.of(1);

function edit(path: string, sql: string) {
  const db = new DatabaseSync(path);
  try {
    db.exec(sql);
  } finally {
    db.close();
  }
}

// Two connections first read the same durable voting intent. Neither
// proposes a response until both have reported their prior serial.
async function race(path: string) {
  const peers = ["01", "02"].map(
    (id) => new Worker(new URL(import.meta.url), { argv: [path, id] }),
  );
  try {
    const messages = () =>
      Promise.all(
        peers.map(async (peer) => {
          const value: unknown = (await once(peer, "message"))[0];
          return value;
        }),
      );
    assert.deepEqual(await messages(), [4, 4]);
    const results = messages();
    for (const peer of peers) peer.postMessage("retain", []);
    const replies = await results;
    assert.equal(replies.filter((reply) => reply === "custody-mismatch").length, 1);
    const winner = replies.find((reply) => reply !== "custody-mismatch");
    assert(winner === "01" || winner === "02");
    return Buffer.from(winner, "hex");
  } finally {
    await Promise.all(peers.map((peer) => peer.terminate()));
  }
}

function seed(path: string) {
  const db = openSqliteCustody(path, pins, { writer: start.writer, head });
  db.change(start, { kind: "begin-freeze", head });
  db.change(intent, { kind: "acknowledge-freeze", head });
  return db;
}

async function exercise(dir: string, authority: SQLiteCustody) {
  const path = join(dir, "close.sqlite");
  assert.throws(() => open(path, pins, authority), { code: "ENOENT" });
  assert.throws(
    () => open(path, pins, { id: authority.id, snapshot: () => intent }, true),
    mismatch,
  );
  assert.throws(
    () => open(path, { ...pins, definition: pins.election }, authority, true),
    mismatch,
  );
  assert(!existsSync(path));
  const first = open(path, pins, authority, true);
  const id = first.id;
  const initial = initialClose(frozen);
  try {
    assert.match(id, /^[0-9a-f]{64}$/);
    assert.equal(first.reservationId, authority.id);
    assert.equal(statSync(path).mode & 0o077, 0);
    assert.deepEqual(first.snapshot(), initial);
    assert.throws(() => open(path, pins, authority, true), { code: "EEXIST" });
    assert.throws(() => open(path, { ...pins, election: pins.definition }, authority), mismatch);
    const other = seed(join(dir, "other.sqlite"));
    try {
      assert.deepEqual(other.snapshot(), authority.snapshot());
      assert.notEqual(other.id, authority.id);
      assert.throws(() => open(path, pins, other), mismatch);
    } finally {
      other.close();
    }
    for (const wrong of [
      start,
      intent,
      advanceCustody(frozen, { kind: "fence" }),
      { ...frozen, writer: "sv_other" },
      { ...frozen, head: { ...head, root: pins.definition } },
      { ...frozen, pins: { ...pins, definition: pins.election } },
    ]) {
      assert.throws(() => open(path, pins, { id: authority.id, snapshot: () => wrong }), mismatch);
    }
    assert.deepEqual(first.snapshot(), initial);
  } finally {
    first.close();
  }
  assert.throws(() => first.snapshot(), /custody-closed/);

  // Drop every handle after each successful compare-and-swap.
  function step(prior: CloseState, action: CloseAction) {
    const db = open(path, pins, authority);
    try {
      assert.equal(db.id, id);
      assert.equal(db.reservationId, authority.id);
      assert.deepEqual(db.snapshot(), prior);
      return db.change(prior, action);
    } finally {
      db.close();
    }
  }
  const bytes = Buffer.from(freeze.request);
  const begun = step(initial, { kind: "begin", ...freeze, request: bytes });
  bytes.fill(255);
  assert.deepEqual(begun.freeze, { request: freeze.request, response: null, acknowledged: false });
  const chosen = step(begun, { kind: "retain", ...freeze, response: sentinel });
  assert.deepEqual(chosen.freeze, {
    request: freeze.request,
    response: sentinel,
    acknowledged: false,
  });
  const ack = step(chosen, { kind: "acknowledge", ...freeze, response: sentinel });
  assert.deepEqual(ack.freeze, { request: freeze.request, response: sentinel, acknowledged: true });
  const pending = step(ack, { kind: "begin", ...voting });
  assert.deepEqual(pending.voting, {
    request: voting.request,
    response: null,
    acknowledged: false,
  });
  const backup = join(dir, "pending.sqlite");
  copyFileSync(path, backup);
  const winner = await race(path);
  const loser = Buffer.of(winner[0] === 1 ? 2 : 1);
  const finish = { kind: "acknowledge", ...voting, response: winner } as const;
  const db = open(path, pins, authority);
  try {
    const saved = db.snapshot();
    assert.deepEqual(saved, {
      ...pending,
      serial: 5,
      voting: { request: voting.request, response: winner, acknowledged: false },
    });
    assert.throws(() => db.change(pending, finish), mismatch);
    const fork = db.snapshot();
    assert(fork.voting);
    fork.voting.response = loser;
    assert.throws(() => db.change(fork, finish), mismatch);
    // A fresh losing caller gets the original winner and cannot acknowledge its own reply.
    const result = db.change(saved, { kind: "retain", ...voting, response: loser });
    assert.deepEqual(result, saved);
    result.voting?.response?.fill(0);
    assert.throws(() => db.change(saved, { ...finish, response: loser }), mismatch);
    assert.deepEqual(db.snapshot(), saved);

    edit(
      path,
      `CREATE TRIGGER rewrite AFTER UPDATE ON close_custody
      BEGIN UPDATE close_custody SET voting_response=x'00'; END`,
    );
    assert.throws(() => db.change(saved, finish), invalid);
    edit(path, "DROP TRIGGER rewrite");
    assert.deepEqual(db.snapshot(), saved);
    const done = db.change(saved, finish);
    assert.deepEqual(done, {
      ...saved,
      serial: 6,
      voting: { request: voting.request, response: winner, acknowledged: true },
    });
  } finally {
    db.close();
  }

  for (const sql of [
    "DELETE FROM close_custody",
    "PRAGMA user_version=0",
    "UPDATE close_custody SET authority_id=lower(hex(randomblob(32)))",
    "UPDATE close_custody SET reservation_id=lower(hex(randomblob(32)))",
    "UPDATE close_custody SET writer='sv_other'",
    "UPDATE close_custody SET freeze_request=x'01'",
    "UPDATE close_custody SET voting_request=x'02'",
    "UPDATE close_custody SET voting_response=x'03'",
    "UPDATE close_custody SET voting_ack=0",
    "UPDATE close_custody SET voting_request=x'0300', voting_response=CAST(x'04'||voting_response AS BLOB)",
    "UPDATE close_custody SET checksum=hex(zeroblob(32))",
  ]) {
    const damaged = join(dir, "damaged.sqlite");
    copyFileSync(path, damaged);
    edit(damaged, sql);
    assert.throws(() => open(damaged, pins, authority), invalid, sql);
  }
  // Make an internally consistent alternative at serial 6 using the
  // other reply. No checksum, authority identifier or pins are forged.
  const branch = join(dir, "branch.sqlite");
  copyFileSync(backup, branch);
  const rival = open(branch, pins, authority);
  try {
    const retained = rival.change(pending, { kind: "retain", ...voting, response: loser });
    assert.equal(rival.change(retained, { ...finish, response: loser }).serial, 6);
  } finally {
    rival.close();
  }
  for (const source of [backup, branch]) {
    // Neither a lower serial nor a conflicting winner at the same serial
    // can replace the row an open handle has already observed.
    const restored = join(dir, "restored.sqlite");
    copyFileSync(path, restored);
    const live = open(restored, pins, authority);
    try {
      const sql = new DatabaseSync(restored);
      try {
        sql.prepare("ATTACH DATABASE ? AS old").run(source);
        sql.exec(`BEGIN IMMEDIATE; DELETE FROM close_custody;
          INSERT INTO close_custody SELECT * FROM old.close_custody; COMMIT`);
      } finally {
        sql.close();
      }
      assert.throws(() => live.snapshot(), mismatch);
      renameSync(source, restored);
      assert.throws(() => live.snapshot(), invalid);
    } finally {
      live.close();
    }
  }
  const final = open(path, pins, authority);
  try {
    const done = final.snapshot();
    assert.equal(done.serial, 6);
    assert.deepEqual(done.voting, {
      request: voting.request,
      response: winner,
      acknowledged: true,
    });
    assert.deepEqual(final.change(done, finish), done);
    chmodSync(path, 0o644);
    assert.throws(() => final.snapshot(), invalid);
    chmodSync(path, 0o600);
    // Fence through a separate handle after the close store has opened.
    const peer = openSqliteCustody(join(dir, "authority.sqlite"), pins);
    try {
      peer.change(frozen, { kind: "fence" });
      assert.throws(() => final.snapshot(), mismatch);
      assert.throws(() => final.change(done, finish), mismatch);
      assert.throws(() => open(path, pins, peer), mismatch);
    } finally {
      peer.close();
    }
  } finally {
    final.close();
  }
}

const channel = parentPort;
if (channel) {
  const [, , path, id] = process.argv;
  assert(path && id);
  const authority = openSqliteCustody(join(dirname(path), "authority.sqlite"), pins);
  const db = open(path, pins, authority);
  const prior = db.snapshot();
  channel.once("message", () => {
    try {
      db.change(prior, { kind: "retain", ...voting, response: Buffer.from(id, "hex") });
      channel.postMessage(id, []);
    } catch (error) {
      assert(error instanceof Error && error.message === "custody-mismatch");
      channel.postMessage(error.message, []);
    } finally {
      db.close();
      authority.close();
    }
  });
  channel.postMessage(prior.serial, []);
} else {
  const dir = mkdtempSync(join(tmpdir(), "sv-close-custody-"));
  try {
    const authority = seed(join(dir, "authority.sqlite"));
    try {
      await exercise(dir, authority);
    } finally {
      authority.close();
    }
    console.log(
      "SQLite close custody checked restarts, competing winners, wrong bindings and corruption.",
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
