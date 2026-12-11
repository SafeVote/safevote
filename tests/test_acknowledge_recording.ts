// Exercise the operator command in a separate process with only packaged
// modules. Keep the original primary and both independent stores on disk.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { hash } from "node:crypto";
import {
  chmodSync,
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import type { CustodyBinding } from "../remote/format2/custody-dispatch.ts";
import { openPrefix } from "../remote/format2/prefix.ts";
import { verifyHead } from "../remote/format2/recording.ts";
import type { CustodyState } from "../remote/format2/reservation-custody.ts";
import { withRetention } from "../remote/format2/retained-store.ts";
import { openSqliteCustody } from "../remote/format2/sqlite-custody.ts";
import { openRecordingStore } from "../remote/format2/store.ts";
import { pollFiles } from "../scripts/package-poll.ts";
import { amendedFixture } from "./amended-fixture.ts";
import { draftFixture } from "./draft-fixture.ts";
import { readNote } from "./reference/log.ts";

const pg = process.argv[2] ? await import("../deploy/postgres/transfer-fixture.ts") : undefined;
const writer = pg ? "sv_poll" : "supervisor";
const owner = pg?.connect("sv_owner");
const pool = pg?.connect(writer);
const { pin, election, view } = amendedFixture();
const pins = { definition: pin, election };
const { evidence, submission, changedEvidence } = draftFixture();
const head = await verifyHead(pins, evidence);
const root = mkdtempSync(join(tmpdir(), "sv-ack #"));
const folder = join(root, "private");
const prefixPath = join(folder, "prefix.sqlite");
const authorityPath = join(folder, "reservation.sqlite");
const primaryPath = join(folder, "test.sqlite");
const entry = (pg ? "deploy/postgres" : "scripts/dev") + "/acknowledge-recording.ts";
const env = pg
  ? { SV_POLL_SOCKET: pg.socket, SV_POLL_DATABASE: "postgres", SV_POLL_USER: writer }
  : {};
const args = [pin, election, prefixPath, "--confirm"];

function install() {
  mkdirSync(folder, { mode: 0o700 });
  for (const source of [
    ...pollFiles(pg ? "postgres" : "sqlite").filter((name) => name.endsWith(".ts")),
    ".lake/build/bin/safevote",
  ]) {
    const target = join(root, source);
    mkdirSync(dirname(target), { recursive: true });
    copyFileSync(source, target);
  }
  writeFileSync(join(root, "package.json"), '{"type":"module"}');
  if (pg) symlinkSync(resolve("deploy/node_modules"), join(root, "deploy/node_modules"), "dir");
}

async function open(binding: CustodyBinding, initial?: Buffer) {
  if (pool)
    return (await import("../deploy/postgres/format2.ts")).openPostgresRecordingStore(
      pool,
      pins,
      initial,
      binding,
    );
  return openRecordingStore(primaryPath, pins, initial, undefined, binding);
}

let signatures = 0;
async function interrupt() {
  const authority = openSqliteCustody(authorityPath, pins, { writer, head });
  const prefix = await openPrefix(prefixPath, pins, evidence);
  try {
    const raw = await open(
      {
        writer,
        authority: {
          ...authority,
          change(prior, action) {
            if (action.kind === "acknowledge") throw Error("interrupt-after-primary");
            return authority.change(prior, action);
          },
        },
      },
      evidence,
    );
    const store = withRetention(raw, pins, prefix);
    try {
      await assert.rejects(
        store.record(head, submission, async (text) => {
          ++signatures;
          assert.deepEqual(text, readNote(view.rules.note).text);
          // The signed fixture uses two different signing times. Simulate only
          // the signer anchors, using the real CAS and no local signer file.
          let state = authority.snapshot();
          const reservation = state.pending;
          assert(reservation);
          assert.equal(state.signer, null);
          const identity = hash("sha256", text);
          for (let revision = 0; revision <= 5; revision++) {
            const digest = hash("sha256", Buffer.concat([Buffer.of(revision), view.rules.note]));
            state = authority.change(state, {
              kind: "checkpoint",
              reservation,
              next: { identity, revision, digest },
            });
          }
          return view.rules.note;
        }),
        /interrupt-after-primary/,
      );
      assert.equal(signatures, 1);
      const interrupted = authority.snapshot();
      assert.deepEqual(interrupted.pending?.payload, submission);
      assert.equal(interrupted.serial, 1);
      assert.equal(interrupted.signer?.revision, 5);
      assert.deepEqual(interrupted.winner?.note, view.rules.note);
      assert.deepEqual((await prefix.read()).history, evidence);
    } finally {
      store.close();
    }
    await assert.rejects(open({ writer, authority }), /custody-mismatch/);
    return authority.snapshot();
  } finally {
    prefix.close();
    authority.close();
  }
}

async function primaryState() {
  if (!owner) return hash("sha256", readFileSync(primaryPath));
  const tables = ["election", "slots", "history", "journal", "frozen"];
  return (
    await owner.query<{ source: string; xmin: string; ctid: string }>(
      tables
        .map((name) => `SELECT '${name}' AS source,xmin::text,ctid::text FROM sv_format2.${name}`)
        .join(" UNION ALL ") + " ORDER BY 1,2,3",
    )
  ).rows;
}

function copies() {
  return readdirSync(folder)
    .toSorted()
    .map((name) => [name, hash("sha256", readFileSync(join(folder, name)))]);
}

function run(status: number, argv = args) {
  const before = copies();
  const reply = spawnSync(process.execPath, ["--no-warnings", join(root, entry), ...argv], {
    cwd: folder,
    env,
    timeout: 90000,
    encoding: "utf8",
  });
  assert.ifError(reply.error);
  assert.equal(reply.status, status, reply.stderr);
  assert.equal(reply.stdout, status === 0 ? "Acknowledged the verified recording.\n" : "");
  assert.equal(
    reply.stderr,
    status === 0
      ? ""
      : status === 2
        ? "Usage: node " + entry + " DEFINITION ELECTION PREFIX --confirm\n"
        : "Could not acknowledge the recording. Keep voting stopped and preserve the original stores.\n",
  );
  if (status !== 0) assert.deepEqual(copies(), before);
}

async function resume(interrupted: CustodyState) {
  const authority = openSqliteCustody(authorityPath, pins);
  const prefix = await openPrefix(prefixPath, pins);
  try {
    const prior = authority.snapshot();
    assert(interrupted.winner);
    assert.deepEqual(prior, {
      ...interrupted,
      head: interrupted.winner.head,
      serial: 2,
      pending: null,
      signer: null,
    });
    assert.deepEqual((await prefix.read()).history, changedEvidence);
    const store = withRetention(await open({ writer, authority }), pins, prefix);
    try {
      const receipt = await store.record(head, submission, async () => {
        ++signatures;
        assert.fail("unexpected second witness request");
      });
      assert.deepEqual(receipt.history, changedEvidence);
      assert.equal(signatures, 1);
      assert.deepEqual(authority.snapshot(), prior);
    } finally {
      store.close();
    }
  } finally {
    prefix.close();
    authority.close();
  }
}

try {
  install();
  if (owner && pg) {
    await pg.install(owner);
    await owner.query("CREATE ROLE sv_poll LOGIN");
    await (await import("../deploy/postgres/format2.ts")).grantFormat2(owner, writer, "guarded");
  }
  const interrupted = await interrupt();
  const before = await primaryState();
  run(2, args.slice(0, 3));
  run(1, ["0".repeat(64), election, prefixPath, "--confirm"]);
  for (const marker of [
    prefixPath + "-wal",
    authorityPath + "-journal",
    join(folder, "close.sqlite"),
  ]) {
    writeFileSync(marker, "interrupted", { flag: "wx" });
    run(1);
    unlinkSync(marker);
  }
  chmodSync(prefixPath, 0o644);
  run(1);
  chmodSync(prefixPath, 0o600);
  const saved = join(root, "saved");
  renameSync(authorityPath, saved);
  run(1);
  symlinkSync(saved, authorityPath);
  run(1);
  unlinkSync(authorityPath);
  renameSync(saved, authorityPath);
  const files = readdirSync(folder).toSorted();
  run(0);
  assert.deepEqual(readdirSync(folder).toSorted(), files);
  // The CLI may only acknowledge an outstanding request. A settled journal
  // is checked by ordinary restart and exact receipt replay.
  run(1);
  assert.deepEqual(await primaryState(), before);
  await resume(interrupted);
  console.log(
    (pg ? "PostgreSQL" : "SQLite") +
      " operator recovered the exact committed ballot without another signature.",
  );
} finally {
  await pool?.end();
  await owner?.end();
  rmSync(root, { recursive: true, force: true });
}
