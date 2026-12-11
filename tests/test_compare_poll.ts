// Run from a separate directory with only the caller's files. Both success
// and failure have closed output formats, even for a pending private request.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  copyFileSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  statSync,
  symlinkSync,
  truncateSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { witnessWinner } from "../remote/format2/custody-dispatch.ts";
import { verifyHead } from "../remote/format2/recording.ts";
import { openSqliteCustody } from "../remote/format2/sqlite-custody.ts";
import { openPrefix } from "../remote/format2/prefix.ts";
import { openRecordingStore } from "../remote/format2/store.ts";
import { amendedFixture } from "./amended-fixture.ts";
import { definitionLines } from "./definition-fixture.ts";
import { item } from "./helpers.ts";
import { draftFixture } from "./draft-fixture.ts";
import { scheduledElection } from "./recording-window.ts";

const { pin, code, evidence, changedEvidence, submission } = draftFixture();
const definition = pin.toString("hex");
const election = code.toString("hex");
const pins = { definition, election };
const cwd = mkdtempSync(join(tmpdir(), "sv-compare-"));
const command = join(import.meta.dirname, "..", "scripts", "dev", "compare-poll.ts");
const opening = "trusted opening";
const primary = "private #1.sqlite";
const retained = "private #2.sqlite";
const args = [definition, election, opening, primary, retained];
const usage =
  "Usage: node scripts/dev/compare-poll.ts DEFINITION ELECTION OPENING PRIMARY RETAINED [--clock-review | --reservation JOURNAL [--signer SIGNER] [--witness NOTE | --witness-history HISTORY]]\n" +
  "Read-only comparison of stopped copies. Authority unknown. No restore.\n";
const failed =
  "Comparison failed. Check the pins, opening and stopped copies. Authority unknown.\n";

function files() {
  return [".", ...readdirSync(cwd).toSorted()].map((name) => {
    const { ino, size, mtimeNs, ctimeNs } = statSync(join(cwd, name), { bigint: true });
    return { name, ino, size, mtimeNs, ctimeNs };
  });
}

function check(input: string[], stderr: string, stdout = "") {
  const before = files();
  const reply = spawnSync(process.execPath, ["--no-warnings", command, ...input], {
    cwd,
    env: {},
    encoding: "utf8",
    timeout: 30000,
    maxBuffer: 4096,
  });
  assert.ifError(reply.error);
  assert.equal(reply.status, stderr ? 1 : 0, reply.stderr);
  assert.equal(reply.stderr, stderr);
  assert.equal(reply.stdout, stdout);
  assert.deepEqual(files(), before);
}

