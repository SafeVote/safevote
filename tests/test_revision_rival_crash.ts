// Kill the entire poll supervisor, including its private test keys, before
// the recorder receives the checkpoint. A restart has only public keys.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { hash } from "node:crypto";
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
  writeSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { backup, DatabaseSync } from "node:sqlite";
import { prepareAdmissionCustody } from "../scripts/admission-witness-custody.ts";
import type { Slot } from "../remote/format2/persistence.ts";
import { openPrefix } from "../remote/format2/prefix.ts";
import { checkRecording, verifyHead, type Pins } from "../remote/format2/recording.ts";
import { openSqliteCustody } from "../remote/format2/sqlite-custody.ts";
import { statement } from "../remote/sqlite.ts";
import { openPollRecording, type PollBackend } from "../scripts/dev/poll-recording.ts";
import { sqlitePollBackend } from "../scripts/dev/sqlite-poll.ts";
import { revisionPackets, visible } from "../specs/mbt/revision-rival-runner.ts";
import { definitionLines } from "./definition-fixture.ts";
import { checkpointNames, guardedRivalFixture } from "./guarded-rival-fixture.ts";
import { item } from "./helpers.ts";

type Cut = "intake" | "witness" | "assembled";

interface Primary extends PollBackend {
  observe(pins: Pins): Promise<{ slots: Slot[]; histories: Uint8Array[] }>;
  close(): void | Promise<void>;
}

function stop(): never {
  process.kill(process.pid, "SIGKILL");
  assert.fail("supervisor survived termination");
}

function holder(folder: string) {
  return join(dirname(folder), "evidence");
}

function notePath(folder: string) {
  return join(holder(folder), "admission.note");
}

async function writer(folder: string, cut: Cut, backend: PollBackend) {
  const {
    intake,
    witness,
    voting,
    canvass,
    signedAt,
    fields,
    opening,
    pins,
    initial,
    a,
    b,
    head,
    left,
    right,
  } = await guardedRivalFixture();
  writeFileSync(
    join(folder, "public.txt"),
    [intake.publicKey, witness.publicKey, voting, canvass, opening, ...fields]
      .map((bytes) => Buffer.from(bytes).toString("base64"))
      .join("\n"),
  );
  const chosen = cut === "witness" ? b : a;
  const archive = await prepareAdmissionCustody(
    holder(folder),
    pins,
    initial,
    cut === "witness" ? right.checkpoint : left.checkpoint,
    signedAt + 1,
  );
  function key(role: "intake" | "witness") {
    const owner = role === "intake" ? intake : witness;
    return {
      publicKey: owner.publicKey,
      async sign(message: Uint8Array) {
        const signature = await owner.sign(message);
        // The grant is durable, the key ran, but the signer has no reply.
        writeSync(1, role + "\n");
        if (cut === "intake" && role === "intake") stop();
        if (role === "witness" && cut === "assembled") {
          // A genuine prior copy of this signer, before the witness reply is saved.
          const db = new DatabaseSync(join(folder, `admission-${head.size}-signer.sqlite`), {
            readOnly: true,
          });
          const older = join(folder, "older.sqlite");
          try {
            await backup(db, older);
            chmodSync(older, 0o600);
          } finally {
            db.close();
          }
        }
        return signature;
      },
    };
  }
  const poll = await openPollRecording(
    folder,
    pins,
    initial,
    backend,
    false,
    hash("sha256", voting),
    hash("sha256", canvass),
    { ...checkpointNames, intake: key("intake"), witness: key("witness"), now: () => signedAt + 1 },
    {
      checkpointDigest: archive.checkpointDigest,
      async retain(first, second) {
        assert.equal(first.buffer.byteLength, first.byteLength);
        assert.equal(second.buffer.byteLength, second.byteLength);
        if (cut === "assembled") {
          // The same roster and time cannot authenticate another proposal.
          const rival = await prepareAdmissionCustody(
            holder(folder),
            pins,
            initial,
            right.checkpoint,
            signedAt + 1,
          );
          await assert.rejects(rival.retain(first, second));
          assert.deepEqual(readdirSync(holder(folder)), []);
        }
        await archive.retain(first, second);
        // Both verified replies reached the independent holder. The local
        // signer has granted the witness call but has not saved its reply.
        if (cut === "witness") stop();
        first.fill(0);
        second.fill(0);
      },
    },
  );
  await poll.store.record(head, chosen.submission, async (text) => {
    const note = await poll.witness(text);
    assert(readFileSync(notePath(folder)).equals(note));
    // Only the stopped comparison sees this copy. Restart must still find
    // the original signatures in the supervisor's own journals.
    writeSync(1, hash("sha256", note));
    stop();
  });
  assert.fail("checkpoint reached the recorder");
}

