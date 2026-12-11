// Storage-level checks. The caller supplies an acknowledged freeze and
// already verified row bytes. No signing or election decisions happen here.
import assert from "node:assert/strict";
import { once } from "node:events";
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdtempSync,
  readFileSync,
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
  requestLimit,
  responseLimit,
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
    const schema = new DatabaseSync(path, { readOnly: true });
    try {
      assert.equal(schema.prepare("PRAGMA user_version").get()?.["user_version"], 3);
    } finally {
      schema.close();
    }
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
  function step(prior: CloseState, action: CloseAction, observed = prior) {
    const db = open(path, pins, authority);
    try {
      assert.equal(db.id, id);
      assert.equal(db.reservationId, authority.id);
      assert.deepEqual(db.snapshot(), observed);
      return db.change(prior, action);
    } finally {
      db.close();
    }
  }
  // Earlier ledgers cannot establish that the additional slots are empty.
  // Preserve their files even when explicit provisioning is attempted.
  for (const version of [1, 2]) {
    const legacy = join(dir, `legacy-${version}.sqlite`);
    copyFileSync(path, legacy);
    const missing = ["guardians", "counts", "count_witness"];
    if (version === 1) missing.push("canvass", "close_witness");
    const drop = missing.flatMap((name) =>
      ["ack", "request", "response"].map(
        (field) => `ALTER TABLE close_custody DROP COLUMN ${name}_${field};`,
      ),
    );
    edit(legacy, `PRAGMA user_version=${version}; ${drop.join(" ")}`);
    const old = readFileSync(legacy);
    assert.throws(() => open(legacy, pins, authority), invalid);
    assert.throws(() => open(legacy, pins, authority, true), { code: "EEXIST" });
    assert.deepEqual(readFileSync(legacy), old);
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
    "PRAGMA user_version=1",
    "PRAGMA user_version=2",
    "PRAGMA user_version=4",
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
  let current = step(
    {
      ...pending,
      serial: 6,
      voting: { request: voting.request, response: winner, acknowledged: true },
    },
    finish,
  );
  const later = [
    { stage: "canvass", request: Buffer.of(5, 0, 6), response: Buffer.of(7, 8) },
    { stage: "close-witness", request: Buffer.of(9, 10), response: Buffer.of(0, 11, 12) },
    { stage: "guardians", request: Buffer.of(13, 14), response: Buffer.of(15, 16) },
    { stage: "counts", request: Buffer.of(17, 18), response: Buffer.of(19, 20, 0, 21) },
    { stage: "count-witness", request: Buffer.of(22, 23), response: Buffer.of(24, 25) },
  ] as const;
  assert.throws(
    () => step(current, { kind: "begin", stage: "close-witness", request: later[1].request }),
    mismatch,
  );
  for (const { stage, request, response } of later) {
    const serial = current.serial;
    const begin = { kind: "begin", stage, request } as const;
    const retained = { kind: "retain", stage, request, response } as const;
    const acknowledged = { kind: "acknowledge", stage, request, response } as const;
    const started = step(current, begin);
    assert.deepEqual(started, {
      ...current,
      serial: serial + 1,
      [stage]: { request, response: null, acknowledged: false },
    });
    assert.throws(() => step(current, retained, started), mismatch);
    assert.throws(() => step(started, acknowledged), mismatch);
    if (stage === "counts") {
      // A partial batch must roll back to the durable intent. A later
      // attempt can retain the complete batch, never a prefix of it.
      edit(
        path,
        `CREATE TRIGGER truncate_batch AFTER UPDATE ON close_custody
        BEGIN UPDATE close_custody SET counts_response=substr(NEW.counts_response,1,2); END`,
      );
      assert.throws(() => step(started, retained), invalid);
      edit(path, "DROP TRIGGER truncate_batch");
    }
    const kept = step(started, retained);
    assert.deepEqual(kept, {
      ...started,
      serial: serial + 2,
      [stage]: { request, response, acknowledged: false },
    });
    const other = Buffer.of(255);
    assert.deepEqual(step(kept, { ...retained, response: other }), kept);
    assert.throws(() => step(kept, { ...acknowledged, response: other }), mismatch);
    if (stage === "count-witness") {
      edit(
        path,
        `CREATE TRIGGER drop_ack BEFORE UPDATE ON close_custody
        WHEN NEW.count_witness_ack=1 BEGIN SELECT RAISE(IGNORE); END`,
      );
      assert.throws(() => step(kept, acknowledged), invalid);
      edit(path, "DROP TRIGGER drop_ack");
    }
    current = step(kept, acknowledged);
    assert.deepEqual(current, {
      ...kept,
      serial: serial + 3,
      [stage]: { request, response, acknowledged: true },
    });
    assert.deepEqual(step(current, acknowledged), current);
  }

  for (const { stage } of later) {
    const name = stage.replace("-", "_");
    for (const assignment of [
      `${name}_ack=0`,
      `${name}_request=x'01'`,
      `${name}_response=x'02'`,
      `${name}_request=zeroblob(${requestLimit(stage) + 1})`,
      `${name}_response=zeroblob(${responseLimit(stage) + 1})`,
    ]) {
      const damaged = join(dir, "damaged.sqlite");
      copyFileSync(path, damaged);
      edit(damaged, `UPDATE close_custody SET ${assignment}`);
      assert.throws(() => open(damaged, pins, authority), invalid, assignment);
    }
  }
  const final = open(path, pins, authority);
  try {
    const done = final.snapshot();
    assert.equal(done.serial, 21);
    assert.deepEqual(done, current);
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
      "SQLite close custody checked seven stages, restarts, competing winners, bindings and corruption.",
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
