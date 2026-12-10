// Host framing for synthetic elections. Lean constructs the signing input,
// authenticates both histories and returns the exact next SVA1 bytes.
import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";
import { isFields, type Fields } from "../results.ts";

export interface Pins {
  definition: string;
  election: string;
}
export interface Head {
  size: number;
  root: string;
}
interface Slot {
  position: number;
  revision: number;
  tracker: string;
  root: string;
}
export interface Proposal extends Slot {
  checkpoint: Buffer;
}
export interface Recording extends Slot {
  history: Buffer;
}

const exe = fileURLToPath(new URL("../../.lake/build/bin/safevote", import.meta.url));
const limit = 16 * 1024 * 1024;
const digest = (x: unknown): x is string => typeof x === "string" && /^[a-f0-9]{64}$/.test(x);
const count = (x: unknown): x is number =>
  typeof x === "number" && Number.isSafeInteger(x) && x >= 0;
function bytes(value: unknown, max: number): Buffer {
  if (typeof value !== "string" || !value.length) throw Error("verifier-failure");
  const data = Buffer.from(value, "base64");
  if (data.length > max || data.toString("base64") !== value) throw Error("verifier-failure");
  return data;
}
export function frame(data: Uint8Array, maximum: number = limit): Buffer {
  if (!(data instanceof Uint8Array) || !data.length || data.length > maximum || data.length > limit)
    throw Error("limits.exceeded");
  const n = Buffer.alloc(4);
  n.writeUInt32BE(data.length);
  return Buffer.concat([n, data]);
}
async function run(pins: Pins, operation: string, input: Buffer): Promise<Fields> {
  if (!digest(pins.definition) || !digest(pins.election)) throw Error("invalid-pin");
  return new Promise((resolve, reject) => {
    const failed = () => reject(Error("verifier-failure"));
    const proc = execFile(
      exe,
      [operation, "test", pins.definition, pins.election],
      { encoding: "utf8", timeout: 120000, maxBuffer: 24 * 1024 * 1024 },
      (error, stdout) => {
        if (error) {
          const code = /^refuse ([a-zA-Z0-9.-]{1,80})\n$/.exec(stdout)?.[1];
          if (error.code === 1 && code) reject(Error(code));
          else failed();
          return;
        }
        try {
          const result: unknown = JSON.parse(stdout);
          if (isFields(result)) resolve(result);
          else failed();
        } catch {
          failed();
        }
      },
    );
    if (!proc.stdin) return failed();
    proc.stdin.on("error", failed);
    proc.stdin.end(input);
  });
}
/** Private to the test-mode operator adapters. Keep this command set closed:
 * none of the routes accepts a mode or executable from a caller. */
export async function operatorField(
  pins: Pins,
  operation:
    | "prepare-voting-close"
    | "prepare-canvass-close"
    | "propose-close"
    | "check-close"
    | "propose-count"
    | "check-count",
  input: Buffer,
  field: "statement" | "checkpoint" | "closed" | "tally",
  maximum: number,
): Promise<Buffer> {
  const result = await run(pins, operation, input);
  if (Object.keys(result).length !== 1) throw Error("verifier-failure");
  return bytes(result[field], maximum);
}
function slot(r: Fields, check: string): Slot {
  const { position, revision, tracker, root } = r;
  if (
    r["check"] !== check ||
    !count(position) ||
    !count(revision) ||
    !digest(tracker) ||
    !digest(root)
  )
    throw Error("verifier-failure");
  return { position, revision, tracker, root };
}
export async function verifyHead(pins: Pins, history: Buffer): Promise<Head> {
  if (history.length > limit) throw Error("limits.exceeded");
  const { size, root } = await run(pins, "verify-admissions", history);
  if (!count(size) || !digest(root)) throw Error("verifier-failure");
  return { size, root };
}
export async function propose(pins: Pins, history: Buffer, ballot: Buffer): Promise<Proposal> {
  if (ballot.length > limit) throw Error("limits.exceeded");
  const r = await run(pins, "propose-recording", Buffer.concat([frame(history), ballot]));
  return { ...slot(r, "candidate"), checkpoint: bytes(r["checkpoint"], 1024 * 1024) };
}
export async function checkRecording(
  pins: Pins,
  history: Buffer,
  ballot: Buffer,
  note: Buffer,
): Promise<Recording> {
  if (note.length > 1024 * 1024) throw Error("limits.exceeded");
  const r = await run(
    pins,
    "check-recording",
    Buffer.concat([frame(history), frame(ballot), note]),
  );
  return { ...slot(r, "recorded"), history: bytes(r["history"], limit) };
}

interface Change {
  position: number;
  root: string;
  handle: string;
  oldCredential: string;
  newCredential: string;
  effect: "void-earlier" | "keep-earlier";
}
export interface Reissued extends Change {
  history: Buffer;
}
export interface ReissueProposal extends Change {
  checkpoint: Buffer;
}
function change(r: Fields, check: string): Change {
  const { position, root, handle, oldCredential, newCredential, effect } = r;
  if (
    r["check"] !== check ||
    !count(position) ||
    position >= 256 ||
    !digest(root) ||
    !digest(handle) ||
    !digest(oldCredential) ||
    !digest(newCredential) ||
    (effect !== "void-earlier" && effect !== "keep-earlier")
  )
    throw Error("verifier-failure");
  return { position, root, handle, oldCredential, newCredential, effect };
}
function reissueInput(history: Buffer, body: Buffer, credential: Buffer) {
  if (body.length > 1048576 || credential.length > 1048576) throw Error("limits.exceeded");
  return Buffer.concat([frame(history), frame(body), frame(credential)]);
}
export async function proposeReissue(
  pins: Pins,
  history: Buffer,
  body: Buffer,
  credential: Buffer,
): Promise<ReissueProposal> {
  const r = await run(pins, "propose-reissue", reissueInput(history, body, credential));
  return { ...change(r, "reissue-candidate"), checkpoint: bytes(r["checkpoint"], 305) };
}
export async function checkReissue(
  pins: Pins,
  history: Buffer,
  body: Buffer,
  credential: Buffer,
  note: Buffer,
): Promise<Reissued> {
  if (!note.length || note.length > 1048576) throw Error("limits.exceeded");
  const r = await run(
    pins,
    "check-reissue",
    Buffer.concat([reissueInput(history, body, credential), note]),
  );
  return { ...change(r, "reissued"), history: bytes(r["history"], limit) };
}
