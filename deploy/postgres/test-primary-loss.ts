// Run only under deploy/test-postgres.sh. Drop a dedicated test database
// while the independent history and any guarded journals survive.
import assert from "node:assert/strict";
import { join } from "node:path";
import { Pool } from "pg";
import { runPublicVerifier } from "../../clients/typescript/public-input.ts";
import { closeStages, type CloseStage } from "../../remote/format2/close-custody.ts";
import type { Ledger } from "../../remote/format2/close-dispatch.ts";
import { openPrefix, readFrozenPrefix } from "../../remote/format2/prefix.ts";
import { verifyHead } from "../../remote/format2/recording.ts";
import { withRetention } from "../../remote/format2/retained-store.ts";
import { openSqliteCloseCustody } from "../../remote/format2/sqlite-close-custody.ts";
import { openSqliteCustody } from "../../remote/format2/sqlite-custody.ts";
import { fieldsOf, parse } from "../../tests/helpers.ts";
import { twoContestFixture } from "../../tests/two-contest-fixture.ts";
import { grantFormat2, openPostgresRecordingStore as open } from "./format2.ts";
import { replayPoll } from "./ordinary-replay-fixture.ts";
import { transferWriter } from "./transfer.ts";
import {
  before,
  body,
  connect,
  evidence,
  install,
  key,
  pins,
  reissueNote,
  signed,
  socket,
  submission,
} from "./transfer-fixture.ts";

const source = "sv_source";
const destination = "sv_destination";
const owner = connect("sv_owner");
const backup = connect(destination);
function primary(user: string, database = "sv_loss") {
  // Release each connection after use. The same pool must attempt a new
  // connection after the database disappears, without a forced disconnect.
  return new Pool({ host: socket, port: 5432, database, user, ssl: false, maxUses: 1 });
}
const writer = primary(source);
let calls = 0;
async function noSigning(): Promise<never> {
  calls++;
  throw Error("unexpected-signature");
}

const noKeys = { voting: noSigning, canvass: noSigning, count: noSigning, witness: noSigning };

async function createPrimary() {
  await owner.query("CREATE DATABASE sv_loss");
  const migration = primary("sv_owner");
  try {
    await install(migration);
    await grantFormat2(migration, source);
    await grantFormat2(migration, destination);
  } finally {
    await migration.end();
  }
}

async function losePrimary(path: string, phase: "pending" | "frozen") {
  await createPrimary();
  const prefix = await openPrefix(path, pins, before);
  const store = withRetention(await open(writer, pins, before), pins, prefix);
  try {
    const first = await store.head();
    if (phase === "frozen") await owner.query("CREATE DATABASE sv_earlier TEMPLATE sv_loss");
    const change = await store.reissue(first, body, key, signed(reissueNote));
    const acknowledged = {
      size: first.size + 1,
      root: change.root,
      history: evidence,
      frozen: false,
    };
    assert.deepEqual(change.history, evidence);
    assert.deepEqual(await prefix.state(), acknowledged);

    if (phase === "frozen") {
      // This backup has the original opening, slots and exact acknowledged
      // head. Only the freeze will be missing when the primary is lost.
      await owner.query("CREATE DATABASE sv_unfrozen TEMPLATE sv_loss");
      const tip = await store.freeze(acknowledged);
      assert.deepEqual(await readFrozenPrefix(path, pins), tip);
      assert.equal((await writer.query("SELECT 1 FROM sv_format2.journal")).rowCount, 0);
      await assert.rejects(replayPoll(writer, pins, tip.history), /journal-incomplete/);
    } else {
      // Losing the witness leaves a committed reservation. A retained copy
      // looks exactly as it did before anyone submitted this next ballot.
      await assert.rejects(
        store.record(acknowledged, submission, async () => {
          throw Error("witness-offline");
        }),
        /witness-offline/,
      );
      const slots = await writer.query(
        "SELECT position, note IS NULL AS pending FROM sv_format2.slots ORDER BY position",
      );
      assert.deepEqual(slots.rows, [
        { position: first.size, pending: false },
        { position: acknowledged.size, pending: true },
      ]);
      assert.deepEqual(await prefix.state(), acknowledged);
    }
    await owner.query("DROP DATABASE sv_loss");
    const absent = { code: "3D000" }; // PostgreSQL invalid_catalog_name
    await assert.rejects(open(writer, pins), absent);
    await assert.rejects(store.recoverPoll(before, body, key, noSigning), absent);
    await assert.rejects(store.reissue(first, body, key, noSigning), absent);
    await assert.rejects(store.record(acknowledged, submission, noSigning), absent);
    await assert.rejects(store.resume(noSigning), absent);
    await assert.rejects(store.finalize(acknowledged, noKeys, noSigning), absent);
    await assert.rejects(replayPoll(writer, pins, acknowledged.history), absent);
    return acknowledged;
  } finally {
    store.close();
    prefix.close();
  }
}

