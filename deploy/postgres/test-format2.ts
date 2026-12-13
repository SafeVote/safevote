// Run only inside deploy/test-postgres.sh. Each login gets its own election
// even when it uses the exact same signed public fixture and trust pins.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import { Pool } from "pg";
import { frame, proposeReissue, type Head } from "../../remote/format2/recording.ts";
import { openPrefix, type PrefixStore } from "../../remote/format2/prefix.ts";
import { encodeDelta } from "../../remote/format2/prefix-delta.ts";
import { withRetention } from "../../remote/format2/retained-store.ts";
import type { Witness, RecordingStore } from "../../remote/format2/coordinator.ts";
import { checkRecordingRetries } from "../../tests/recording-retries.ts";
import { checkResignedRecording } from "../../tests/recording-resigned.ts";
import { setupTestElection } from "../../tests/setup-election.ts";
import { runPublicVerifier } from "../../clients/typescript/public-input.ts";
import { amendedFixture } from "../../tests/amended-fixture.ts";
import { definitionLines } from "../../tests/definition-fixture.ts";
import { draftFixture } from "../../tests/draft-fixture.ts";
import { item, fieldsOf, parse } from "../../tests/helpers.ts";
import { readNote, printNote } from "../../tests/reference/log.ts";
import { grantFormat2, openPostgresRecordingStore as open } from "./format2.ts";

const socket = process.argv[2] ?? "";
assert.match(socket, /^\/tmp\/safevote-pg-[a-zA-Z0-9]+$/);
const connect = (user: string) =>
  new Pool({
    host: socket,
    port: 5432,
    user,
    database: "postgres",
    ssl: false,
    // A second connection must be able to act during a witness call. Fail
    // promptly if a writer accidentally keeps the transaction lock held.
    max: 1,
    connectionTimeoutMillis: 10000,
    lock_timeout: 10000,
  });

const fields = definitionLines("tests/fixtures/amended-audit.txt");
const { pin, election, view, prefixes } = amendedFixture(fields);
const pins = { definition: pin, election };
const { submission, evidence, changedEvidence, review, seed, choices } = draftFixture();
const [position, body, key] = item(view.replacements, 0);
const reissueNote = item(fields, 47);
const before = item(prefixes, 3);
const unexpected: Witness = async () => {
  throw Error("unexpected witness request");
};
function signed(note: Buffer): Witness {
  const expected = readNote(note).text;
  return async (text) => {
    assert(text.equals(expected), "wrong checkpoint proposed");
    return note;
  };
}

// Terminate the client without releasing its connection. First leave an
// unsigned reservation, then lose a committed reply before the caller sees it.
const phase = process.argv[3];
if (phase) {
  const store = await open(connect("sv_writer"), pins);
  if (phase === "reserve") {
    await store.reissue(await store.head(), body, key, async (text) => {
      assert(text.equals(readNote(reissueNote).text));
      process.exit(41);
    });
  } else if (phase === "commit") {
    const result = await store.resume(signed(reissueNote));
    assert(result && "handle" in result && result.history.equals(evidence));
    process.exit(42);
  }
  throw Error("interruption point not reached");
}
function interrupt(when: "reserve" | "commit", expected: number) {
  const child = spawnSync(process.execPath, [fileURLToPath(import.meta.url), socket, when], {
    timeout: 60000,
  });
  assert.equal(child.status, expected, child.stderr.toString());
}

// The retained file lives outside PostgreSQL's data directory. Each use
// reopens it with independently supplied pins, even after a process exit.
const prefixPath = join(socket, "retained.sqlite");
async function retained<T>(
  primary: RecordingStore,
  run: (guarded: RecordingStore, prefix: PrefixStore) => Promise<T>,
): Promise<T> {
  const prefix = await openPrefix(prefixPath, pins);
  try {
    return await run(withRetention(primary, pins, prefix), prefix);
  } finally {
    prefix.close();
  }
}

