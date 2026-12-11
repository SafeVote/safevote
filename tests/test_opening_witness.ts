// The parent holds all four synthetic keys. The first two available witnesses
// are fixed before the first grant. Lean alone decides whether a note suffices
// for the signed definition's two-of-three policy.
import assert from "node:assert/strict";
import { execFileSync, fork } from "node:child_process";
import { hash } from "node:crypto";
import { cpSync, mkdirSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createCheckpointSigner, type CheckpointSigner } from "../remote/format2/checkpoint.ts";
import { prepareCheckpointPorts } from "../remote/format2/checkpoint-ports.ts";
import { openCountSignerCheckpoint } from "../remote/format2/count-signer-checkpoint.ts";
import { verifyHead } from "../remote/format2/recording.ts";
import { signWitnessRound } from "../remote/format2/witness-signer.ts";
import { openWitnessStore } from "../remote/format2/witness-store.ts";
import { frameAdmissions } from "./amended-fixture.ts";
import { parseDefinitionLines } from "./definition-fixture.ts";
import { item } from "./helpers.ts";
import { killAtCommit, unexpected } from "./recorder-crash.ts";
import { printNote, readNote, signedMessage, treeHash } from "./reference/log.ts";

const names = [
  "log.example/lock",
  "witness.example/review",
  "witness.example/south",
  "witness.example/west",
];
const start = 1800000007;
interface Round {
  text: Buffer;
  scope: string;
  publicKeys: Uint8Array[];
  selected: number[];
}
type Sign = (index: number, message: Uint8Array) => Promise<Uint8Array>;

async function run(path: string, round: Round, sign: Sign, create = false, shift = 0) {
  const checkpoint = openCountSignerCheckpoint(path + ".checkpoint", create);
  try {
    const store = openWitnessStore(
      path,
      checkpoint,
      round.scope,
      create,
      1 + round.selected.length,
    );
    try {
      const time = store.snapshot()?.signedAt ?? (create ? start : unexpected());
      const member = (i: number) => ({
        name: item(names, i),
        signedAt: time + i + shift,
        signer: {
          publicKey: item(round.publicKeys, i),
          sign: (message: Uint8Array) => sign(i, message),
        },
      });
      const plan = await prepareCheckpointPorts({
        mode: "test",
        origin: item(names, 0),
        text: round.text,
        intake: member(0),
        witnesses: round.selected.map(member),
      });
      return await signWitnessRound(store, plan, plan.digest, time, () => {});
    } finally {
      store.close();
    }
  } finally {
    checkpoint.close();
  }
}

function receive<T>(): Promise<T> {
  return new Promise((resolve) => process.once("message", resolve));
}

async function interrupt(path: string, revision: number) {
  const round = await receive<Round>();
  killAtCommit(String(revision), (db) =>
    db.location() === path && db.prepare("SELECT 1 FROM witness WHERE revision=?").get(revision)
      ? "after"
      : undefined,
  );
  await run(
    path,
    round,
    async (i, message) => {
      const reply = receive<Uint8Array>();
      assert(typeof process.send === "function");
      process.send([i, Buffer.from(message)]);
      return reply;
    },
    revision === 5,
  );
  assert.fail("missed signer commit");
}

async function crash(path: string, round: Round, revision: number, sign: Sign) {
  const child = fork(new URL(import.meta.url), [path, String(revision)], {
    serialization: "advanced",
    stdio: ["ignore", "pipe", "inherit", "ipc"],
    execArgv: [],
    env: {},
    timeout: 30000,
  });
  let marker = "";
  child.stdout?.on("data", (data: Buffer) => {
    marker += data.toString();
  });
  async function dispatch(value: unknown) {
    assert(Array.isArray(value) && value.length === 2);
    const fields: readonly unknown[] = value;
    const [index, message] = fields;
    assert(typeof index === "number" && Buffer.isBuffer(message));
    child.send(await sign(index, message));
  }
  try {
    const done = new Promise<NodeJS.Signals | null>((resolve, reject) => {
      child.once("error", reject);
      child.once("close", (_, signal) => resolve(signal));
      child.on("message", (request) => void dispatch(request).catch(reject));
    });
    child.send(round);
    assert.equal(await done, "SIGKILL");
    assert.equal(marker, String(revision));
  } finally {
    if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
  }
}

