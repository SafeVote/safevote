// One original writer and one externally reviewed synthetic case. Actual
// guarded SQLite intake stops at the first reservation with no witness.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { hash } from "node:crypto";
import { copyFileSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { openPrefix } from "../remote/format2/prefix.ts";
import { proposeReissue, verifyHead } from "../remote/format2/recording.ts";
import { openSqliteCustody } from "../remote/format2/sqlite-custody.ts";
import { openRecordingStore } from "../remote/format2/store.ts";
import { checkDisplacementFiles } from "../scripts/check-displacement.ts";
import {
  reviewedCase,
  readDisplacementUse,
  rehearseDisplacement,
  type ReplacementCase,
} from "../scripts/rehearse-displacement.ts";
import { amendedFixture } from "./amended-fixture.ts";
import { item } from "./helpers.ts";
import { crash, killAtCommit } from "./recorder-crash.ts";

const { pin, election, prefixes, view } = amendedFixture();
const pins = { definition: pin, election };
const opening = item(prefixes, 3);
const head = await verifyHead(pins, opening);
const [position, payload, credential] = item(view.replacements, 0);
const pending = { position, payload, credential };
const writer = "supervisor";
const { handle, oldCredential, newCredential } = await proposeReissue(
  pins,
  opening,
  payload,
  credential,
);
const folder = process.argv[2] ?? mkdtempSync(join(tmpdir(), "sv-replacement-"));
const files = {
  primary: join(folder, "primary"),
  reservation: join(folder, "custody"),
  prefix: join(folder, "prefix"),
};
const earlier = join(folder, "earlier");
const now = () => 198;
const approved = join(folder, "approved.sva");

// A matching pending packet is a separate observation from the spent
// approval and writer fence required by checkDisplacementFiles.
function compare(primary: "exact" | "missing", fenced: boolean) {
  const report = spawnSync(
    process.execPath,
    [
      "--no-warnings",
      "scripts/dev/compare-poll.ts",
      pins.definition,
      pins.election,
      approved,
      files.primary,
      files.prefix,
      "--reservation",
      files.reservation,
    ],
    { encoding: "utf8", timeout: 30000 },
  );
  assert.ifError(report.error);
  assert.equal(report.status, 0, report.stderr);
  assert.equal(report.stderr, "");
  assert(
    report.stdout ===
      JSON.stringify({
        history: "identical",
        clock: "manual",
        freeze: "equal",
        pending: primary === "exact",
        stages: [],
        authority: "unknown",
        reservation: { primary, checkpoint: "none", winner: false, fenced },
      }) +
        "\n",
    "unexpected stopped reservation report",
  );
}

async function setup() {
  const authority = openSqliteCustody(files.reservation, pins, { writer, head });
  try {
    (await openPrefix(files.prefix, pins, opening)).close();
    (await openRecordingStore(files.primary, pins, opening, now, { writer, authority })).close();
    copyFileSync(files.primary, earlier);
  } finally {
    authority.close();
  }
}
function original(): ReplacementCase {
  const a = openSqliteCustody(files.reservation, pins);
  try {
    return {
      caseId: hash("sha256", "case-1"),
      reservationId: a.id,
      writer,
      pins,
      head,
      pending,
      handle,
      oldCredential,
      newCredential,
      revision: 1,
      sources: [item(prefixes, 0), item(prefixes, 2)],
      expires: 200,
    };
  } finally {
    a.close();
  }
}
function observe(c: ReplacementCase, expected: "unspent" | "spent" | "interrupted") {
  const a = openSqliteCustody(files.reservation, pins);
  try {
    const s = a.snapshot();
    assert.equal(s.serial, expected === "unspent" ? 0 : 1);
    assert.deepEqual(s.pending, expected === "unspent" ? null : pending);
    assert.equal(s.signer, null);
    assert.equal(s.winner, null);
  } finally {
    a.close();
  }
  const d = new DatabaseSync(files.reservation, { readOnly: true });
  try {
    const digest = reviewedCase(c);
    assert(
      d
        .prepare(
          "SELECT 1 FROM displacement WHERE id=1 AND registrar=? AND reviewer=? AND approved=198 AND used IS ?",
        )
        .get(digest, digest, expected === "unspent" ? null : 199),
    );
  } finally {
    d.close();
  }
  const db = new DatabaseSync(files.primary);
  try {
    assert.equal(
      db.prepare("SELECT count(*) AS n FROM slots").get()?.["n"],
      expected === "spent" ? 1 : 0,
    );
    if (expected === "spent")
      assert(
        db
          .prepare(
            "SELECT 1 FROM slots WHERE position=? AND payload=? AND credential=? AND note IS NULL",
          )
          .get(position, payload, credential),
      );
  } finally {
    db.close();
  }
}

const reserve = (c: ReplacementCase, time = 199) =>
  rehearseDisplacement(files, c, "reserve", () => time);
if (process.argv[2]) {
  const c = original();
  const phase = process.argv[5];
  assert(phase === "before" || phase === "after");
  killAtCommit(phase, (db) => {
    if (
      db.prepare("SELECT 1 FROM pragma_database_list WHERE name='reservation'").get() &&
      db.prepare("SELECT 1 FROM reservation.displacement WHERE used=199").get()
    )
      return phase;
    return undefined;
  });
  await reserve(c);
  assert.fail("did not interrupt commit");
} else {
  try {
    await setup();
    writeFileSync(approved, opening, { flag: "wx", mode: 0o600 });
    const c = original();
    const digest = reviewedCase(c);
    const approve = { finding: "displaced", registrar: digest, reviewer: digest } as const;
    const denied = { message: "approval-mismatch" };
    // Displacement and the two authenticated private decisions are inputs.
    await assert.rejects(reserve(c), denied);
    for (const bad of [
      { ...approve, reviewer: hash("sha256", "other") },
      { ...approve, registrar: "" },
      { ...approve, finding: "absent" },
      { ...approve, finding: "fork" },
    ])
      await assert.rejects(rehearseDisplacement(files, c, { approve: bad }, now), denied);
    // Even matching private decisions cannot make the wrong key body valid.
    const wrongKey = { ...c, pending: { ...pending, credential: item(view.leaves, 0)[1] } };
    const changed = reviewedCase(wrongKey);
    await assert.rejects(
      rehearseDisplacement(
        files,
        wrongKey,
        { approve: { ...approve, registrar: changed, reviewer: changed } },
        now,
      ),
      { message: "amend.credential" },
    );
    await rehearseDisplacement(files, c, { approve }, now);
    observe(c, "unspent");
    assert.throws(() => readDisplacementUse(files.reservation, c), denied);
    const reversed = { ...c, sources: [c.sources[1], c.sources[0]] as const };
    // A still-valid second prefix or a different revision changes the case.
    for (const wrong of [
      reversed,
      { ...c, revision: 2 },
      { ...c, caseId: hash("sha256", "case-2") },
      { ...c, expires: 201 },
      { ...c, pending: { ...pending, credential: item(view.leaves, 0)[1] } },
      { ...c, pending: { ...pending, payload: Buffer.concat([payload, Buffer.of(0)]) } },
      { ...c, sources: [item(prefixes, 1), item(prefixes, 2)] as const },
      { ...c, reservationId: hash("sha256", "other") },
    ])
      await assert.rejects(reserve(wrong), denied);
    await assert.rejects(reserve({ ...c, writer: "new" }), { message: "custody-mismatch" });
    await assert.rejects(reserve({ ...c, head: { ...head, root: hash("sha256", "other") } }), {
      message: "custody-mismatch",
    });
    // Each backup below starts a distinct synthetic execution at approval.
    const saved = join(folder, "approved");
    copyFileSync(files.reservation, saved);
    const frozen = openSqliteCustody(files.reservation, pins);
    try {
      frozen.change(frozen.snapshot(), { kind: "begin-freeze", head });
    } finally {
      frozen.close();
    }
    await assert.rejects(reserve(c), { message: "custody-mismatch" });
    copyFileSync(saved, files.reservation);
    await assert.rejects(reserve(c, 197), denied);
    await assert.rejects(reserve(c, 200), denied);
    await assert.rejects(reserve(c, 199), denied); // expired stays expired
    observe(c, "unspent");
    copyFileSync(saved, files.reservation);
    // A failure between UPDATE of the approval and CAS of custody is atomic.
    const db = new DatabaseSync(files.reservation);
    try {
      db.exec("CREATE TRIGGER stop BEFORE UPDATE ON custody BEGIN SELECT RAISE(ABORT,'stop'); END");
    } finally {
      db.close();
    }
    await assert.rejects(reserve(c), { message: "stop" });
    observe(c, "unspent");
    copyFileSync(saved, files.reservation);
    crash(import.meta.url, folder, pins, "before");
    observe(c, "unspent");
    crash(import.meta.url, folder, pins, "after");
    observe(c, "interrupted");
    compare("missing", false);
    await assert.rejects(reserve(c), { message: "custody-mismatch" });
    observe(c, "interrupted");
    copyFileSync(saved, files.reservation);
    // A second opener cannot turn an exact pending retry into another use.
    const outcomes = await Promise.allSettled([reserve(c), reserve(c)]);
    assert.equal(outcomes.filter((r) => r.status === "fulfilled").length, 1);
    const rejected = outcomes.find((r) => r.status === "rejected");
    assert(
      rejected?.reason instanceof Error &&
        ["custody-mismatch", "approval-mismatch"].includes(rejected.reason.message),
    );
    observe(c, "spent");
    await assert.rejects(reserve(c), { message: "custody-mismatch" });
    compare("exact", false);
    assert.throws(() => readDisplacementUse(files.reservation, reversed), denied);
    const retained = readDisplacementUse(files.reservation, c);
    const scope = { ...c, approvalDigest: digest };
    await assert.rejects(checkDisplacementFiles(scope, retained, files, opening), {
      message: "custody-mismatch",
    });
    assert.deepEqual(retained, { approvalDigest: digest, used: true, successor: null });
    const authority = openSqliteCustody(files.reservation, pins);
    try {
      authority.change(authority.snapshot(), { kind: "fence" });
    } finally {
      authority.close();
    }
    await checkDisplacementFiles(scope, retained, files, opening);
    await assert.rejects(
      checkDisplacementFiles(scope, retained, { ...files, primary: earlier }, opening),
      {
        message: "custody-mismatch",
      },
    );
    assert.deepEqual(readDisplacementUse(files.reservation, c), retained);
    // Restore only the older decision row. The surviving reservation
    // prevents a new claim, and the missing use cannot support a transfer.
    const damaged = new DatabaseSync(files.reservation);
    try {
      assert.equal(
        damaged.prepare("UPDATE displacement SET used=NULL WHERE id=1").run().changes,
        1,
      );
    } finally {
      damaged.close();
    }
    compare("exact", true);
    assert.throws(() => readDisplacementUse(files.reservation, c), denied);
    await assert.rejects(checkDisplacementFiles(scope, null, files, opening), {
      message: "custody-mismatch",
    });
    await assert.rejects(reserve(c), { message: "custody-mismatch" });
    console.log(
      "Checked one reviewed SQLite reservation, racing claimants, interrupted commits and fenced handoff evidence.",
    );
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}
