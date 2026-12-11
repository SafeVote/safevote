// The keys stay with the parent. Kill the real supervised recorder during
// initial signer provisioning and between the two checkpoint signatures.
import assert from "node:assert/strict";
import { fork } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { SignedRow } from "../remote/format2/close.ts";
import { openCountSignerCheckpoint } from "../remote/format2/count-signer-checkpoint.ts";
import type { CheckpointKeys, PublicElection } from "../remote/format2/setup.ts";
import { openSqliteCloseCustody } from "../remote/format2/sqlite-close-custody.ts";
import { openSqliteCustody } from "../remote/format2/sqlite-custody.ts";
import { openPollRecording } from "../scripts/dev/poll-recording.ts";
import { sqlitePollBackend } from "../scripts/dev/sqlite-poll.ts";
import { killAtCommit, unexpected } from "./recorder-crash.ts";
import { scheduledElection } from "./recording-window.ts";
import { readNote, signedMessage } from "./reference/log.ts";

const times = { "close-witness": 1800000001, "count-witness": 1800000002 };
type Stage = keyof typeof times;
const boundaries = ["empty", "shell", "anchored", "installed"] as const;
type Boundary = (typeof boundaries)[number];
type Election = Pick<PublicElection, "pins" | "history" | "votingKeyDigest" | "canvassKeyDigest">;
type Init = Election & {
  origin: string;
  name: string;
  intake: Uint8Array;
  witness: Uint8Array;
};
const blocked = { voting: unexpected, canvass: unexpected, count: unexpected };

function open(folder: string, election: Election, keys: CheckpointKeys, restart = true) {
  return openPollRecording(
    folder,
    election.pins,
    election.history,
    sqlitePollBackend(join(folder, "primary.sqlite"), () => 200),
    restart,
    election.votingKeyDigest,
    election.canvassKeyDigest,
    keys,
  );
}

function receive<T>(): Promise<T> {
  return new Promise((resolve) => process.once("message", resolve));
}

async function interrupt(folder: string, stage: Stage | "voting", point: string) {
  const revision = Number(point);
  const init = await receive<Init>();
  function request<T>(role: string, message: Uint8Array): Promise<T> {
    const result = receive<T>();
    assert(typeof process.send === "function");
    process.send([role, Buffer.from(message)]);
    return result;
  }
  const signer = (role: "intake" | "witness") => ({
    publicKey: init[role],
    sign: (message: Uint8Array) => request<Uint8Array>(role, message),
  });
  let samples = 0;
  const fresh = stage === "voting" || (stage === "close-witness" && revision === 3);
  const recording = await open(
    folder,
    init,
    {
      origin: init.origin,
      name: init.name,
      intake: signer("intake"),
      witness: signer("witness"),
      now() {
        // Only a new stage can take a clock sample.
        assert(stage !== "voting");
        assert.equal(revision, 3);
        assert.equal(++samples, 1);
        return times[stage];
      },
    },
    !fresh,
  );
  const head = await recording.store.head();
  if (fresh) await recording.store.freeze(head);
  const path = join(folder, stage + "-signer.sqlite");
  killAtCommit(stage, (db) => {
    if (stage === "voting") {
      // privateFile validates each new schema in an empty transaction.
      // The independent checkpoint then commits before the local signer.
      const checkpoint = point === "empty" || point === "anchored";
      if (db.location() !== (checkpoint ? join(folder, "voting-checkpoint.sqlite") : path))
        return undefined;
      const row = db
        .prepare(checkpoint ? "SELECT revision FROM checkpoint" : "SELECT revision FROM voting")
        .get();
      if (point === "empty" || point === "shell") return row ? undefined : "after";
      return row?.["revision"] === 0 ? "after" : undefined;
    }
    if (db.location() !== path) return undefined;
    if (db.prepare("SELECT 1 FROM witness WHERE revision=?").get(revision)) {
      assert.equal(samples, revision === 3 ? 1 : 0);
      return "after";
    }
    return undefined;
  });
  await recording.finish(head, {
    voting: (message) => request<SignedRow>("voting", message),
    canvass: (message) => request<SignedRow>("canvass", message),
    count: (message) => request<SignedRow>("count", message),
  });
  assert.fail("recorder escaped crash point");
}

