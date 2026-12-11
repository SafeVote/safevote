// A stopped, separately held prefix is the only database available here.
// Check the actual command from outside the checkout, then use its exact
// export as the independent history for a saved revision-two submission.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  chmodSync,
  copyFileSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  truncateSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { checkPendingPair } from "../clients/typescript/safevote.ts";
import { collectLiveHistory, openPrefix } from "../remote/format2/prefix.ts";
import { frame, verifyHead } from "../remote/format2/recording.ts";
import { amendedFixture } from "./amended-fixture.ts";
import { definitionLines } from "./definition-fixture.ts";
import { draftFixture } from "./draft-fixture.ts";
import { item, parse } from "./helpers.ts";
import { pendingInput } from "./pending-fixture.ts";
import { printNote, readNote } from "./reference/log.ts";

const fields = definitionLines("tests/fixtures/amended-audit.txt");
const { pin: definition, election, prefixes, valid } = amendedFixture(fields);
const pins = { definition, election };
const initial = item(prefixes, 0);
const draft = draftFixture();
const command = join(import.meta.dirname, "..", "scripts", "export-history.ts");
const cwd = mkdtempSync(join(tmpdir(), "sv-export-"));
const file = (name: string) => join(cwd, name);
const opening = "approved #1.sva";
const retained = "separate #2.sqlite";
const output = "independent copy.sva";
const args = [definition, election, opening, retained, output];
const usage =
  "Usage: node scripts/export-history.ts [--live] DEFINITION ELECTION OPENING RETAINED OUTPUT\n";
const failure = "Could not export voting history.\n";
const success = "Wrote verified voting history.\n";

function inventory() {
  return readdirSync(cwd, { recursive: true, encoding: "utf8" })
    .toSorted()
    .map((name) => {
      const info = lstatSync(file(name), { bigint: true });
      const { ino, mode, ctimeNs, mtimeNs, size } = info;
      const hash = info.isFile()
        ? createHash("sha256")
            .update(readFileSync(file(name)))
            .digest("hex")
        : null;
      return { name, ino, mode, ctimeNs, mtimeNs, size, hash };
    });
}

function run(input: string[], status = 1) {
  const before = inventory();
  const reply = spawnSync(process.execPath, ["--no-warnings", command, ...input], {
    cwd,
    env: {},
    encoding: "utf8",
    timeout: 60000,
    maxBuffer: 1024,
  });
  assert.ifError(reply.error);
  assert.equal(reply.status, status);
  // No paths, packet bytes, private fields or native diagnostics on either channel.
  assert.equal(reply.stdout, status === 0 ? success : "");
  assert.equal(reply.stderr, status === 2 ? usage : status === 1 ? failure : "");
  assert.deepEqual(
    inventory().filter((entry) => status !== 0 || entry.name !== output),
    before,
  );
}

