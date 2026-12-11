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
import { frame } from "../remote/format2/recording.ts";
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
function countRequest(n: number) {
  const statements = Array.from({ length: n }, (_, i) => frame(Buffer.of(i)));
  return Buffer.concat([
    frame(sentinel),
    frame(Buffer.from("counts")),
    n ? frame(Buffer.concat(statements)) : Buffer.alloc(4),
  ]);
}
function pair(value: number) {
  return Buffer.concat([frame(Buffer.of(value)), frame(Buffer.of(value + 1))]);
}
const counts = { stage: "counts", request: countRequest(2) } as const;
function append(index: number, value: number) {
  return { kind: "append", ...counts, index, response: pair(value) } as const;
}
const batch = Buffer.concat([pair(1), pair(2)]);
const compact = { kind: "retain", ...counts, response: batch } as const;

function edit(path: string, sql: string) {
  const db = new DatabaseSync(path);
  try {
    db.exec(sql);
  } finally {
    db.close();
  }
}

// Two connections first read the same voting or count intent. Neither
// proposes a response until both have reported their prior serial.
async function race(path: string, serial = 4) {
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
    assert.deepEqual(await messages(), [serial, serial]);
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

// Replace a live database with a coherent checkpoint without changing the inode.
function restore(path: string, source: string) {
  const sql = new DatabaseSync(path);
  try {
    sql.prepare("ATTACH DATABASE ? AS old").run(source);
    sql.exec(`BEGIN IMMEDIATE; DELETE FROM close_custody; DELETE FROM count_prefix;
      INSERT INTO close_custody SELECT * FROM old.close_custody;
      INSERT INTO count_prefix SELECT * FROM old.count_prefix; COMMIT`);
  } finally {
    sql.close();
  }
}

async function prefixChecks(path: string, authority: SQLiteCustody, pendingCounts: CloseState) {
  const racePath = path + ".race";
  copyFileSync(path, racePath);
  const winner = await race(racePath, 16);
  const view = open(racePath, pins, authority);
  try {
    const one = view.snapshot();
    assert.deepEqual(one, { ...pendingCounts, countPrefix: [pair(Number(winner[0]))] });
    assert.throws(() => view.change(pendingCounts, append(0, 3)), mismatch);
    assert.throws(() => view.change({ ...one, countPrefix: [pair(3)] }, append(1, 2)), mismatch);
    one.countPrefix[0]?.fill(0);
    assert.deepEqual(view.snapshot().countPrefix, [pair(Number(winner[0]))]);
  } finally {
    view.close();
  }
  // An existing reader can follow committed appends and compaction from a peer.
  const advance = path + ".advance";
  copyFileSync(path, advance);
  const reader = open(advance, pins, authority);
  const writer = open(advance, pins, authority);
  try {
    const first = writer.change(pendingCounts, append(0, 1));
    assert.deepEqual(reader.snapshot(), first);
    const both = writer.change(first, append(1, 2));
    assert.deepEqual(reader.snapshot(), both);
    const compacted = writer.change(both, compact);
    assert.deepEqual(reader.snapshot(), compacted);
    assert.deepEqual(compacted.countPrefix, []);
    assert.deepEqual(compacted.counts?.response, batch);
  } finally {
    reader.close();
    writer.close();
  }
  const branch = path + ".fork";
  copyFileSync(path, branch);
  const alternate = open(branch, pins, authority);
  try {
    const first = alternate.change(pendingCounts, append(0, 3));
    const second = alternate.change(first, append(1, 4));
    alternate.change(second, { ...compact, response: Buffer.concat(second.countPrefix) });
  } finally {
    alternate.close();
  }
  const full = path + ".both";
  copyFileSync(path, full);
  const original = open(full, pins, authority);
  try {
    const first = original.change(pendingCounts, append(0, 1));
    original.change(first, append(1, 2));
  } finally {
    original.close();
  }
  for (const sql of [
    "DELETE FROM count_prefix WHERE ordinal=0",
    "DELETE FROM count_prefix WHERE ordinal=1",
    "UPDATE count_prefix SET ordinal=2 WHERE ordinal=1",
    "UPDATE count_prefix SET pair=(SELECT pair FROM count_prefix WHERE ordinal=1) WHERE ordinal=0",
    "INSERT INTO count_prefix SELECT 2,pair FROM count_prefix WHERE ordinal=1",
    "UPDATE count_prefix SET pair=zeroblob(8388609)",
    "PRAGMA ignore_check_constraints=ON; UPDATE count_prefix SET pair=zeroblob(16777217) WHERE ordinal=0",
  ]) {
    const damaged = path + ".damaged";
    copyFileSync(full, damaged);
    edit(damaged, sql);
    assert.throws(() => open(damaged, pins, authority), invalid, sql);
  }
  // A prior revision, another same-length winner, a longer fork and a
  // compacted fork are all internally consistent, with the same ledger ID.
  for (const length of [0, 1, 2, 3]) {
    const target = path + ".live";
    copyFileSync(racePath, target);
    const rival = path + ".rival";
    copyFileSync(path, rival);
    const other = open(rival, pins, authority);
    try {
      if (length > 0) {
        const first = other.change(pendingCounts, append(0, 3));
        if (length > 1) other.change(first, append(1, 4));
      }
    } finally {
      other.close();
    }
    const live = open(target, pins, authority);
    try {
      restore(target, length === 3 ? branch : rival);
      assert.throws(() => live.snapshot(), mismatch);
    } finally {
      live.close();
    }
  }
}

function countBounds(path: string, authority: SQLiteCustody, prior: CloseState) {
  for (const n of [1, 256]) {
    const copy = path + "." + n;
    copyFileSync(path, copy);
    const db = open(copy, pins, authority);
    const request = countRequest(n);
    try {
      for (const invalidSize of [0, 257]) {
        assert.throws(
          () =>
            db.change(prior, {
              kind: "begin",
              stage: "counts",
              request: countRequest(invalidSize),
            }),
          invalid,
        );
      }
      let state = db.change(prior, { kind: "begin", stage: "counts", request });
      for (let index = 0; index < n; index++) {
        state = db.change(state, { ...append(index, index), request });
      }
      assert.equal(state.serial, 16);
      assert.equal(state.countPrefix.length, n);
      const response = Buffer.concat(state.countPrefix);
      const complete = db.change(state, { ...compact, request, response });
      assert.equal(complete.serial, 17);
      assert.deepEqual(complete.countPrefix, []);
      assert.deepEqual(complete.counts?.response, response);
    } finally {
      db.close();
    }
  }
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
      assert.equal(schema.prepare("PRAGMA user_version").get()?.["user_version"], 4);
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
  for (const version of [1, 2, 3]) {
    const legacy = join(dir, `legacy-${version}.sqlite`);
    copyFileSync(path, legacy);
    const missing = version === 3 ? [] : ["guardians", "counts", "count_witness"];
    if (version === 1) missing.push("canvass", "close_witness");
    const drop = missing.flatMap((name) =>
      ["ack", "request", "response"].map(
        (field) => `ALTER TABLE close_custody DROP COLUMN ${name}_${field};`,
      ),
    );
    edit(legacy, `PRAGMA user_version=${version}; DROP TABLE count_prefix; ${drop.join(" ")}`);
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
    "PRAGMA user_version=3",
    "PRAGMA user_version=5",
    "DROP TABLE count_prefix",
    "INSERT INTO count_prefix VALUES(0,zeroblob(10))",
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
      restore(restored, source);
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
    { ...counts, response: batch },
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
    if (stage === "counts") countBounds(path, authority, current);
    const started = step(current, begin);
    assert.deepEqual(started, {
      ...current,
      serial: serial + 1,
      [stage]: { request, response: null, acknowledged: false },
    });
    assert.throws(() => step(current, retained, started), mismatch);
    assert.throws(() => step(started, acknowledged), mismatch);
    let ready = started;
    if (stage === "counts") {
      await prefixChecks(path, authority, started);
      assert.throws(() => step(started, retained), mismatch);
      const firstPair = step(started, append(0, 1));
      assert.deepEqual(firstPair, { ...started, countPrefix: [pair(1)] });
      assert.throws(() => step(firstPair, retained), mismatch);
      edit(
        path,
        `CREATE TRIGGER replace_first AFTER INSERT ON count_prefix
        BEGIN UPDATE count_prefix SET pair=NEW.pair WHERE ordinal=0; END`,
      );
      assert.throws(() => step(firstPair, append(1, 2)), invalid);
      edit(path, "DROP TRIGGER replace_first");
      ready = step(firstPair, append(1, 2));
      assert.deepEqual(ready, { ...started, countPrefix: [pair(1), pair(2)] });
      assert.throws(
        () => step(ready, { ...compact, response: Buffer.concat([pair(2), pair(1)]) }),
        mismatch,
      );
      // A failed compaction must leave both committed pairs intact.
      edit(
        path,
        `CREATE TRIGGER truncate_batch AFTER UPDATE ON close_custody
        BEGIN UPDATE close_custody SET counts_response=substr(NEW.counts_response,1,2); END`,
      );
      assert.throws(() => step(ready, retained), invalid);
      edit(path, "DROP TRIGGER truncate_batch");
    }
    const kept = step(ready, retained);
    assert.deepEqual(kept, {
      ...started,
      serial: serial + 2,
      [stage]: { request, response, acknowledged: false },
    });
    const other = stage === "counts" ? Buffer.concat([pair(3), pair(4)]) : Buffer.of(255);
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
      db.change(
        prior,
        prior.serial === 16
          ? append(0, Number(id))
          : { kind: "retain", ...voting, response: Buffer.from(id, "hex") },
      );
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
      "SQLite close custody checked seven stages, count prefixes, competing winners, restart and corruption.",
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