try {
  writeFileSync(join(cwd, opening), evidence);
  const store = await openRecordingStore(join(cwd, primary), pins, evidence);
  try {
    await assert.rejects(
      store.record(await store.head(), submission, async () => {
        throw Error("interrupted");
      }),
      /interrupted/,
    );
  } finally {
    store.close();
  }
  (await openPrefix(join(cwd, retained), pins, evidence)).close();
  const matching = {
    history: "identical",
    clock: "manual",
    freeze: "equal",
    pending: true,
    stages: [],
    authority: "unknown",
  };
  check(args, "", JSON.stringify(matching) + "\n");

  check([...args, "--clock-review"], failed);
  check([...args, "--clock-review", "--reservation", "journal"], usage);

  // Review a clock discrepancy without exposing history bytes or creating
  // SQLite sidecars. Neither equal clocks nor a stale retained copy qualify.
  const scheduled = await scheduledElection();
  const before = join(cwd, "scheduled.sqlite");
  const after = join(cwd, "retained.sqlite");
  const initial = join(cwd, "scheduled.sva");
  writeFileSync(initial, scheduled.history);
  const base = await openRecordingStore(before, scheduled.pins, scheduled.history, () => 150);
  try {
    await assert.rejects(base.freeze(await base.head()), /still-open/);
  } finally {
    base.close();
  }
  const review = [
    scheduled.pins.definition,
    scheduled.pins.election,
    initial,
    before,
    after,
    "--clock-review",
  ];
  const advance = async (old: number, next: number) => {
    const prefix = await openPrefix(
      after,
      scheduled.pins,
      old === 0 ? scheduled.history : undefined,
    );
    try {
      assert(typeof prefix.retainClock === "function");
      await prefix.retainClock(old, next);
    } finally {
      prefix.close();
    }
  };
  await advance(0, 100);
  check(review, failed);
  await advance(100, 150);
  check(review, failed);
  await advance(150, 200);
  check(
    review,
    "",
    JSON.stringify({
      ...matching,
      clock: "retained-ahead",
      pending: false,
      clockReview: { primaryHigh: 150, retainedHigh: 200 },
    }) + "\n",
  );

  const primaryPath = join(cwd, "guarded.sqlite");
  const journal = join(cwd, "reservation.sqlite");
  const earlier = join(cwd, "earlier.sqlite");
  const head = await verifyHead(pins, evidence);
  const writer = "supervisor";
  const authority = openSqliteCustody(journal, pins, { writer, head });
  const binding = { writer, authority };
  try {
    (await openRecordingStore(primaryPath, pins, evidence, undefined, binding)).close();
    copyFileSync(primaryPath, earlier);
    const recorder = await openRecordingStore(primaryPath, pins, undefined, undefined, binding);
    try {
      await assert.rejects(
        recorder.record(head, submission, async () => {
          throw Error("stopped");
        }),
        /stopped/,
      );
    } finally {
      recorder.close();
    }
  } finally {
    authority.close();
  }
  const invalid = join(cwd, "invalid-note.sqlite");
  copyFileSync(journal, invalid);
  const winner = witnessWinner({ ...head, history: evidence }, amendedFixture().view.rules.note, {
    ...(await verifyHead(pins, changedEvidence)),
    history: changedEvidence,
  });
  // Both journals have valid storage checksums. Only one retained note
  // verifies against the approved history and exact pending proposal.
  for (const file of [journal, invalid]) {
    const copy = openSqliteCustody(file, pins);
    try {
      const prior = copy.snapshot();
      const reservation = prior.pending;
      assert(reservation);
      const note = Buffer.from(winner.note);
      if (file === invalid) note.writeUInt8(note.readUInt8(note.length - 1) ^ 1, note.length - 1);
      const selected = copy.change(prior, {
        kind: "retain",
        reservation,
        winner: { ...winner, note },
      });
      copy.change(selected, { kind: "fence" });
    } finally {
      copy.close();
    }
  }
  const guarded = [...args.with(3, primaryPath), "--reservation", journal];
  function compare(path: string, outcome: "exact" | "missing" | "different") {
    check(
      guarded.with(3, path),
      "",
      JSON.stringify({
        ...matching,
        pending: outcome !== "missing",
        reservation: {
          primary: outcome,
          checkpoint: "none",
          winner: true,
          fenced: true,
        },
      }) + "\n",
    );
  }
  // An independent note can attest the journal request even if the
  // primary is missing it. A different statement must never be adopted.
  const witnessed = [...guarded.with(3, earlier), "--witness", "independent.note"];
  const note = join(cwd, "independent.note");
  writeFileSync(note, winner.note, { flag: "wx", mode: 0o600 });
  const verified =
    JSON.stringify({
      ...matching,
      pending: false,
      reservation: {
        primary: "missing",
        checkpoint: "none",
        winner: true,
        fenced: true,
        witness: "same",
      },
    }) + "\n";
  check(witnessed, "", verified);
  const file = join(cwd, "independent.sva");
  const packet = [...guarded.with(3, earlier), "--witness-history", file];
  writeFileSync(file, changedEvidence, { flag: "wx", mode: 0o600 });
  check(packet, "", verified);
  check([...packet, "--witness", note], usage);
  check([...guarded, "--witness-history"], usage);
  check([...args, "--witness-history", file], usage);
  // The embedded note is still the exact authenticated winner. Reject the
  // packet if another byte changed, even outside the framed definition.
  const changed = Buffer.from(changedEvidence);
  changed.writeUInt8(changed.readUInt8(changed.length - 1) ^ 1, changed.length - 1);
  for (const bad of [
    changed,
    Buffer.concat([changedEvidence, Buffer.of(0)]),
    evidence,
    changedEvidence.subarray(0, 21),
  ]) {
    writeFileSync(file, bad);
    check(packet, failed);
  }
  truncateSync(file, 16 * 1024 * 1024 + 1);
  check(packet, failed);
  check([...args, "--witness", note], usage);
  check([...guarded, "--witness"], usage);
  check([...guarded, "--witness", "absent"], failed);
  // A valid note for the preceding size-12 checkpoint, under the same pins.
  writeFileSync(note, item(definitionLines("tests/fixtures/amended-audit.txt"), 47));
  check(witnessed, failed);
  const alteredNote = Buffer.from(winner.note);
  alteredNote[alteredNote.length - 2] = 0;
  writeFileSync(note, alteredNote);
  check(witnessed, failed);
  truncateSync(note, 1024 * 1024 + 1);
  check(witnessed, failed);
  compare(primaryPath, "exact");
  compare(earlier, "missing");
  const altered = join(cwd, "altered.sqlite");
  copyFileSync(primaryPath, altered);
  const db = new DatabaseSync(altered);
  db.exec("UPDATE slots SET payload=zeroblob(length(payload))");
  db.close();
  compare(altered, "different");
  check([...args, "--reservation", journal], failed);
  check([...args, "--reservation"], usage);
  check([...args, "--signer", "no-journal"], usage);
  check([...guarded, "--signer"], usage);
  check([...guarded, "--signer", "no-anchor"], failed);
  check(guarded.with(guarded.length - 1, "absent"), failed);
  check(guarded.with(guarded.length - 1, invalid), failed);
  const other = join(cwd, "wrong.sqlite");
  openSqliteCustody(other, pins, { writer, head }).close();
  check(guarded.with(guarded.length - 1, other), failed);
  writeFileSync(journal + "-wal", "stopped");
  check(guarded, failed);
  rmSync(journal + "-wal");
  const later = await openPrefix(join(cwd, retained), pins);
  try {
    await later.retain(changedEvidence);
    await later.freeze(await later.read());
  } finally {
    later.close();
  }
  check(guarded, failed);
  const divergent = { ...matching, history: "retained-ahead", freeze: "retained-only" };
  check(args, "", JSON.stringify(divergent) + "\n");

  check(args.slice(0, -1), usage);
  check([...args, "extra"], usage);
  check(args.with(0, definition.toUpperCase()), usage);
  check(args.with(1, election + "\n"), usage);
  check(args.with(0, election), failed);
  check(args.with(1, definition), failed);
  for (const i of [2, 3, 4]) check(args.with(i, "absent-private-name"), failed);
  symlinkSync(opening, join(cwd, "link"));
  check(args.with(2, "link"), failed);
  writeFileSync(join(cwd, opening), changedEvidence);
  check(args, failed);
  truncateSync(join(cwd, opening), 16 * 1024 * 1024 + 1);
  check(args, failed);
  console.log(
    "Stopped poll comparison reports only the observed differences and unknown authority.",
  );
} finally {
  rmSync(cwd, { recursive: true, force: true });
}