type Signature = { message: Buffer; bytes: Buffer };
async function crash(
  folder: string,
  election: PublicElection,
  stage: Stage | "voting",
  revision: 3 | 4 | Boundary,
) {
  const { pins, history, votingKeyDigest, canvassKeyDigest, checkpointKeys, operators } = election;
  const { origin, name, intake, witness } = checkpointKeys;
  const child = fork(new URL(import.meta.url), [folder, stage, String(revision)], {
    serialization: "advanced",
    stdio: ["ignore", "pipe", "inherit", "ipc"],
    execArgv: [],
    env: {},
    timeout: 90000,
  });
  const expected =
    stage === "voting" || revision === 4
      ? []
      : stage === "close-witness"
        ? ["voting", "canvass", "intake"]
        : ["witness", "count", "intake"];
  const signed: Partial<Record<"intake" | "witness", Signature>> = {};
  let marker = "";
  child.stdout?.on("data", (chunk: Buffer) => {
    marker += chunk.toString();
  });
  async function dispatch(value: unknown) {
    assert(Array.isArray(value) && value.length === 2);
    const fields: readonly unknown[] = value;
    const [role, message] = fields;
    assert(Buffer.isBuffer(message));
    assert.equal(role, expected.shift());
    if (role === "intake" || role === "witness") {
      const bytes = Buffer.from(await checkpointKeys[role].sign(message));
      signed[role] = { message, bytes };
      child.send(bytes);
    } else {
      assert(role === "voting" || role === "canvass" || role === "count");
      child.send(await operators[role](message));
    }
  }
  const done = new Promise<NodeJS.Signals | null>((resolve, reject) => {
    child.once("error", reject);
    child.once("close", (_, signal) => resolve(signal));
    child.on("message", (value) => {
      void dispatch(value).catch(reject);
    });
  });
  try {
    child.send({
      pins,
      history,
      votingKeyDigest,
      canvassKeyDigest,
      origin,
      name,
      intake: intake.publicKey,
      witness: witness.publicKey,
    } satisfies Init);
    assert.equal(await done, "SIGKILL");
    assert.equal(marker, stage);
    assert.deepEqual(expected, []);
    return signed;
  } finally {
    if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
  }
}

function checkSaved(folder: string, stage: Stage, revision: number, signatures: Buffer) {
  const db = new DatabaseSync(join(folder, stage + "-signer.sqlite"), { readOnly: true });
  try {
    const row = db.prepare("SELECT revision,signed_at,signatures FROM witness").get();
    assert.deepEqual(
      { ...row },
      { revision, signed_at: times[stage], signatures: new Uint8Array(signatures) },
    );
  } finally {
    db.close();
  }
}

function journals(folder: string, election: PublicElection) {
  const authority = openSqliteCustody(join(folder, "reservation.sqlite"), election.pins);
  try {
    const ledger = openSqliteCloseCustody(join(folder, "close.sqlite"), election.pins, authority);
    try {
      return {
        state: authority.snapshot(),
        binding: authority.closeBinding(),
        ledger: ledger.snapshot(),
      };
    } finally {
      ledger.close();
    }
  } finally {
    authority.close();
  }
}

function slot(folder: string, election: PublicElection, stage: Stage) {
  const saved = journals(folder, election).ledger[stage];
  assert(saved);
  return saved;
}

function silent(keys: CheckpointKeys): CheckpointKeys {
  return {
    ...keys,
    now: unexpected,
    intake: { publicKey: keys.intake.publicKey, sign: unexpected },
    witness: { publicKey: keys.witness.publicKey, sign: unexpected },
  };
}

// The provisioning proposal needs independent evidence that no signer has
// been issued. The supervisor has no such authority. Even an authentic empty
// checkpoint alone must block restart before the first voting request.
async function checkProvisioning(folder: string, election: PublicElection, point: Boundary) {
  mkdirSync(folder);
  await crash(folder, election, "voting", point);
  const keys = silent(election.checkpointKeys);
  const signer = join(folder, "voting-signer.sqlite");
  const checkpoint = join(folder, "voting-checkpoint.sqlite");
  const before = journals(folder, election);
  assert(before.binding?.acknowledged);
  assert.equal(before.state.freeze, "frozen");
  assert.equal(before.ledger.serial, 0);
  assert.equal(before.ledger.voting, null);
  const saved = openCountSignerCheckpoint(checkpoint);
  try {
    const anchor = saved.snapshot();
    if (point === "empty" || point === "shell") assert.equal(anchor, null);
    else assert.equal(anchor?.revision, 0);
    assert.equal(existsSync(signer), point !== "empty");
    if (point !== "empty") {
      // Open read/write so SQLite can roll back the interrupted transaction.
      const db = new DatabaseSync(signer);
      try {
        const row = db.prepare("SELECT identity,revision FROM voting").get();
        if (point === "installed") {
          assert.equal(row?.["identity"], anchor?.identity);
          assert.equal(row?.["revision"], 0);
        } else assert.equal(row, undefined);
      } finally {
        db.close();
      }
    }
  } finally {
    saved.close();
  }

  const pair = () => [readFileSync(checkpoint), existsSync(signer) ? readFileSync(signer) : null];
  const original = pair();
  for (let attempt = 0; attempt < 2; attempt++) {
    if (point === "installed") (await open(folder, election, keys)).close();
    else
      await assert.rejects(
        open(folder, election, keys),
        point === "empty" ? { code: "ENOENT" } : { message: "voting-signer-mismatch" },
      );
    assert.deepEqual(pair(), original);
    assert.deepEqual(journals(folder, election), before);
  }
  if (point === "installed") {
    const authority = openSqliteCustody(join(folder, "reservation.sqlite"), election.pins);
    try {
      const fenced = authority.change(before.state, { kind: "fence" });
      await assert.rejects(open(folder, election, keys), { message: "custody-mismatch" });
      assert.deepEqual(authority.snapshot(), fenced);
      assert.deepEqual(pair(), original);
    } finally {
      authority.close();
    }
  }
}

