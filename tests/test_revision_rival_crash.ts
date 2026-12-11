// Kill the entire SQLite supervisor, including its private test keys, before
// the recorder receives the checkpoint. A restart has only public keys.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { hash } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync, writeSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import type { Slot } from "../remote/format2/persistence.ts";
import { openPrefix } from "../remote/format2/prefix.ts";
import { checkRecording, verifyHead } from "../remote/format2/recording.ts";
import { openSqliteCustody } from "../remote/format2/sqlite-custody.ts";
import { statement } from "../remote/sqlite.ts";
import { openPollRecording } from "../scripts/dev/poll-recording.ts";
import { sqlitePollBackend } from "../scripts/dev/sqlite-poll.ts";
import { revisionPackets, visible } from "../specs/mbt/revision-rival-runner.ts";
import { definitionLines } from "./definition-fixture.ts";
import { checkpointNames, guardedRivalFixture } from "./guarded-rival-fixture.ts";
import { item } from "./helpers.ts";

type Cut = "intake" | "witness" | "assembled";

function stop(): never {
  process.kill(process.pid, "SIGKILL");
  assert.fail("supervisor survived termination");
}

async function writer(folder: string, cut: Cut) {
  const { intake, witness, voting, canvass, signedAt, fields, opening, pins, initial, a, b, head } =
    await guardedRivalFixture();
  writeFileSync(
    join(folder, "public.txt"),
    [intake.publicKey, witness.publicKey, voting, canvass, opening, ...fields]
      .map((bytes) => Buffer.from(bytes).toString("base64"))
      .join("\n"),
  );
  function key(role: "intake" | "witness") {
    const owner = role === "intake" ? intake : witness;
    return {
      publicKey: owner.publicKey,
      async sign(message: Uint8Array) {
        const signature = await owner.sign(message);
        // The grant is durable, the key ran, but the signer has no reply.
        writeSync(1, role + "\n");
        if (role === cut) stop();
        return signature;
      },
    };
  }
  const poll = await openPollRecording(
    folder,
    pins,
    initial,
    sqlitePollBackend(join(folder, "primary.sqlite")),
    false,
    hash("sha256", voting),
    hash("sha256", canvass),
    { ...checkpointNames, intake: key("intake"), witness: key("witness"), now: () => signedAt + 1 },
  );
  const chosen = cut === "witness" ? b : a;
  await poll.store.record(head, chosen.submission, async (text) => {
    const note = await poll.witness(text);
    // Pass only a digest to the test observer. Recovery must find the
    // original signatures in the supervisor's own journals.
    writeSync(1, hash("sha256", note));
    stop();
  });
  assert.fail("checkpoint reached the recorder");
}

async function restart(folder: string, cut: Cut) {
  const child = spawnSync(process.execPath, [fileURLToPath(import.meta.url), folder, cut], {
    encoding: "utf8",
    timeout: 120_000,
  });
  assert.ifError(child.error);
  assert.equal(child.signal, "SIGKILL", child.stderr);
  if (cut === "assembled") assert.match(child.stdout, /^intake\nwitness\n[0-9a-f]{64}$/);
  else assert.equal(child.stdout, cut === "intake" ? "intake\n" : "intake\nwitness\n");

  const data = definitionLines(join(folder, "public.txt"));
  const { pins, initial, oldTracker, a, b } = revisionPackets(data.slice(5), item(data, 4));
  const head = await verifyHead(pins, initial);
  const [chosen, rival] = cut === "witness" ? ([b, a] as const) : ([a, b] as const);
  const file = join(folder, "primary.sqlite");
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
      sqlitePollBackend(file),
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
    const db = new DatabaseSync(file, { readOnly: true });
    try {
      const rows = statement<Slot>(
        db,
        "SELECT position, payload, credential, note FROM slots",
      ).all();
      assert.equal(rows.length, 1);
      const row = item(rows, 0);
      assert.equal(row.position, head.size);
      assert(chosen.submission.equals(row.payload));
      assert.equal(row.credential.length, 0);
      if (note) assert(row.note && note.equals(row.note));
      else assert.equal(row.note, null);
    } finally {
      db.close();
    }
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
      assert.equal(child.stdout, "intake\nwitness\n" + hash("sha256", note));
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

if (process.argv.length === 4) {
  const cut = item(process.argv, 3);
  assert(cut === "intake" || cut === "witness" || cut === "assembled");
  await writer(item(process.argv, 2), cut);
} else {
  for (const cut of ["intake", "witness", "assembled"] as const) {
    const folder = mkdtempSync(join(tmpdir(), "sv-rival-crash-"));
    try {
      await restart(folder, cut);
      console.log("SQLite guarded revision checked after SIGKILL at", cut);
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
  }
}