function checkPublicRows(heads: (Head & { history: Buffer })[], frozen: boolean) {
  const db = new DatabaseSync(prefixPath, { readOnly: true });
  try {
    assert.equal(db.prepare("PRAGMA user_version").get()?.["user_version"], frozen ? 3 : 1);
    const tables = db
      .prepare("SELECT name FROM sqlite_schema WHERE type='table' ORDER BY name")
      .all();
    assert.deepEqual(
      tables.map((row) => row["name"]),
      frozen ? ["frozen", "prefix"] : ["prefix"],
    );
    const rows = db.prepare("SELECT * FROM prefix ORDER BY size").all();
    assert.equal(rows.length, heads.length);
    let previous: (typeof heads)[number] | undefined;
    for (const [i, head] of heads.entries()) {
      assert.deepEqual(
        { ...item(rows, i) },
        {
          size: head.size,
          root: head.root,
          history: new Uint8Array(encodeDelta(previous?.history, head.history)),
          previous: previous?.size ?? 0,
          definition: pin,
          code: election,
        },
      );
      previous = head;
    }
    if (frozen) {
      assert(previous);
      const markers = db.prepare("SELECT * FROM frozen").all();
      assert.equal(markers.length, 1);
      assert.deepEqual(
        { ...item(markers, 0) },
        {
          size: previous.size,
          root: previous.root,
          digest: createHash("sha256").update(previous.history).digest("hex"),
        },
      );
    }
  } finally {
    db.close();
  }
  const bytes = readFileSync(prefixPath);
  for (const privateInput of [seed, choices, review]) assert(!bytes.includes(privateInput));
}

function disabled(): never {
  throw Error("unexpected signing");
}

// Lose the count signer after the two signed closes have been journaled.
// Each attempt uses a new pool, so neither a connection nor a store object
// can supply a cached signature on recovery.
async function interruptedClose(writer: Pool, other: Pool) {
  const { pins: context, operators, history } = await setupTestElection();
  async function attempt<T>(run: (store: RecordingStore) => Promise<T>, initial?: Buffer) {
    const pool = connect("sv_writer");
    try {
      const store = await open(pool, context, initial);
      try {
        return await run(store);
      } finally {
        store.close();
      }
    } finally {
      await pool.end();
    }
  }
  const noKeys = { voting: disabled, canvass: disabled, count: disabled, witness: disabled };
  const head = await attempt(async (store) => {
    const empty = await store.head();
    await assert.rejects(
      store.finalize(
        empty,
        {
          ...operators,
          count() {
            throw Error("count signer offline");
          },
        },
        "rehearsal",
      ),
      /count signer offline/,
    );
    return empty;
  }, history);
  const stages = async () =>
    (
      await writer.query<{ stage: string }>(
        "SELECT stage FROM sv_format2.journal WHERE definition=$1 AND code=$2 ORDER BY stage",
        [context.definition, context.election],
      )
    ).rows.map((r) => r.stage);
  assert.deepEqual(await stages(), ["canvass", "close-witness", "freeze", "guardians", "voting"]);
  assert.equal((await other.query("SELECT 1 FROM sv_format2.journal")).rowCount, 0);
  for (const login of [writer, other]) {
    await assert.rejects(login.query("UPDATE sv_format2.journal SET response=request"), {
      code: "42501",
    });
  }
  let witnessed = 0;
  const recovered = await attempt((store) =>
    store.finalize(
      head,
      {
        ...operators,
        voting: disabled,
        canvass: disabled,
        witness(checkpoint) {
          witnessed++;
          return operators.witness(checkpoint);
        },
      },
      "rehearsal",
    ),
  );
  assert.equal(witnessed, 1);
  assert.deepEqual(await stages(), [
    "canvass",
    "close-witness",
    "count-witness",
    "counts",
    "freeze",
    "guardians",
    "voting",
  ]);
  await attempt(async (store) => {
    const replay = await store.finalize(head, noKeys, "rehearsal");
    assert(replay.closed.equals(recovered.closed) && replay.tally.equals(recovered.tally));
    await assert.rejects(store.finalize(head, noKeys, disabled), /journal-conflict/);
  });
  const result = runPublicVerifier(
    ".lake/build/bin/safevote",
    ["verify-disposition", "test", context.definition, context.election],
    recovered.tally,
  );
  assert.equal(result.status, 0);
  const report = fieldsOf(parse(result.stdout.toString()));
  assert.equal(report["counted"], 0);
  assert.deepEqual(report["ballots"], []);
}