async function pendingLoss() {
  const path = join(socket, "pending.sqlite");
  const acknowledged = await losePrimary(path, "pending");
  const prefix = await openPrefix(path, pins);
  try {
    assert.deepEqual(await prefix.state(), acknowledged);
    await assert.rejects(readFrozenPrefix(path, pins), /stale-prefix/);
    await assert.rejects(open(backup, pins), /wrong-election/);
    await assert.rejects(
      transferWriter(owner, pins, source, destination, prefix),
      /wrong-election/,
    );
    assert.equal((await owner.query("SELECT 1 FROM sv_format2.election")).rowCount, 0);

    // Model two incomplete backups with existing test-only logins. Neither
    // is a promotion path. No new writer may infer its opening from the tip.
    for (const [login, history, reason] of [
      [source, before, /stale-prefix/],
      [destination, acknowledged.history, /wrong-opening/],
    ] as const) {
      const pool = connect(login);
      try {
        const candidate = withRetention(await open(pool, pins, history), pins, prefix);
        try {
          await assert.rejects(candidate.recoverPoll(before, body, key, noSigning), reason);
          await assert.rejects(replayPoll(pool, pins, acknowledged.history), /not-frozen/);
          assert.equal((await pool.query("SELECT 1 FROM sv_format2.slots")).rowCount, 0);
        } finally {
          candidate.close();
        }
      } finally {
        await pool.end();
      }
    }
    assert.deepEqual(await prefix.state(), acknowledged);
    assert.equal(calls, 0);
  } finally {
    prefix.close();
  }
}

async function frozenLoss() {
  const path = join(socket, "frozen.sqlite");
  const acknowledged = await losePrimary(path, "frozen");
  const tip = await readFrozenPrefix(path, pins);
  assert.deepEqual({ ...tip, frozen: false }, acknowledged);
  const prefix = await openPrefix(path, pins);
  try {
    // These are physical copies taken before loss. Neither may silently
    // recreate the freeze, continue voting or request the first close.
    for (const database of ["sv_earlier", "sv_unfrozen"]) {
      const pool = primary(source, database);
      const migration = primary("sv_owner", database);
      try {
        const raw = await open(pool, pins);
        const candidate = withRetention(raw, pins, prefix);
        try {
          const restored = await raw.state();
          assert.equal(restored.frozen, false);
          assert.deepEqual(restored.history, database === "sv_earlier" ? before : tip.history);
          await assert.rejects(candidate.recoverPoll(before, body, key, noSigning), /stale-prefix/);
          await assert.rejects(candidate.record(restored, submission, noSigning), /stale-prefix/);
          await assert.rejects(candidate.finalize(tip, noKeys, noSigning), /stale-prefix/);
          await assert.rejects(
            transferWriter(migration, pins, source, destination, prefix),
            /stale-prefix/,
          );
          await assert.rejects(replayPoll(pool, pins, tip.history), /not-frozen/);
          assert.deepEqual(await raw.state(), restored);
          assert.equal((await pool.query("SELECT 1 FROM sv_format2.journal")).rowCount, 0);
        } finally {
          candidate.close();
        }
      } finally {
        await Promise.all([pool.end(), migration.end()]);
      }
    }
    assert.deepEqual(await prefix.state(), { ...tip, frozen: true });
    assert.equal(calls, 0);
  } finally {
    prefix.close();
  }
}

const journal = async (pool: Pool) =>
  (
    await pool.query<{ stage: string; request: Buffer; response: Buffer }>(
      "SELECT stage,request,response FROM sv_format2.journal ORDER BY stage",
    )
  ).rows;