function terminate(folder: string, cut: Cut) {
  const child = spawnSync(process.execPath, [...process.argv.slice(1), folder, cut], {
    encoding: "utf8",
    timeout: 120_000,
  });
  assert.ifError(child.error);
  assert.equal(child.signal, "SIGKILL", child.stderr);
  if (cut === "assembled") assert.match(child.stdout, /^intake\nwitness\n[0-9a-f]{64}$/);
  else assert.equal(child.stdout, cut === "intake" ? "intake\n" : "intake\nwitness\n");

  return child.stdout;
}

async function restart(folder: string, cut: Cut, backend: Primary, trace: string) {
  const data = definitionLines(join(folder, "public.txt"));
  const { pins, initial, oldTracker, a, b } = revisionPackets(data.slice(5), item(data, 4));
  const head = await verifyHead(pins, initial);
  const [chosen, rival] = cut === "witness" ? ([b, a] as const) : ([a, b] as const);
  let calls = 0;
  function unexpected(): never {
    calls++;
    throw Error("signing or clock access after restart");
  }
  const open = () =>
    openPollRecording(
      folder,
      pins,
      initial,
      backend,
      true,
      hash("sha256", item(data, 2)),
      hash("sha256", item(data, 3)),
      {
        ...checkpointNames,
        intake: { publicKey: item(data, 0), sign: unexpected },
        witness: { publicKey: item(data, 1), sign: unexpected },
        now: unexpected,
      },
    );

  async function inspect(history: Buffer, note: Buffer | null) {
    const { slots, histories } = await backend.observe(pins);
    assert.equal(histories.length, note ? 2 : 1);
    assert(initial.equals(item(histories, 0)));
    assert(history.equals(item(histories, histories.length - 1)));
    assert.equal(slots.length, 1);
    const row = item(slots, 0);
    assert.equal(row.position, head.size);
    assert(chosen.submission.equals(row.payload));
    assert.equal(row.credential.length, 0);
    if (note) assert(row.note && note.equals(row.note));
    else assert.equal(row.note, null);
    const prefix = await openPrefix(join(folder, "prefix.sqlite"), pins);
    try {
      const retained = await prefix.read();
      assert.deepEqual(retained.history, history);
      const ballots = [[7, 1, oldTracker]];
      if (note) ballots.push([9, 2, chosen.tracker]);
      assert.deepEqual(visible(pins, retained), ballots);
    } finally {
      prefix.close();
    }
    return snapshot();
  }

  function snapshot() {
    const authority = openSqliteCustody(join(folder, "reservation.sqlite"), pins);
    try {
      return authority.snapshot();
    } finally {
      authority.close();
    }
  }

  const prior = await inspect(initial, null);
  assert.deepEqual(readdirSync(holder(folder)), cut === "intake" ? [] : ["admission.note"]);
  if (cut !== "intake") assert.equal(statSync(notePath(folder)).mode & 0o777, 0o600);
  // Inspect the stopped copies before any restart. A matching packet and a
  // saved checkpoint still cannot settle an unanswered grant.
  const sqlite = backend.writer === "supervisor";
  const candidate = join(folder, "candidate.sqlite");
  if (sqlite) {
    // SIGKILL can leave WAL sidecars. Use SQLite's consistent backup, never
    // remove or ignore a journal to make an interrupted primary look stopped.
    const db = new DatabaseSync(join(folder, "primary.sqlite"), { readOnly: true });
    try {
      await backup(db, candidate);
    } finally {
      db.close();
    }
  }
  const opening = join(folder, "opening.sva");
  writeFileSync(opening, initial, { mode: 0o600, flag: "wx" });
  const signer = join(folder, `admission-${head.size}-signer.sqlite`);
  const original = readFileSync(signer);
  const independent = join(folder, "independent.sva");
  function compare(
    path: string,
    expected: "unresolved" | "matching" | "different" | "missing",
    packet = false,
  ) {
    const report = spawnSync(
      process.execPath,
      [
        sqlite ? "scripts/dev/compare-poll.ts" : "deploy/postgres/compare-poll.ts",
        pins.definition,
        pins.election,
        opening,
        ...(sqlite ? [candidate] : []),
        join(folder, "prefix.sqlite"),
        "--reservation",
        join(folder, "reservation.sqlite"),
        "--signer",
        path,
        ...(packet
          ? ["--witness-history", independent]
          : cut === "intake"
            ? []
            : ["--witness", notePath(folder)]),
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
          pending: true,
          stages: [],
          authority: "unknown",
          reservation: {
            primary: "exact",
            checkpoint:
              cut === "assembled"
                ? "both-saved"
                : cut === "intake"
                  ? "intake-granted"
                  : "witness-granted",
            winner: false,
            fenced: false,
            signer: expected,
            ...(cut !== "intake" && { witness: expected === "matching" ? "same" : "verified" }),
          },
        }) +
          "\n",
      "unexpected stopped reservation report",
    );
  }
  compare(signer, cut === "assembled" ? "matching" : "unresolved");
  if (cut === "witness") {
    // A separate custodian can supply the complete signed history. Even
    // an exact verified extension cannot settle the unsaved local reply.
    const note = readFileSync(notePath(folder));
    const next = await checkRecording(pins, initial, chosen.submission, note);
    writeFileSync(independent, next.history, { mode: 0o600, flag: "wx" });
    compare(signer, "unresolved", true);
    rmSync(independent);
  }
  if (cut === "assembled") {
    compare(join(folder, "older.sqlite"), "different");
    compare(join(folder, "missing.sqlite"), "missing");
  }
  renameSync(holder(folder), join(dirname(folder), "sequestered"));
  assert(original.equals(readFileSync(signer)));
  assert.deepEqual(snapshot(), prior);
  assert.deepEqual(prior.head, head);
  assert.deepEqual(prior.pending, {
    position: 9,
    payload: chosen.submission,
    credential: Buffer.alloc(0),
  });
  assert.equal(prior.winner, null);
  assert.equal(prior.signer?.revision, cut === "intake" ? 2 : cut === "witness" ? 4 : 5);
  if (cut !== "assembled") {
    for (let i = 0; i < 2; i++) {
      await assert.rejects(open(), { message: "witness-signer-unresolved" });
      assert.deepEqual(await inspect(initial, null), prior);
    }
  } else {
    const poll = await open();
    try {
      await assert.rejects(poll.store.record(head, rival.submission, poll.witness), {
        message: "recording-pending",
      });
      const recovered = await poll.store.resume(poll.witness);
      const settled = snapshot();
      assert.equal(settled.pending, null);
      assert.equal(settled.signer, null);
      assert.equal(settled.serial, prior.serial + 1);
      const note = settled.winner?.note;
      assert(note);
      assert.equal(trace, "intake\nwitness\n" + hash("sha256", note));
      const expected = await checkRecording(pins, initial, chosen.submission, note);
      assert.deepEqual(recovered, expected);
      assert.deepEqual(await poll.store.record(head, chosen.submission, poll.witness), expected);
      await assert.rejects(poll.store.record(head, rival.submission, poll.witness), {
        message: "stale-head",
      });
      assert.deepEqual(await inspect(expected.history, note), settled);
    } finally {
      poll.close();
    }
  }
  assert.equal(calls, 0);
}

