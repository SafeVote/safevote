// One witness key has one first-to-last history, shared by the live and terminal signing paths.
import { createHash, randomBytes } from "node:crypto";
import { createReadStream } from "node:fs";
import { copyFile, link, mkdtemp, open, readFile, rename, rm, unlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { B, W, publicKey, read } from "./shared.ts";

export type LiveRequest = [
  format: "sv-live-1",
  pin: string,
  generation: string,
  phase: "live" | "handoff",
  retained: string,
  head: string,
  nonce: string,
  successor: string,
];
export type Statement = [request: LiveRequest, close: string, boardHash: string, turnout: string];
export type WitnessVote = [index: string, signature: string];
export type Attestation = [Statement, WitnessVote];
type Witness = { pin: string; i: number; key: string };
type SigningState = {
  witness: Witness;
  prior: Statement | null;
  closed: boolean;
  checkpoint: (value: Attestation) => Promise<void>;
  close: (digest: string) => Promise<void>;
};
const { need } = B;
const format = "sv-witness-cursor-1";
export const checkpointMessage = (payload: Statement) =>
  createHash("sha256").update("SafeVote/live-1\0").update(JSON.stringify(payload)).digest();

export function checkRequest(pin: string, request: unknown): asserts request is LiveRequest {
  const [tag, election, generation, phase, retained, head, challenge, successor] = W.arr(
    request,
    8,
  );
  need(
    tag === "sv-live-1" &&
      election === pin &&
      B.number(generation) > 0 &&
      (phase === "live" || phase === "handoff"),
    "invalid-challenge",
  );
  B.number(retained);
  W.raw(head, 32);
  W.raw(challenge, 32);
  if (phase === "handoff") W.raw(successor, 32);
  else need(successor === "", "invalid-challenge");
}

async function optionalFile(path: string) {
  try {
    return JSON.parse(await readFile(path, "utf8"));
  } catch (err) {
    if (err.code !== "ENOENT") throw err;
  }
}

async function priorStatement(file: string, witness: Witness): Promise<Statement | null> {
  const saved = await optionalFile(file);
  if (saved === undefined) return null;
  // A legacy bare request knows the archival chain head, but lacks the signed board byte digest.
  need(
    Array.isArray(saved) && saved.length === 2 && saved[0] === format,
    "unsupported-witness-cursor",
  );
  const [statement, vote] = W.arr(saved[1], 2);
  const [request, close, boardHash, turnout] = W.arr(statement, 4);
  const [index, signature] = W.arr(vote, 2);
  checkRequest(witness.pin, request);
  W.raw(close, 32);
  W.raw(boardHash, 32);
  need(
    B.number(turnout) <= B.number(request[4]) &&
      index === String(witness.i) &&
      (await W.signed(publicKey(witness.key), checkpointMessage(statement), signature)),
    "invalid-witness-cursor",
  );
  return statement;
}

async function persist(file: string, value: unknown, replace: boolean) {
  const tmp = file + "." + randomBytes(24).toString("hex");
  const out = await open(tmp, "wx", 0o600);
  try {
    await out.writeFile(JSON.stringify(value) + "\n");
    await out.sync();
  } finally {
    await out.close();
  }
  if (replace) await rename(tmp, file);
  else {
    // Terminal decisions are immutable, even if an older tool doesn't take the shared lock.
    await link(tmp, file);
    await unlink(tmp);
  }
  const folder = await open(dirname(file), "r");
  try {
    await folder.sync();
  } finally {
    await folder.close();
  }
}

// The lock spans the prior state read, evidence verification and synchronized state update.
// An abandoned lock requires operator review. Never guess its owner is dead based on its age.
export async function withWitness<T>(keyFile: string, action: (state: SigningState) => Promise<T>) {
  const cursor = keyFile + ".prefix",
    terminal = keyFile + ".close",
    lockPath = cursor + ".lock";
  const lock = await open(lockPath, "wx", 0o600).catch((err) => {
    if (err.code === "EEXIST") throw Error("witness-busy");
    throw err;
  });
  try {
    const witness: Witness = read(keyFile);
    const prior = await priorStatement(cursor, witness);
    const closed = await optionalFile(terminal);
    if (closed !== undefined) W.raw(closed, 32);
    return await action({
      witness,
      prior,
      closed: closed !== undefined,
      async checkpoint(value) {
        need(closed === undefined, "witness-closed");
        await persist(cursor, [format, value], true);
      },
      async close(digest) {
        if (closed === undefined) await persist(terminal, digest, false);
        else need(closed === digest, "conflicting-close");
      },
    });
  } finally {
    await lock.close();
    await unlink(lockPath);
  }
}

// An operator-supplied path can change during verification. Check both the Lean result and
// the exact prefix against the same private snapshot, with bounded memory for large boards.
export async function withTerminalBoard<T>(
  board: string,
  prior: Statement | null,
  inspect: (file: string) => Promise<T>,
) {
  if (!prior) return inspect(board);
  const directory = await mkdtemp(join(tmpdir(), "safevote-witness-"));
  try {
    const snapshot = join(directory, "board.ndjson");
    await copyFile(board, snapshot);
    return await inspect(snapshot);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

export async function requirePrefix(
  board: string,
  eligible: number,
  admissions: number,
  prior: Statement,
) {
  const count = B.number(prior[0][4]);
  need(admissions >= count, "checkpoint-rollback");
  let lines = 1 + eligible + count;
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(board)) {
    for (let i = chunk.indexOf(10); i >= 0; i = chunk.indexOf(10, i + 1)) {
      if (--lines === 0) {
        hash.update(chunk.subarray(0, i + 1));
        need(hash.digest("hex") === prior[2], "checkpoint-fork");
        return;
      }
    }
    hash.update(chunk);
  }
  throw Error("checkpoint-rollback");
}