// Lose the primary after each verified response is independently retained,
// before it reaches PostgreSQL. A complete stopped copy may resume. A copy
// missing even one previously acknowledged row cannot ask for a signature.
async function guardedLoss() {
  await createPrimary();
  const { pins: trusted, history, operators, guardians } = await twoContestFixture();
  const head = await verifyHead(trusted, history);
  const issued: string[] = [];
  function track<T, U>(role: string, issue: (request: T) => U) {
    return (request: T) => {
      issued.push(role);
      return issue(request);
    };
  }
  const invoke = track("guardians", guardians);
  const live = {
    voting: track("voting", operators.voting),
    canvass: track("canvass", operators.canvass),
    witness: track("witness", operators.witness),
    count: track("count", operators.count),
  };
  const stages = [
    ["voting", "voting"],
    ["canvass", "canvass"],
    ["close-witness", "witness"],
    ["guardians", "guardians"],
    ["counts", "count"],
    ["counts", "count"],
    ["count-witness", "witness"],
  ] as const;
  async function session(create = false) {
    const initial = create ? history : undefined;
    const authority = openSqliteCustody(
      join(socket, "guarded-authority"),
      trusted,
      create ? { writer: source, head } : undefined,
    );
    const binding = { writer: source, authority };
    const prefix = await openPrefix(join(socket, "guarded-prefix"), trusted, initial);
    const store = withRetention(await open(writer, trusted, initial, binding), trusted, prefix);
    assert(store.bindClose && store.prepareTally);
    if (create) await store.freeze(head);
    const ledger = openSqliteCloseCustody(
      join(socket, "guarded-ledger"),
      trusted,
      authority,
      create,
    );
    if (create) await store.bindClose(head, ledger);
    return {
      binding,
      prefix,
      ledger,
      tally: store.prepareTally,
      close() {
        store.close();
        ledger.close();
        prefix.close();
        authority.close();
      },
    };
  }
  const earlier = primary(source, "sv_older");
  const winners = new Map<CloseStage, Buffer>();
  const counts: Buffer[] = [];
  try {
    for (const [index, [stage]] of stages.entries()) {
      const db = await session(index === 0);
      try {
        // Individual counts live only in the independent journal. For the
        // second row keep the same stale copy, still missing guardians.
        if (stage !== stages[index - 1]?.[0]) {
          await owner.query("DROP DATABASE IF EXISTS sv_older");
          await owner.query("CREATE DATABASE sv_older TEMPLATE sv_loss");
        }
        const interrupted: Ledger = {
          ...db.ledger,
          change(prior, action) {
            const next = db.ledger.change(prior, action);
            if (
              action.stage === stage &&
              action.kind === (stage === "counts" ? "append" : "retain")
            ) {
              if (action.kind === "append") counts.push(Buffer.from(action.response));
              winners.set(
                stage,
                stage === "counts" ? Buffer.concat(counts) : Buffer.from(action.response),
              );
              throw Error("retained-before-loss");
            }
            return next;
          },
        };
        await assert.rejects(db.tally(head, interrupted, invoke, live), /retained-before-loss/);
        assert.deepEqual(
          issued,
          stages.slice(0, index + 1).map(([, role]) => role),
        );
        const saved = db.ledger.snapshot();
        const complete = await journal(writer);
        const stale = await journal(earlier);
        assert.equal(complete.length, closeStages.indexOf(stage));
        assert.equal(stale.length, complete.length - 1);
        const predecessor = closeStages[stale.length];
        assert(predecessor && saved[predecessor]?.acknowledged);
        assert.deepEqual(
          stale,
          complete.filter((row) => row.stage !== predecessor),
        );
        if (stage === "counts") assert.deepEqual(saved.countPrefix, counts);
        else {
          assert.equal(saved[stage]?.acknowledged, false);
          assert.deepEqual(saved[stage]?.response, winners.get(stage));
        }

        await owner.query("CREATE DATABASE sv_exact TEMPLATE sv_loss");
        await owner.query("DROP DATABASE sv_loss");
        await assert.rejects(db.tally(head, db.ledger, noSigning, noKeys), { code: "3D000" });
        const candidate = withRetention(
          await open(earlier, trusted, undefined, db.binding),
          trusted,
          db.prefix,
        );
        try {
          assert.deepEqual(await candidate.state(), { ...head, history, frozen: true });
          assert(candidate.prepareTally);
          await assert.rejects(
            candidate.prepareTally(head, db.ledger, noSigning, noKeys),
            /custody-mismatch/,
          );
          assert.deepEqual(await journal(earlier), stale);
        } finally {
          candidate.close();
        }
        assert.deepEqual(db.ledger.snapshot(), saved);
        assert.equal(calls, 0);
        await owner.query("ALTER DATABASE sv_exact RENAME TO sv_loss");
        assert.deepEqual(await journal(writer), complete);
      } finally {
        db.close();
      }
    }
    const recovered = await session();
    try {
      const result = await recovered.tally(head, recovered.ledger, noSigning, noKeys);
      const checked = runPublicVerifier(
        ".lake/build/bin/safevote",
        ["verify-disposition", "test", trusted.definition, trusted.election],
        result.tally,
        1024 * 1024,
      );
      assert.equal(checked.status, 0, checked.stdout.toString());
      const report = fieldsOf(parse(checked.stdout.toString()));
      assert.equal(report["counted"], 0);
      assert.deepEqual(report["ballots"], []);
      const final = await journal(writer);
      assert.equal(final.length, closeStages.length);
      assert.equal(winners.size, closeStages.length - 1);
      for (const [stage, expected] of winners) {
        assert.deepEqual(final.find((row) => row.stage === stage)?.response, expected);
      }
      assert.equal(calls, 0);
    } finally {
      recovered.close();
    }
  } finally {
    await earlier.end();
  }
}

try {
  await install(owner, source, destination);
  await pendingLoss();
  await frozenLoss();
  await guardedLoss();
  console.log(
    "Primary loss protected pending ballots, frozen history and seven retained close responses without repeat signing.",
  );
} finally {
  await Promise.all([owner.end(), writer.end(), backup.end()]);
}