async function checkInterrupted(
  folder: string,
  election: PublicElection,
  stage: Stage,
  intake: Signature,
) {
  checkSaved(folder, stage, 3, intake.bytes);
  const intent = slot(folder, election, stage);
  assert.equal(intent.response, null);
  // An isolated stopped copy takes the other crash branch. No key is
  // invoked on that copy, even after a durable but unresolved witness grant.
  const copy = folder + "-" + stage;
  cpSync(folder, copy, { recursive: true });
  await crash(copy, election, stage, 4);
  checkSaved(copy, stage, 4, intake.bytes);
  const stopped = await open(copy, election, silent(election.checkpointKeys));
  try {
    const head = await stopped.store.head();
    await assert.rejects(stopped.finish(head, blocked), { message: "witness-signer-unresolved" });
  } finally {
    stopped.close();
  }
  checkSaved(copy, stage, 4, intake.bytes);
  assert.deepEqual(slot(copy, election, stage), intent);
}

function checkComplete(
  folder: string,
  election: PublicElection,
  stage: Stage,
  intake: Signature,
  witness: Signature,
) {
  const saved = slot(folder, election, stage);
  assert(saved.acknowledged && saved.response);
  const { text, lines } = readNote(saved.response);
  const { origin, name } = election.checkpointKeys;
  assert.equal(lines.length, 2);
  for (const [index, signer, result] of [
    [0, origin, intake],
    [1, name, witness],
  ] as const) {
    const line = lines[index];
    assert(line && line.name === signer);
    const signature = Buffer.from(line.signature);
    assert.equal(signature.readBigUInt64BE(), BigInt(times[stage]));
    assert.deepEqual(signature.subarray(8), result.bytes);
    assert.deepEqual(
      result.message,
      Buffer.from(signedMessage("subtree/v1", signer, times[stage], text)),
    );
  }
  checkSaved(folder, stage, 5, Buffer.concat([intake.bytes, witness.bytes]));
}

async function exercise(folder: string) {
  const election = await scheduledElection();
  for (const point of boundaries) await checkProvisioning(folder + "-" + point, election, point);
  const close = await crash(folder, election, "close-witness", 3);
  assert(close.intake);
  await checkInterrupted(folder, election, "close-witness", close.intake);
  const count = await crash(folder, election, "count-witness", 3);
  assert(count.intake && count.witness);
  checkComplete(folder, election, "close-witness", close.intake, count.witness);
  await checkInterrupted(folder, election, "count-witness", count.intake);
  const keys = election.checkpointKeys;
  const replies: Signature[] = [];
  const resumed = await open(folder, election, {
    ...silent(keys),
    witness: {
      publicKey: keys.witness.publicKey,
      async sign(message) {
        assert.equal(replies.length, 0);
        const bytes = Buffer.from(await keys.witness.sign(message));
        replies.push({ message: Buffer.from(message), bytes });
        return bytes;
      },
    },
  });
  const head = await resumed.store.head();
  let outcome;
  try {
    outcome = await resumed.finish(head, blocked);
    assert(outcome.closed.length && outcome.tally.length);
  } finally {
    resumed.close();
  }
  assert(replies[0]);
  checkComplete(folder, election, "count-witness", count.intake, replies[0]);
  const replay = await open(folder, election, silent(keys));
  try {
    assert.deepEqual(await replay.finish(head, blocked), outcome);
  } finally {
    replay.close();
  }
}

const [, , folder, stage, revision] = process.argv;
if (
  folder &&
  revision &&
  (stage === "voting" || stage === "close-witness" || stage === "count-witness")
) {
  await interrupt(folder, stage, revision);
} else {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "sv-poll-witness-")));
  try {
    const original = join(dir, "poll");
    mkdirSync(original);
    await exercise(original);
    console.log(
      "Supervised restart required an intact signer pair and active writer. Both checkpoints reused the timed intake signature and refused unresolved grants.",
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
