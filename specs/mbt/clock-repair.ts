// The model observes committed floors. Never use the repairing transaction's
// own connection to measure what survived. All clocks and files here are test
// inputs. The real repair receives no alternate clock or process-cut hook.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { hash } from "node:crypto";
import {
  copyFileSync,
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
  writeSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { mock } from "node:test";
import { fileURLToPath } from "node:url";
import { openPrefix } from "../../remote/format2/prefix.ts";
import type { ClockRepair } from "../../remote/format2/recover-clock.ts";
import { verifyHead } from "../../remote/format2/recording.ts";
import { initialCustody } from "../../remote/format2/reservation-custody.ts";
import { withRetention } from "../../remote/format2/retained-store.ts";
import { openSqliteCustody } from "../../remote/format2/sqlite-custody.ts";
import { openRecordingStore, recoverSQLiteClock } from "../../remote/format2/store.ts";
import { item, parse } from "../../tests/helpers.ts";
import { scheduledElection } from "../../tests/recording-window.ts";
import { printNote, readNote } from "../../tests/reference/log.ts";
import { trace } from "./trace.ts";

const writer = "sv_first";
const primary = (dir: string) => join(dir, "primary.sqlite");
const prefix = (dir: string) => join(dir, "prefix.sqlite");
const journal = (dir: string) => join(dir, "reservation.sqlite");
const integer = (n: number) => ({ "#bigint": String(n) });
function floor(path: string, table: "election" | "clock") {
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    const n = db.prepare("SELECT high FROM " + table).get()?.["high"];
    assert(typeof n === "number");
    return n;
  } finally {
    db.close();
  }
}
function observe(dir: string, event: string) {
  return {
    event,
    primary: integer(floor(primary(dir), "election")),
    kept: integer(floor(prefix(dir), "clock")),
  };
}

async function attempt(
  dir: string,
  expected: ClockRepair,
  now: number | undefined,
  mark: (event: string) => void,
) {
  const { pins } = expected.custody;
  const authority = openSqliteCustody(journal(dir), pins);
  const held = await openPrefix(prefix(dir), pins);
  let sampled = false;
  const clock = mock.method(Date, "now", () => {
    assert(!sampled && now !== undefined, "unexpected clock sample");
    sampled = true;
    mark("checked");
    return now * 1000;
  });
  try {
    await recoverSQLiteClock(
      primary(dir),
      pins,
      { writer, authority },
      {
        ...held,
        async retainClock(...args) {
          assert(typeof held.retainClock === "function");
          await held.retainClock(...args);
          if (sampled) mark("retain");
          else assert.equal(args[0], args[1]);
        },
      },
      expected,
    );
    if (sampled) mark("commit");
    mark(sampled ? "reply" : "replay");
  } finally {
    clock.mock.restore();
    held.close();
    authority.close();
  }
}