try {
  writeFileSync(file(opening), initial, { mode: 0o600 });
  const store = await openPrefix(file(retained), pins, initial);
  try {
    await store.retain(draft.evidence);
    // The live reader sees only committed bytes. The ordinary forensic
    // export must still refuse the sidecar of this in-flight transaction.
    const writer = new DatabaseSync(file(retained));
    try {
      writer.exec("BEGIN IMMEDIATE; DELETE FROM prefix WHERE size=12");
      assert(lstatSync(file(retained + "-journal")).isFile());
      run(args);
      run(["--live", ...args], 0);
      assert(readFileSync(file(output)).equals(draft.evidence));
      assert(writer.isTransaction);
      writer.exec("ROLLBACK");
      // The first row is already in Lean when the other connection commits.
      // Rewrite the same schema version so every signed row stays valid.
      const collecting = collectLiveHistory(file(retained), pins, initial);
      assert.equal(writer.prepare("PRAGMA user_version").get()?.["user_version"], 1);
      writer.exec("PRAGMA user_version=1");
      await assert.rejects(collecting, { message: "stale-prefix" });
    } finally {
      writer.close();
    }
    await store.retain(valid);
    run(["--live", ...args]); // The first collection cannot be overwritten.
    assert(readFileSync(file(output)).equals(draft.evidence));
    rmSync(file(output));
    run(["--live", ...args], 0);
    assert(readFileSync(file(output)).equals(valid));
    assert.equal(lstatSync(file(output)).mode & 0o777, 0o600);
    rmSync(file(output));
  } finally {
    store.close();
  }
  run(args, 0);
  assert.equal(lstatSync(file(output)).mode & 0o777, 0o600);
  const exported = readFileSync(file(output));
  assert(exported.equals(valid));
  const before = await verifyHead(pins, draft.evidence);
  const after = await verifyHead(pins, valid);
  assert.equal(before.size, 12);
  assert.equal(after.size, 13);
  const request = pendingInput(
    before,
    draft.review.subarray(4, 36),
    draft.submission,
    Buffer.concat([frame(draft.evidence), exported]),
  );
  const reply = await checkPendingPair(
    ".lake/build/bin/safevote",
    "test",
    draft.pin,
    draft.code,
    request,
  );
  assert.deepEqual(parse(Buffer.from(reply).toString()), {
    first: { ...before, position: 12, revision: 2, status: "pending", resolution: "unresolved" },
    second: { ...after, position: 12, revision: 2, status: "exact", resolution: "seen" },
    relation: "first-shorter",
    firstDifference: null,
  });

  // Existing files, either input, and dangling links must never be replaced.
  run(args);
  rmSync(file(output));
  run(args.with(4, opening));
  run(args.with(4, retained));
  symlinkSync("missing destination", file("link"));
  run(args.with(4, "link"));
  mkdirSync(file("shared"));
  chmodSync(file("shared"), 0o755);
  run(args.with(4, "shared/output.sva"));

  run(args.slice(0, -1), 2);
  run([...args, "extra"], 2);
  run(args.with(0, definition.toUpperCase()), 2);
  run(args.with(1, election + "\n"), 2);
  run(args.with(0, election));
  run(args.with(1, definition));
  run(args.with(2, "missing opening"));
  run(args.with(3, "missing database"));
  run([definition, election, retained, opening, output]);
  symlinkSync(opening, file("linked opening"));
  run(args.with(2, "linked opening"));
  symlinkSync(retained, file("linked copy"));
  run(args.with(3, "linked copy"));
  writeFileSync(file("wrong"), draft.evidence, { mode: 0o600 });
  run(args.with(2, "wrong")); // A later, genuine prefix is not the approved opening.
  writeFileSync(file("short"), initial.subarray(0, -1), { mode: 0o600 });
  run(args.with(2, "short"));

  // Reorder two valid signatures without changing a single log entry.
  const note = item(fields, 43);
  const signed = readNote(note);
  const alternate = Buffer.from(initial);
  const offset = initial.indexOf(note);
  assert(offset >= 0);
  alternate.set(printNote({ text: signed.text, lines: signed.lines.toReversed() }), offset);
  assert(!alternate.equals(initial));
  assert.deepEqual(await verifyHead(pins, alternate), await verifyHead(pins, initial));
  writeFileSync(file("same root"), alternate, { mode: 0o600 });
  run(args.with(2, "same root"));
  run(["--live", ...args.with(2, "same root")]);
  run(["--live", ...args.with(1, definition)]);
  run(["--live", ...args.with(3, "linked copy")]);
  run(["--live", ...args.with(4, retained + "-wal")]);
  run(["--live", "--live", ...args], 2);

  // A valid tip cannot hide a damaged link earlier in the retained chain.
  const damaged = "damaged.sqlite";
  copyFileSync(file(retained), file(damaged));
  const db = new DatabaseSync(file(damaged));
  try {
    assert.equal(db.prepare("UPDATE prefix SET previous=1 WHERE size=12").run().changes, 1);
  } finally {
    db.close();
  }
  run(args.with(3, damaged));
  run(["--live", ...args.with(3, damaged)]);
  truncateSync(file(damaged), 256);
  run(args.with(3, damaged));
  chmodSync(file(retained), 0o640);
  run(args);
  chmodSync(file(retained), 0o600);
  run(args.with(4, "Separate #2.sqlite-WAL"));
  for (const suffix of ["-wal", "-shm", "-journal"]) {
    const sidecar = retained + suffix;
    run(args.with(4, sidecar));
    writeFileSync(file(sidecar), "pending recovery");
    run(args);
    rmSync(file(sidecar));
  }
  console.log(
    "Exported an exact signed second history and refused mismatched openings, damaged copies and unsafe destinations.",
  );
} finally {
  rmSync(cwd, { recursive: true, force: true });
}