async function exercise(dir: string) {
  const keys = names.map(() => createCheckpointSigner());
  const publicKeys = keys.map((k) => k.publicKey);
  const fields = parseDefinitionLines(
    execFileSync(process.execPath, ["tests/generate-views.ts", "--opening-quorum"], {
      input: Buffer.concat(publicKeys),
      encoding: "utf8",
    }),
  );
  assert.equal(fields.length, 21);
  const raw = (i: number) => item(fields, i);
  const pins = { definition: raw(0).toString("hex"), election: raw(1).toString("hex") };
  const entries = fields.slice(6, 13);
  const check = (note: Buffer) =>
    verifyHead(
      pins,
      frameAdmissions({
        rules: {
          locked: raw(2),
          head: raw(3),
          lock: raw(4),
          note,
          prior: [],
          entries,
          ceremony: fields.slice(13, 19),
          changes: [],
        },
        leaves: [[raw(19), raw(20)]],
        replacements: [],
        ballots: [],
      }),
    );
  const text = raw(5);
  const scope = hash("sha256", Buffer.concat([raw(0), raw(1), text]));
  // The middle witness is offline before the first grant.
  const round = { text, scope, publicKeys, selected: [1, 3] };
  const replies = new Map<number, Buffer>();
  const sign: Sign = async (i, message) => {
    assert(!replies.has(i));
    assert.deepEqual(
      Buffer.from(message),
      Buffer.from(signedMessage("subtree/v1", item(names, i), start + i, text)),
    );
    const key: CheckpointSigner = item(keys, i);
    const reply = Buffer.from(await key.sign(message));
    replies.set(i, reply);
    return reply;
  };
  const path = join(dir, "opening", "signer");
  mkdirSync(join(dir, "opening"));
  await crash(path, round, 5, sign);
  assert.deepEqual([...replies.keys()], [0, 1]);
  // Neither changing the selected subset nor resampling the time on
  // restart may turn a retained signature into a different round.
  await assert.rejects(
    run(path, { ...round, selected: [1, 2] }, unexpected),
    /witness-signer-mismatch/,
  );
  await assert.rejects(run(path, round, unexpected, false, 1), /witness-signer-mismatch/);
  // A pair-only reader must not treat the first two saved replies as complete.
  await assert.rejects(run(path, { ...round, selected: [1] }, unexpected), /invalid-count-signer/);
  cpSync(join(dir, "opening"), join(dir, "pending"), { recursive: true });
  const pending = join(dir, "pending", "signer");
  await crash(pending, round, 6, unexpected);
  await assert.rejects(run(pending, round, unexpected), /witness-signer-unresolved/);
  await assert.rejects(
    run(pending, { ...round, selected: [1, 2] }, unexpected),
    /witness-signer-mismatch/,
  );
  // A lost final reply needs no new key calls. Reassemble the exact note.
  await crash(path, round, 7, sign);
  assert.deepEqual([...replies.keys()], [0, 1, 3]);
  const saved = await run(path, round, unexpected);
  assert.deepEqual(await run(path, round, unexpected), saved);
  const expected = { size: entries.length, root: Buffer.from(treeHash(entries)).toString("hex") };
  assert.deepEqual(await check(saved), expected);
  const note = readNote(saved);
  assert.deepEqual(Buffer.from(note.text), text);
  assert.equal(note.lines.length, 3);
  for (const [position, i] of [0, 1, 3].entries()) {
    const line = item(note.lines, position);
    assert.equal(line.name, item(names, i));
    const bytes = Buffer.from(line.signature);
    assert.equal(bytes.readBigUInt64BE(), BigInt(start + i));
    assert.deepEqual(bytes.subarray(8), replies.get(i));
  }

  // Independent availability controls over this same signed opening.
  // Ask Lean about every possible outage, including loss of intake.
  const alternate = await run(
    join(dir, "alternate"),
    { ...round, selected: [2] },
    async (i, msg) => replies.get(i) ?? sign(i, msg),
    true,
  );
  const a = item(note.lines, 1),
    b = item(readNote(alternate).lines, 1),
    c = item(note.lines, 2);
  const intake = item(note.lines, 0);
  const verify = (lines: typeof note.lines) =>
    check(Buffer.from(printNote({ text: note.text, lines })));
  for (const pair of [
    [a, b],
    [a, c],
    [b, c],
  ])
    assert.deepEqual(await verify([intake, ...pair]), expected);
  assert.deepEqual(await verify([intake, a, b, c]), expected);
  await assert.rejects(verify([intake]), /log.cosignature/);
  for (const only of [a, b, c]) await assert.rejects(verify([intake, only]), /log.cosignature/);
  await assert.rejects(verify([a, b, c]), /log.signature/);
}

const [, , path, revision] = process.argv;
if (path && revision) await interrupt(path, Number(revision));
else {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "sv-opening-witness-")));
  try {
    await exercise(dir);
    console.log(
      "Opening quorum recovered exact signatures and times. An unresolved required grant stayed paused.",
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