const owner = connect("sv_owner"),
  writer = connect("sv_writer"),
  other = connect("sv_other"),
  seeded = connect("sv_seeded"),
  retries = connect("sv_retries"),
  resigned = connect("sv_resigned"),
  peer = connect("sv_other");
try {
  await owner.query(readFileSync(new URL("002_format2.sql", import.meta.url), "utf8"));
  await owner.query("CREATE ROLE sv_observer NOLOGIN; CREATE ROLE sv_unscoped LOGIN BYPASSRLS");
  for (const role of ["sv_owner", "sv_observer", "sv_unscoped", "sv_missing"])
    await assert.rejects(grantFormat2(owner, role), /invalid-tenant/);
  for (const role of ["sv_writer", "sv_other", "sv_seeded", "sv_retries", "sv_resigned"]) {
    await owner.query("CREATE ROLE " + role + " LOGIN");
    await grantFormat2(owner, role);
  }

  await checkRecordingRetries((initial) => open(retries, pins, initial), signed(view.rules.note));
  await checkResignedRecording((electionPins, initial) => open(resigned, electionPins, initial));
  await assert.rejects(open(writer, pins), /wrong-election/);
  const initial = await open(writer, pins, before);
  const prior = await initial.head();
  await assert.rejects(
    writer.query("SELECT sv_format2.reserve($1,$2,$3,$4,$5)", [
      pin,
      election,
      prior.size - 1,
      body,
      key,
    ]),
    /stale-head/,
  );
  assert.equal(prior.size, position);
  assert(prior.history.equals(before));
  await assert.rejects(open(writer, pins, before), /election-exists/);
  await assert.rejects(open(writer, { ...pins, definition: election }), /wrong-election/);
  await assert.rejects(open(writer, { ...pins, election: pin }), /wrong-election/);
  await assert.rejects(open(other, pins), /wrong-election/);
  assert.equal((await other.query("SELECT 1 FROM sv_format2.history")).rowCount, 0);
  await assert.rejects(initial.record(prior, submission, unexpected), /ballot\.credential/);
  await assert.rejects(
    initial.reissue(prior, body, item(view.leaves, 0)[1], unexpected),
    /amend\.credential/,
  );
  assert.equal(await initial.resume(unexpected), undefined);
  initial.close();
  await assert.rejects(initial.head(), /store-closed/);

  (await openPrefix(prefixPath, pins, before)).close();
  interrupt("reserve", 41);
  const pending = await open(writer, pins);
  await retained(pending, async (guarded, prefix) => {
    assert.deepEqual(await guarded.head(), prior);
    assert.deepEqual(await prefix.read(), prior);
  });
  assert.deepEqual(await pending.head(), prior);
  await assert.rejects(
    pending.recoverPoll(before, body, item(view.leaves, 0)[1], unexpected),
    /unexpected-replacement/,
  );
  await assert.rejects(pending.freeze(prior), /recording-pending/);
  await assert.rejects(
    pending.resume(async () => view.rules.note),
    /log\.root/,
  );
  assert.deepEqual(await pending.head(), prior);

  // The slot is marked complete before the history insert. Failing that
  // insert must roll back the note too, leaving the same resumable slot.
  await owner.query(`
    CREATE FUNCTION stop_write() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN RAISE EXCEPTION 'interrupted'; END $$;
    CREATE TRIGGER fail_history BEFORE INSERT ON sv_format2.history
      FOR EACH ROW EXECUTE FUNCTION stop_write()`);
  try {
    await assert.rejects(pending.resume(signed(reissueNote)), /interrupted/);
    assert.deepEqual(await pending.head(), prior);
    assert.equal(
      (await writer.query("SELECT 1 FROM sv_format2.slots WHERE note IS NULL")).rowCount,
      1,
    );
    assert.equal((await writer.query("SELECT 1 FROM sv_format2.history")).rowCount, 1);
  } finally {
    await owner.query("DROP TRIGGER fail_history ON sv_format2.history");
  }
  pending.close();
  interrupt("commit", 42);
  const recovered = await open(writer, pins);
  // The child committed the witnessed change, then exited before retaining
  // it. Even an exact retry must wait for the independent copy to catch up.
  const retried = await retained(recovered, async (guarded, prefix) => {
    assert.deepEqual(await prefix.read(), prior);
    assert((await recovered.head()).history.equals(evidence));
    const offline = withRetention(recovered, pins, {
      ...prefix,
      async retain(history) {
        assert(history.equals(evidence));
        throw Error("retention-offline");
      },
    });
    await assert.rejects(offline.reissue(prior, body, key, unexpected), /retention-offline/);
    assert.deepEqual(await prefix.read(), prior);
    const receipt = await guarded.reissue(prior, body, key, unexpected);
    assert.deepEqual((await prefix.read()).history, evidence);
    return receipt;
  });
  await assert.rejects(
    recovered.recoverPoll(before, item(fields, 61), key, unexpected),
    /unexpected-replacement/,
  );
  const restarted = await recovered.recoverPoll(before, body, key, unexpected);
  const change = await recovered.reissue(prior, body, key, unexpected);
  assert.deepEqual(change, retried);
  assert.equal(change.position, position);
  assert.equal(change.effect, "void-earlier");
  assert(change.history.equals(evidence));
  assert.equal(await recovered.resume(unexpected), undefined);
  const renewed = await recovered.head();
  assert.deepEqual(restarted, {
    head: renewed,
    frozen: false,
    replacement: { before: prior, result: change },
  });
  assert.equal(renewed.root, change.root);
  assert.equal(renewed.size, position + 1);
  await assert.rejects(recovered.record(prior, submission, unexpected), /stale-head/);
  await assert.rejects(
    recovered.record({ ...renewed, root: prior.root }, submission, unexpected),
    /stale-head/,
  );
  await assert.rejects(
    recovered.record(renewed, submission.subarray(1), unexpected),
    /invalid-wire/,
  );
  const saved = await retained(recovered, (guarded) =>
    guarded.record(renewed, submission, signed(view.rules.note)),
  );
  assert.equal(saved.tracker, review.subarray(4, 36).toString("hex"));
  assert.equal(saved.revision, 2);
  assert(saved.history.equals(changedEvidence));
  const final = await recovered.head();
  assert.equal(final.root, saved.root);
  assert.equal(final.size, saved.position + 1);
  checkPublicRows([prior, renewed, final], false);
  await retained(recovered, async (guarded, prefix) => {
    assert.deepEqual(await prefix.state(), { ...final, frozen: false });
    assert.deepEqual(await guarded.freeze(final), final);
    assert.deepEqual(await prefix.state(), { ...final, frozen: true });
  });
  checkPublicRows([prior, renewed, final], true);
  recovered.close();
  const closed = await open(writer, pins);
  assert.deepEqual(await closed.recoverPoll(before, body, key, unexpected), {
    head: final,
    frozen: true,
    replacement: { before: prior, result: change },
  });
  assert.deepEqual(await closed.freeze(final), final);
  await assert.rejects(
    writer.query("SELECT sv_format2.reserve($1,$2,$3,$4,$5)", [
      pin,
      election,
      final.size,
      body,
      key,
    ]),
    /recording-frozen/,
  );
  for (const table of ["election", "history", "slots", "frozen"]) {
    assert.equal((await other.query("SELECT 1 FROM sv_format2." + table)).rowCount, 0);
    await assert.rejects(writer.query("DELETE FROM sv_format2." + table), { code: "42501" });
  }
  assert.deepEqual(await closed.reissue(prior, body, key, unexpected), change);
  assert.deepEqual(await closed.record(renewed, submission, unexpected), saved);
  assert.equal(await closed.resume(unexpected), undefined);

  // An earlier replacement in the opening history belongs to the fixture.
  // Only a replacement recorded after provisioning belongs to this poll.
  const imported = await open(seeded, pins, evidence);
  // This complete earlier primary is valid under the same pins. It cannot
  // acquire a slot or call a signer while the retained history is ahead.
  assert.deepEqual(await imported.head(), renewed);
  await retained(imported, async (guarded, prefix) => {
    assert.deepEqual(await prefix.read(), final);
    await assert.rejects(guarded.recoverPoll(evidence, body, key, unexpected), /stale-prefix/);
    await assert.rejects(guarded.record(renewed, submission, unexpected), /stale-prefix/);
    assert.equal((await seeded.query("SELECT 1 FROM sv_format2.slots")).rowCount, 0);
    assert.deepEqual(await prefix.read(), final);
  });
  assert.deepEqual(await imported.record(renewed, submission, signed(view.rules.note)), saved);
  imported.close();
  const reopened = await open(seeded, pins);
  const restored = await reopened.recoverPoll(evidence, body, key, unexpected);
  assert.deepEqual(restored.head, final);
  assert.equal(restored.frozen, false);
  assert.equal(restored.replacement, undefined);
  // This independent primary now holds the identical signed tip, but lacks
  // the freeze. Neither recovery nor closing may silently repair that loss.
  await retained(reopened, async (guarded, prefix) => {
    assert.deepEqual(await prefix.state(), { ...final, frozen: true });
    await assert.rejects(guarded.recoverPoll(evidence, body, key, unexpected), /stale-prefix/);
    const noKeys = { voting: disabled, canvass: disabled, count: disabled, witness: disabled };
    await assert.rejects(guarded.finalize(final, noKeys, disabled), /stale-prefix/);
    assert.equal((await seeded.query("SELECT 1 FROM sv_format2.frozen")).rowCount, 0);
    assert.equal((await seeded.query("SELECT 1 FROM sv_format2.journal")).rowCount, 0);
  });
  reopened.close();

  // A second tenant has its own valid earlier prefix. East's first ballot
  // and West's key change are both admissible here. Only one can reserve it.
  const race = await open(other, pins, item(prefixes, 1));
  const rival = await open(peer, pins);
  const head = await race.head();
  assert.equal(head.size, 9);
  assert.equal((await proposeReissue(pins, head.history, body, key)).position, head.size);
  const [header, credential, parts] = item(view.ballots, 1);
  const n = Buffer.alloc(4);
  n.writeUInt32BE(parts.length);
  const east = Buffer.concat([
    Buffer.from("SVB1"),
    frame(item(view.rules.entries, 9)),
    frame(header),
    frame(credential),
    n,
    ...parts.map((part) => frame(part)),
  ]);
  const note = item(fields, 45),
    parsed = readNote(note);
  const alternate = Buffer.from(printNote({ text: parsed.text, lines: parsed.lines.toReversed() }));
  assert(!note.equals(alternate));
  const requested = Promise.withResolvers<void>(),
    release = Promise.withResolvers<void>();
  const mutable = Buffer.from(east);
  const slow = race.record(head, mutable, async (text) => {
    assert(text.equals(parsed.text));
    requested.resolve();
    await release.promise;
    return alternate;
  });
  mutable.fill(0);
  try {
    await Promise.race([requested.promise, slow.then(() => assert.fail("witness not called"))]);
    await assert.rejects(rival.freeze(head), /recording-pending/);
    await assert.rejects(rival.reissue(head, body, key, unexpected), /recording-pending/);
    const fast = await rival.record(head, east, signed(note));
    assert(fast.history.equals(item(prefixes, 2)));
    await assert.rejects(rival.freeze(head), /stale-head/);
    const last = await rival.head();
    assert.equal(last.size, 10);
    assert.deepEqual(await rival.freeze(last), last);
    const restart = await rival.recoverPoll(head.history, body, key, unexpected);
    assert.deepEqual(restart.head, last);
    assert.equal(restart.frozen, true);
    assert.equal(restart.replacement, undefined);
    release.resolve();
    assert.deepEqual(await slow, fast);
    assert.deepEqual(await rival.record(head, east, unexpected), fast);
    await assert.rejects(race.reissue(last, body, key, unexpected), /recording-frozen/);
    assert.deepEqual(await race.head(), last);
    assert.deepEqual(await closed.head(), final);
  } finally {
    release.resolve();
    await slow;
  }
  for (const store of [closed, race, rival]) store.close();
  await interruptedClose(writer, other);
  console.log(
    "PostgreSQL recording passed signed reissue, two process exits, poll recovery, atomic rollback, competing reservations, exact retries, tenant isolation, freeze and close journal recovery.",
  );
} finally {
  await Promise.all([
    owner.end(),
    writer.end(),
    other.end(),
    seeded.end(),
    retries.end(),
    resigned.end(),
    peer.end(),
  ]);
}