// Stop the child after the independent COMMIT, or after the primary COMMIT
// but before reporting success to the operator. The parent reopens both.
if (process.argv[2] === "--cut") {
  const [dir, cut, definition, election, reservationId] = process.argv.slice(3);
  assert(dir && definition && election && reservationId && (cut === "retain" || cut === "commit"));
  const pins = { definition, election };
  const opening = readFileSync(join(dir, "opening.sva"));
  const custody = initialCustody(pins, writer, await verifyHead(pins, opening));
  await attempt(
    dir,
    {
      opening,
      custody,
      reservationId,
      primaryHigh: 150,
      retainedHigh: 200,
      historyDigest: hash("sha256", opening),
    },
    205,
    (event) => {
      writeSync(1, JSON.stringify(observe(dir, event)) + "\n");
      if (cut === event) process.kill(process.pid, "SIGKILL");
    },
  );
  assert.fail("missed interruption");
} else {
  const root = mkdtempSync(join(tmpdir(), "sv-repair-"));
  try {
    await replay(root);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

async function replay(root: string) {
  const { pins, history: opening, reissue, replacement, operators } = await scheduledElection();
  const head = await verifyHead(pins, opening);
  const base = join(root, "base");
  mkdirSync(base);
  const fresh = openSqliteCustody(journal(base), pins, { writer, head });
  const held = await openPrefix(prefix(base), pins, opening);
  const store = withRetention(
    await openRecordingStore(primary(base), pins, opening, () => 150, { writer, authority: fresh }),
    pins,
    held,
  );
  const initial: ClockRepair = {
    opening,
    custody: fresh.snapshot(),
    reservationId: fresh.id,
    primaryHigh: 150,
    retainedHigh: 200,
    historyDigest: hash("sha256", opening),
  };
  try {
    await assert.rejects(store.freeze(head), /still-open/);
  } finally {
    store.close();
    fresh.close();
    held.close();
  }

  // Reversing the two valid signatures gives a different Lean-verified note
  // for the very same reissue, root, clock, position and journal identity.
  async function fixture(dir: string, variant: string, note?: Buffer) {
    cpSync(base, dir, { recursive: true });
    const authority = openSqliteCustody(journal(dir), pins);
    const retained = await openPrefix(prefix(dir), pins);
    const raw = await openRecordingStore(primary(dir), pins, undefined, () => 150, {
      writer,
      authority,
    });
    const guarded = withRetention(raw, pins, retained);
    try {
      if (variant === "signed") {
        await guarded.reissue(head, reissue, replacement.credential, async (text) => {
          if (!note) return operators.witness(text);
          const prior = readNote(note);
          assert.deepEqual(prior.text, text);
          return Buffer.from(printNote({ ...prior, lines: prior.lines.toReversed() }));
        });
      } else if (variant === "pending") {
        authority.change(initial.custody, {
          kind: "reserve",
          reservation: {
            position: head.size,
            payload: reissue,
            credential: replacement.credential,
          },
        });
      }
      assert(typeof retained.retainClock === "function");
      await retained.retainClock(150, 200);
      return {
        ...initial,
        custody: authority.snapshot(),
        historyDigest: hash("sha256", (await retained.read()).history),
      };
    } finally {
      guarded.close();
      retained.close();
      authority.close();
    }
  }

  function model(name: string) {
    return trace(root, "clock-repair", "clockRepair", name + "Test")
      .slice(1)
      .map(({ event, primary: p, kept }) => ({ event, primary: p, kept }));
  }
  let total = 0;
  for (const name of ["newer", "lostReply", "rollback", "pending", "signed", "signature"]) {
    const dir = join(root, name);
    const review = await fixture(dir, name === "signature" ? "signed" : name);
    if (name === "signature") {
      const note = review.custody.winner?.note;
      assert(note);
      const alternate = join(root, "alternate");
      const other = await fixture(alternate, "signed", note);
      assert.deepEqual(other.custody.head, review.custody.head);
      assert.notDeepEqual(other.custody.winner?.note, note);
      copyFileSync(journal(alternate), journal(dir));
      review.custody = other.custody;
    }
    const seen: unknown[] = [];
    const mark = (event: string) => {
      seen.push(observe(dir, event));
    };
    mark("inspect");
    if (name === "newer" || name === "lostReply") {
      const cut = name === "newer" ? "retain" : "commit";
      writeFileSync(join(dir, "opening.sva"), opening);
      const child = spawnSync(
        process.execPath,
        [
          fileURLToPath(import.meta.url),
          "--cut",
          dir,
          cut,
          pins.definition,
          pins.election,
          review.reservationId,
        ],
        { encoding: "utf8", timeout: 30000 },
      );
      assert.equal(child.signal, "SIGKILL", child.stderr);
      seen.push(...child.stdout.trimEnd().split("\n").map(parse));
      mark("cut");
      if (name === "newer") {
        await assert.rejects(attempt(dir, review, undefined, mark), /stale-prefix/);
        mark("refused");
        const approved = { ...review, retainedHigh: floor(prefix(dir), "clock") };
        mark("review");
        await attempt(dir, approved, 205, mark);
      } else await attempt(dir, review, undefined, mark);
    } else if (name === "signed") await attempt(dir, review, 200, mark);
    else {
      const rollback = name === "rollback";
      await assert.rejects(
        attempt(dir, review, rollback ? 199 : undefined, mark),
        rollback ? /stale-prefix/ : /custody-mismatch/,
      );
      mark("refused");
    }
    const traceRows = model(name);
    assert.deepEqual(seen, traceRows, name);
    total += seen.length;
    const weak: Record<string, string> = {
      newer: "weakStale",
      rollback: "weakRewind",
      pending: "weakHistory",
      signature: "weakSignature",
    };
    const control = weak[name];
    if (control) {
      const weaker = model(control);
      const refusal = traceRows.findIndex((row) => row.event === "refused");
      assert(refusal > 0);
      assert.deepEqual(weaker.slice(0, refusal), seen.slice(0, refusal));
      assert.equal(item(weaker, refusal).event, name === "rollback" ? "retain" : "checked");
    }
  }
  console.log(
    total,
    "stopped SQLite repair observations matched Quint. Four weakened rules diverged at refusal.",
  );
}