// A child re-enters the current test driver with its original arguments
// (including the disposable socket on PostgreSQL), then the folder and cut.
export async function revisionCrashes(
  label: string,
  args: string[],
  connect: (folder: string) => Promise<Primary>,
): Promise<void> {
  if (args.length) {
    assert.equal(args.length, 2);
    const folder = item(args, 0);
    const cut = item(args, 1);
    assert(cut === "intake" || cut === "witness" || cut === "assembled");
    const backend = await connect(folder);
    try {
      await writer(folder, cut, backend);
    } finally {
      await backend.close();
    }
    return;
  }
  for (const cut of ["intake", "witness", "assembled"] as const) {
    const root = mkdtempSync(join(tmpdir(), "sv-rival-crash-"));
    const folder = join(root, "poll");
    try {
      mkdirSync(folder, { mode: 0o700 });
      mkdirSync(holder(folder), { mode: 0o700 });
      const trace = terminate(folder, cut);
      const backend = await connect(folder);
      try {
        await restart(folder, cut, backend, trace);
      } finally {
        await backend.close();
      }
      console.log(label, "guarded revision checked after SIGKILL at", cut);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }
}

if (import.meta.main) {
  await revisionCrashes("SQLite", process.argv.slice(2), async (folder) => {
    const file = join(folder, "primary.sqlite");
    return {
      ...sqlitePollBackend(file),
      async observe() {
        const db = new DatabaseSync(file, { readOnly: true });
        try {
          const slots = statement<Slot>(
            db,
            "SELECT position, payload, credential, note FROM slots",
          ).all();
          const histories = statement<{ history: Uint8Array }>(
            db,
            "SELECT history FROM history ORDER BY size",
          )
            .all()
            .map((row) => row.history);
          return { slots, histories };
        } finally {
          db.close();
        }
      },
      close() {}, // The SQLite recording store closes its own handle.
    };
  });
}
