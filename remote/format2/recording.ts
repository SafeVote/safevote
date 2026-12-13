// Host framing for synthetic elections. Lean constructs the signing input,
// authenticates both histories and returns the exact next SVA1 bytes.
import { execFile } from "node:child_process";
import { hash } from "node:crypto";
import { fileURLToPath } from "node:url";
import { recordingPipe } from "./recording-attempt.ts";
import { isFields, type Fields } from "../fields.ts";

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
export function operatorBytes(value: unknown, max: number): Buffer {
  if (typeof value !== "string" || !value.length) throw Error("verifier-failure");
  const data = Buffer.from(value, "base64");
  if (data.length > max || data.toString("base64") !== value) throw Error("verifier-failure");
  return data;
}
// Keep the header separate until the final synchronous concat. Each request
// takes one snapshot of every field before handing it to the asynchronous CLI.
function framed(data: Uint8Array, maximum: number = limit): [Buffer, Uint8Array] {
  if (!(data instanceof Uint8Array) || !data.length || data.length > maximum || data.length > limit)
    throw Error("limits.exceeded");
  const n = Buffer.alloc(4);
  n.writeUInt32BE(data.length);
  return [n, data];
}
export function frame(data: Uint8Array, maximum: number = limit): Buffer {
  return Buffer.concat(framed(data, maximum));
}
async function runLine(pins: Pins | undefined, operation: string, input: Buffer): Promise<string> {
  if (
    ![
      "clock-decision",
      "prepare-roster-approval",
      "verify-roster-approval",
      "review-test",
      "prepare-test",
      "review-open-test",
      "prepare-open-test",
      "prepare-checkpoint",
      "verify-checkpoint-part",
      "finish-checkpoint",
      "prepare-enrollment",
      "verify-enrollment",
      "check-enrollment",
      "verify-enrollment-part",
    ].includes(operation) &&
    (!pins || !digest(pins.definition) || !digest(pins.election))
  )
    throw Error("invalid-pin");
  const args = pins ? [operation, "test", pins.definition, pins.election] : [operation, "test"];
  return new Promise((resolve, reject) => {
    const failed = () => reject(Error("verifier-failure"));
    const proc = execFile(
      exe,
      args,
      // The verifier needs only the request bytes and its public arguments.
      { env: {}, encoding: "utf8", timeout: 120000, maxBuffer: 24 * 1024 * 1024 },
      (error, stdout) => {
        if (error) {
          const code = /^refuse ([a-zA-Z0-9.-]{1,80})\n$/.exec(stdout)?.[1];
          if (error.code === 1 && code) reject(Error(code));
          else failed();
          return;
        }
        resolve(stdout);
      },
    );
    if (!proc.stdin) return failed();
    proc.stdin.on("error", failed);
    proc.stdin.end(input);
  });
}
async function run(pins: Pins | undefined, operation: string, input: Buffer): Promise<Fields> {
  return fields(await runLine(pins, operation, input));
}
function fields(line: string): Fields {
  let result: unknown;
  try {
    result = JSON.parse(line);
  } catch {
    throw Error("verifier-failure");
  }
  if (!isFields(result)) throw Error("verifier-failure");
  return result;
}

/** The private enrollment proof stays on stdin. Only election pins go on argv. */
export function preparePlatformReplacement(pins: Pins, input: Buffer): Promise<Fields> {
  return run(pins, "prepare-platform-replacement", input);
}

export interface PlatformChallenge {
  readonly handle: string;
  readonly oldId: string;
  readonly newId: string;
  readonly nonce: string;
  readonly root: string;
  readonly size: number;
  readonly statement: Buffer;
  readonly challenge: Buffer;
  readonly credential: Buffer;
  readonly approved: string;
  readonly policy: Buffer;
}

function exactFrame(value: Uint8Array, size: number): [Buffer, Uint8Array] {
  if (!(value instanceof Uint8Array) || value.length !== size) throw Error("invalid-wire");
  return framed(value, size);
}

function hexReply(value: unknown, max: number): Buffer {
  if (typeof value !== "string" || value.length > max * 2 || !/^(?:[0-9a-f]{2})+$/.test(value))
    throw Error("verifier-failure");
  return Buffer.from(value, "hex");
}

/** Lean derives the proposed credential and possession challenge from the
 * supplied point, pinned policy and current witnessed account. */
export async function challengePlatformReplacement(
  pins: Pins,
  history: Uint8Array,
  handle: Uint8Array,
  nonce: Uint8Array,
  point: Uint8Array,
): Promise<PlatformChallenge> {
  const input = Buffer.concat([
    ...framed(history),
    ...exactFrame(handle, 32),
    ...exactFrame(nonce, 32),
    ...exactFrame(point, 65),
  ]);
  const expectedHandle = Buffer.from(handle).toString("hex");
  const expectedNonce = Buffer.from(nonce).toString("hex");
  const result = await run(pins, "challenge-platform-replacement", input);
  const { oldId, newId, root, size, approved } = result;
  if (
    Object.keys(result).length !== 11 ||
    result["handle"] !== expectedHandle ||
    result["nonce"] !== expectedNonce ||
    !digest(oldId) ||
    !digest(newId) ||
    oldId === newId ||
    !digest(root) ||
    !count(size) ||
    !digest(approved) ||
    !digest(result["challenge"])
  )
    throw Error("verifier-failure");
  const credential = hexReply(result["credential"], 256);
  const policy = hexReply(result["policy"], 1024);
  if (hash("sha256", credential) !== newId || hash("sha256", policy) !== approved)
    throw Error("verifier-failure");
  return {
    handle: expectedHandle,
    oldId,
    newId,
    nonce: expectedNonce,
    root,
    size,
    statement: hexReply(result["statement"], 1024),
    challenge: Buffer.from(result["challenge"], "hex"),
    credential,
    approved,
    policy,
  };
}

/** Ask Lean to attach the two authority signatures to the exact reservation. */
export async function attachPlatformReplacement(
  pins: Pins,
  history: Uint8Array,
  handle: Uint8Array,
  credential: Uint8Array,
  reserved: Uint8Array,
  issuer: Uint8Array,
  reviewer: Uint8Array,
): Promise<Buffer> {
  const input = Buffer.concat([
    ...framed(history),
    ...exactFrame(handle, 32),
    ...framed(credential, 256),
    ...framed(reserved, 1024),
    ...exactFrame(issuer, 3405),
    ...exactFrame(reviewer, 3405),
  ]);
  const result = await run(pins, "attach-platform-replacement", input);
  if (Object.keys(result).length !== 1) throw Error("verifier-failure");
  return operatorBytes(result["body"], 1048576);
}

/** Lean checks the private assignment against the witnessed history and this device's key. */
export async function checkDeviceAssignment(
  pins: Pins,
  evidence: Uint8Array,
  handle: Uint8Array,
  credential: Uint8Array,
  publicKey: Uint8Array,
): Promise<void> {
  if (
    !(handle instanceof Uint8Array) ||
    handle.length !== 32 ||
    !(publicKey instanceof Uint8Array) ||
    publicKey.length !== 2049
  )
    throw Error("invalid-wire");
  const input = Buffer.concat([
    ...framed(evidence),
    ...framed(handle),
    ...framed(credential, 1048576),
    ...framed(publicKey),
  ]);
  const line = await runLine(pins, "check-device-assignment", input);
  if (line !== '{"check":"assigned"}\n') throw Error("verifier-failure");
}

/** Only public test-election evidence enters these operator commands. */
export function sumReport(
  pins: Pins,
  operation:
    | "prepare-sum"
    | "finish-sum"
    | "rehearse-sum"
    | "prepare-open-sum"
    | "finish-open-sum"
    | "rehearse-open-sum",
  input: Buffer,
): Promise<Fields> {
  return run(pins, operation, input);
}

/** Check the key that can fill signature slot zero in a test count row. */
export async function checkCountKey(pins: Pins, keyDigest: string, closed: Buffer): Promise<void> {
  if (!digest(keyDigest)) throw Error("invalid-pin");
  if (!Buffer.isBuffer(closed) || !closed.length || closed.length > limit)
    throw Error("limits.exceeded");
  const input = Buffer.concat([Buffer.from(keyDigest, "hex"), closed]);
  const result = await run(pins, "check-count-key", input);
  if (Object.keys(result).length !== 1 || result["check"] !== "enrolled")
    throw Error("verifier-failure");
}

type Located = { position: number; tracker: string };

/** Find a potential retry in an authenticated prefix. Before returning a
 * receipt, verify the supplied submission at the located predecessor. */

export function locateRecording(
  pins: Pins,
  history: Buffer,
  ballot: Buffer,
): Promise<Located | undefined> {
  return locate("locate-recording", pins, history, ballot);
}

export function locateOpenRecording(
  pins: Pins,
  history: Buffer,
  ballot: Buffer,
): Promise<Located | undefined> {
  return locate("locate-open-recording", pins, history, ballot);
}

async function locate(
  operation: "locate-recording" | "locate-open-recording",
  pins: Pins,
  history: Buffer,
  ballot: Buffer,
): Promise<Located | undefined> {
  if (!ballot.length || ballot.length > limit) return undefined;
  const result = await run(pins, operation, Buffer.concat([...framed(history), ballot]));
  const { check, position, tracker } = result;
  const keys = Object.keys(result).length;
  if (check === "missing" && keys === 1) return undefined;
  if (check !== "located" || keys !== 3 || !count(position) || !digest(tracker))
    throw Error("verifier-failure");
  return { position, tracker };
}

export async function matchSignedRow(
  pins: Pins,
  statement: Buffer,
  entry: Buffer,
  body: Buffer,
): Promise<void> {
  const input = Buffer.concat([...framed(statement), ...framed(entry, 65535), ...framed(body)]);
  const result = await run(pins, "check-signed-row", input);
  if (Object.keys(result).length !== 1 || result["check"] !== "matched")
    throw Error("verifier-failure");
}

/** Lean authenticates the submitted SVU1 prefix before emitting the next
 * signer's statement or the complete log's checkpoint text. */
export async function prepareOpenCountStep(
  pins: Pins,
  packet: Buffer,
): Promise<{ statement: Buffer } | { checkpoint: Buffer }> {
  const reply = await run(pins, "prepare-open-count", packet);
  if (Object.keys(reply).length !== 1) throw Error("verifier-failure");
  if ("statement" in reply) return { statement: operatorBytes(reply["statement"], limit) };
  return { checkpoint: operatorBytes(reply["checkpoint"], 318) };
}

type OpenUnitStep =
  | { role: "mix-row" | "open-row" | "ballots-row"; signer: 0 | 1 | 2; statement: Buffer }
  | { unit: Buffer };

/** The test unit producer returns one scoped signature request or a complete SVU1 unit. */
export async function prepareOpenUnitStep(pins: Pins, input: Buffer): Promise<OpenUnitStep> {
  const reply = await run(pins, "rehearse-open-unit", input);
  const keys = Object.keys(reply).length;
  if (keys === 1 && "unit" in reply) return { unit: operatorBytes(reply["unit"], limit) };
  const { role, signer } = reply;
  if (
    keys !== 3 ||
    (role !== "mix-row" && role !== "open-row" && role !== "ballots-row") ||
    (signer !== 0 && signer !== 1 && signer !== 2)
  )
    throw Error("verifier-failure");
  return { role, signer, statement: operatorBytes(reply["statement"], limit) };
}

/** Private to the test-mode operator adapters. Keep this command set closed:
 * none of the routes accepts a mode or executable from a caller. */
export async function operatorField(
  pins: Pins,
  operation:
    | "checkpoint-roster"
    | "prepare-voting-close"
    | "prepare-enrolled-voting-close"
    | "prepare-enrolled-canvass-close"
    | "prepare-canvass-close"
    | "propose-close"
    | "check-close"
    | "prepare-open-voting-close"
    | "prepare-open-canvass-close"
    | "propose-open-close"
    | "check-open-close"
    | "check-count-prefix"
    | "check-open-sum-prefix"
    | "propose-count"
    | "check-count",
  input: Buffer,
  field: "roster" | "statement" | "statements" | "checkpoint" | "closed" | "tally",
  maximum: number,
): Promise<Buffer> {
  const result = await run(pins, operation, input);
  if (Object.keys(result).length !== 1) throw Error("verifier-failure");
  return operatorBytes(result[field], maximum);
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
/** Authenticate the exact checkpoint and its clock policy in one replay. */
export async function verifiedWindowHead(
  pins: Pins,
  history: Buffer,
): Promise<Head & { window: { opens: number; closes: number } | null }> {
  if (history.length > limit) throw Error("limits.exceeded");
  return readWindowHead(await run(pins, "verify-window", Buffer.from(history)));
}

function readWindowHead(result: unknown) {
  if (!isFields(result)) throw Error("verifier-failure");
  const { size, root } = result;
  if (Object.keys(result).length !== 3 || !count(size) || !digest(root))
    throw Error("verifier-failure");
  const w = result["window"];
  if (w === null) return { size, root, window: null };
  if (
    !isFields(w) ||
    Object.keys(w).length !== 2 ||
    !count(w["opens"]) ||
    !count(w["closes"]) ||
    w["opens"] >= w["closes"]
  )
    throw Error("verifier-failure");
  return { size, root, window: { opens: w["opens"], closes: w["closes"] } };
}

// Both confirmation commands include the same report verify-window would
// produce for the returned bytes. A null report is an unsupported schedule.
// A manual election has a complete report with a null window inside it.
function confirmedHead(report: Fields, candidate: { position: number; root: string }) {
  if (report["windowHead"] === null) throw Error("class.unsupported");
  const head = readWindowHead(report["windowHead"]);
  if (head.size !== candidate.position + 1 || head.root !== candidate.root)
    throw Error("verifier-failure");
}

/** A null result identifies the authenticated manual rehearsal profile. */
export async function verifiedWindow(
  pins: Pins,
  history: Buffer,
): Promise<{ opens: number; closes: number } | null> {
  return (await verifiedWindowHead(pins, history)).window;
}

/** Only freeze inspects pending. Reservation checks head and vacancy under the store lock. */
export async function clockDecision(
  window: { opens: number; closes: number },
  high: number,
  now: number,
  action: "reserve" | "freeze",
  pending: boolean,
): Promise<{ high: number; allowed: boolean }> {
  const seconds = [window.opens, window.closes, high, now];
  if (
    !seconds.every(count) ||
    (action !== "reserve" && action !== "freeze") ||
    typeof pending !== "boolean"
  )
    throw Error("invalid-arguments");
  const input = Buffer.alloc(33);
  input[0] = action === "reserve" ? 0 : pending ? 2 : 1;
  seconds.forEach((value, i) => input.writeBigUInt64BE(BigInt(value), 1 + i * 8));
  const result = await run(undefined, "clock-decision", input);
  const allowed = result["allowed"];
  if (Object.keys(result).length !== 2 || !count(result["high"]) || typeof allowed !== "boolean")
    throw Error("verifier-failure");
  return { high: result["high"], allowed };
}

async function admissionHead(
  pins: Pins,
  history: Buffer,
  operation: "verify-admissions" | "verify-open-admissions" | "verify-open-store-head",
): Promise<Head> {
  if (history.length > limit) throw Error("limits.exceeded");
  const { size, root } = await run(pins, operation, history);
  if (!count(size) || !digest(root)) throw Error("verifier-failure");
  return { size, root };
}

export function verifyHead(pins: Pins, history: Buffer): Promise<Head> {
  return admissionHead(pins, history, "verify-admissions");
}

/** Check the pinned, witnessed SVA1 under the opt-in open tally rules. */
export function verifyOpenHead(pins: Pins, history: Buffer): Promise<Head> {
  return admissionHead(pins, history, "verify-open-admissions");
}

/** Require automatic acceptance and manual closure in addition to the pinned open log. */
export function verifyOpenStoreHead(pins: Pins, history: Buffer): Promise<Head> {
  return admissionHead(pins, history, "verify-open-store-head");
}

type Prefix = Head & { prior: Head; replacements: number; priorReplacements: number };

/** Lean authenticates both SVA1 histories and checks the earlier log prefix. */
export function verifyAdmissionPrefix(pins: Pins, prior: Buffer, later: Buffer): Promise<Prefix> {
  return admissionPrefix("verify-admission-prefix", pins, prior, later);
}

export function verifyOpenAdmissionPrefix(
  pins: Pins,
  prior: Buffer,
  later: Buffer,
): Promise<Prefix> {
  return admissionPrefix("verify-open-admission-prefix", pins, prior, later);
}

async function admissionPrefix(
  operation: "verify-admission-prefix" | "verify-open-admission-prefix",
  pins: Pins,
  prior: Buffer,
  later: Buffer,
): Promise<Prefix> {
  if (!(later instanceof Uint8Array) || !later.length || later.length > limit)
    throw Error("limits.exceeded");
  const result = await run(pins, operation, Buffer.concat([...framed(prior), later]));
  const { size, root, priorSize, priorRoot, replacements, priorReplacements } = result;
  if (
    Object.keys(result).length !== 6 ||
    !count(size) ||
    size > 256 ||
    !digest(root) ||
    !count(priorSize) ||
    !priorSize ||
    priorSize > size ||
    !digest(priorRoot) ||
    (priorSize === size && priorRoot !== root) ||
    !count(replacements) ||
    !count(priorReplacements) ||
    priorReplacements > priorSize ||
    priorReplacements > replacements ||
    replacements - priorReplacements > size - priorSize
  )
    throw Error("verifier-failure");
  return {
    size,
    root,
    prior: { size: priorSize, root: priorRoot },
    replacements,
    priorReplacements,
  };
}

/** Lean checks the entire synthetic tally and projects the single city measure
 * in canonical yes/no order. Compare the signed voting boundary, before either
 * close, to the organizer's independently approved head. */
export async function operationReport(
  pins: Pins,
  expected: Head,
  tally: Uint8Array,
): Promise<{ counted: number; totals: number[] }> {
  const { size, root } = expected;
  if (!count(size) || !digest(root)) throw Error("stale-head");
  if (!(tally instanceof Uint8Array) || !tally.length || tally.length > limit)
    throw Error("limits.exceeded");
  const result = await run(pins, "verify-operation", Buffer.from(tally));
  const { counted, totals } = result;
  if (
    Object.keys(result).length !== 4 ||
    !count(result["size"]) ||
    !digest(result["root"]) ||
    !count(counted) ||
    !Array.isArray(totals) ||
    totals.length !== 2 ||
    !totals.every(count)
  )
    throw Error("verifier-failure");
  if (size !== result["size"] || root !== result["root"]) throw Error("stale-head");
  return { counted, totals };
}

/** Ask Lean to authenticate the entire tally and apply its signed dates.
 * Only the observation (UTC seconds) comes from the supervisor. */
export async function retentionReport(
  pins: Pins,
  expected: Head,
  tally: Buffer,
  now: number,
): Promise<{ phase: "public" | "archive" | "review"; publicUntil: number; archiveUntil: number }> {
  const { size, root } = expected;
  if (!count(now)) throw Error("invalid-arguments");
  if (!Buffer.isBuffer(tally) || !tally.length || tally.length > limit)
    throw Error("limits.exceeded");
  const clock = Buffer.alloc(8);
  clock.writeBigUInt64BE(BigInt(now));
  const result = await run(pins, "verify-retention", Buffer.concat([clock, tally]));
  const { phase, publicUntil, archiveUntil } = result;
  if (
    Object.keys(result).length !== 5 ||
    !count(result["size"]) ||
    !digest(result["root"]) ||
    !count(publicUntil) ||
    !count(archiveUntil) ||
    (phase !== "public" && phase !== "archive" && phase !== "review")
  )
    throw Error("verifier-failure");
  if (size !== result["size"] || root !== result["root"]) throw Error("stale-head");
  return { phase, publicUntil, archiveUntil };
}

async function proposeRecording(
  command: "propose-recording" | "propose-open-recording",
  pins: Pins,
  history: Buffer,
  ballot: Buffer,
): Promise<Proposal> {
  if (ballot.length > limit) throw Error("limits.exceeded");
  const r = await run(pins, command, Buffer.concat([...framed(history), ballot]));
  return readProposal(r);
}
export function propose(pins: Pins, history: Buffer, ballot: Buffer): Promise<Proposal> {
  return proposeRecording("propose-recording", pins, history, ballot);
}
export function proposeOpenRecording(
  pins: Pins,
  history: Buffer,
  ballot: Buffer,
): Promise<Proposal> {
  return proposeRecording("propose-open-recording", pins, history, ballot);
}
function readProposal(r: Fields): Proposal {
  return { ...slot(r, "candidate"), checkpoint: operatorBytes(r["checkpoint"], 1024 * 1024) };
}

export interface PreparedProposal {
  /** Transport readiness only. Lean can still refuse the prior history. */
  readonly ready: Promise<void>;
  readonly active: () => void;
  propose(
    pins: Pins,
    history: Buffer,
    ballot: Buffer,
    authorize?: () => undefined,
  ): Promise<Proposal>;
  close(): Promise<void>;
}

/** Prepare one independent ballot proposal. The caller must supply the exact
 * current retained bytes again and still compare the returned position, root
 * and checkpoint with the live reservation. Never reuse a prepared child. */
export function prepareProposal(pins: Pins, history: Buffer): PreparedProposal {
  const definition = pins?.definition;
  const election = pins?.election;
  if (!digest(definition) || !digest(election)) throw Error("invalid-pin");
  if (!Buffer.isBuffer(history) || !history.length) throw Error("invalid-wire");
  const initial = frame(history);
  let prior: Buffer | undefined = initial.subarray(4);
  const pipe = recordingPipe(exe, definition, election, "proposal-stream");
  let idle: NodeJS.Timeout | undefined;
  let closed: Promise<void> | undefined;
  function close() {
    clearTimeout(idle);
    prior = undefined;
    return (closed ??= pipe.close());
  }
  async function start(packet: Buffer) {
    try {
      if ((await pipe.exchange(packet)) !== "ready\n" || closed) throw Error("verifier-failure");
      pipe.active();
      if (prior) idle = setTimeout(() => void close(), 120000).unref();
    } catch {
      await close();
      throw Error("verifier-failure");
    }
  }
  const ready = start(initial);
  // A lost race can dispose of the child without ever awaiting readiness.
  void ready.catch(() => {});
  return {
    ready,
    active: pipe.active,
    close,
    async propose(current, saved, ballot, authorize) {
      const expected = prior;
      if (!expected) throw Error("verifier-failure");
      prior = undefined;
      clearTimeout(idle);
      try {
        if (
          current?.definition !== definition ||
          current?.election !== election ||
          !Buffer.isBuffer(saved) ||
          !expected.equals(saved)
        )
          throw Error("stale-prefix");
        if (!Buffer.isBuffer(ballot) || !ballot.length) throw Error("invalid-wire");
        const input = frame(ballot);
        await ready;
        // Custody can change while Lean verifies the retained history.
        // Recheck it synchronously at the point of dispatch.
        pipe.active();
        if (authorize?.() !== undefined) throw Error("verifier-failure");
        const line = await pipe.exchange(input);
        const report = fields(line);
        if (closed || Object.keys(report).length !== 6 || JSON.stringify(report) + "\n" !== line)
          throw Error("verifier-failure");
        const result = readProposal(report);
        if (
          result.checkpoint.length > 318 ||
          !result.position ||
          result.position >= 256 ||
          !result.revision ||
          result.revision > 256
        )
          throw Error("verifier-failure");
        return result;
      } finally {
        await close();
      }
    },
  };
}

// Recording.confirm verifies the old history and the exact one-entry
// extension. Keep this proof local to a single guarded record() call.
type Link = Pins & Slot & { prior: Buffer; next: Buffer };
const confirmations = new WeakMap<Recording, Link>();
const offered = new WeakMap<Buffer, Link>();

/** Take the association before any asynchronous read, even if the tip is
 * already retained. Offer it only for the first write of this readback.
 * Copies, including a transfer to another process, require full verification. */
export function recordingRetainer(
  receipt: Recording,
  retain: (bytes: Buffer) => Promise<Head>,
): (bytes: Buffer) => Promise<Head> {
  let pending = confirmations.get(receipt);
  confirmations.delete(receipt);
  return async (history) => {
    const link = pending;
    pending = undefined;
    if (
      !link ||
      link.position !== receipt.position ||
      link.root !== receipt.root ||
      link.tracker !== receipt.tracker ||
      link.revision !== receipt.revision ||
      !link.next.equals(receipt.history)
    )
      return retain(history);
    offered.set(history, link);
    try {
      return await retain(history);
    } finally {
      offered.delete(history);
    }
  };
}

/** The authenticated local tip supplies its own root. This projects only
 * the new head, never replacement counts or evidence for an arbitrary link. */
export function takeRecordingLink(
  bytes: Buffer,
  pins: Pins,
  before: Head & { history: Buffer },
  history: Buffer,
): Head | undefined {
  const link = offered.get(bytes);
  offered.delete(bytes);
  if (
    !link ||
    link.definition !== pins.definition ||
    link.election !== pins.election ||
    link.position !== before.size ||
    !link.prior.equals(before.history) ||
    !link.next.equals(history)
  )
    return undefined;
  return { size: link.position + 1, root: link.root };
}

export function checkRecording(
  pins: Pins,
  history: Buffer,
  ballot: Buffer,
  note: Buffer,
  forRetention = false,
  active?: ActiveSchedule,
): Promise<Recording> {
  return confirmRecording("check-recording", pins, history, ballot, note, forRetention, active);
}
export function checkOpenRecording(
  pins: Pins,
  history: Buffer,
  ballot: Buffer,
  note: Buffer,
): Promise<Recording> {
  return confirmRecording("check-open-recording", pins, history, ballot, note, false);
}
async function confirmRecording(
  command: "check-recording" | "check-open-recording",
  pins: Pins,
  history: Buffer,
  ballot: Buffer,
  note: Buffer,
  forRetention: boolean,
  active?: ActiveSchedule,
): Promise<Recording> {
  if (note.length > 1024 * 1024) throw Error("limits.exceeded");
  const trusted = { definition: pins.definition, election: pins.election };
  const input = Buffer.concat([...framed(history), ...framed(ballot), note]);
  const r = await run(trusted, command, input);
  return readRecording(r, trusted, input, forRetention, active);
}
async function readRecording(
  r: Fields,
  trusted: Pins,
  input: Buffer,
  forRetention: boolean,
  active?: ActiveSchedule,
): Promise<Recording> {
  const result = slot(r, "recorded");
  if (!active) confirmedHead(r, result);
  const receipt = { ...result, history: operatorBytes(r["history"], limit) };
  if (active) {
    const checked = await activeHead(trusted, active, receipt.history);
    if (checked.root !== result.root || checked.size !== result.position + 1)
      throw Error("verifier-failure");
  }
  if (forRetention) {
    confirmations.set(receipt, {
      ...trusted,
      prior: input.subarray(4, 4 + input.readUInt32BE(0)),
      next: Buffer.from(receipt.history),
      ...result,
    });
  }
  return receipt;
}

/** Own a single proposal through reservation and witness dispatch. Returning
 * without confirmation abandons the proposal, for example after a lost race.
 * No deadline on external work. Drain it before reaping the native child. */
export async function withRecordingAttempt<T>(
  pins: Pins,
  history: Buffer,
  ballot: Buffer,
  work: (
    proposal: Proposal,
    confirm: (note: Uint8Array, forRetention?: boolean) => Promise<Recording>,
    active: () => void,
  ) => Promise<T>,
  activeSchedule?: ActiveSchedule,
): Promise<T> {
  const trusted = { definition: pins?.definition, election: pins?.election };
  if (!digest(trusted.definition) || !digest(trusted.election)) throw Error("invalid-pin");
  if (!history.length || !ballot.length) throw Error("invalid-wire");
  const input = Buffer.concat([...framed(history), ...framed(ballot)]);
  const pipe = recordingPipe(exe, trusted.definition, trusted.election);
  let confirmation: Promise<Recording> | undefined;
  let finished = false;
  try {
    const initial = fields(await pipe.exchange(input));
    if (Object.keys(initial).length !== 6) throw Error("verifier-failure");
    const proposal = readProposal(initial);
    const { position, tracker, revision } = proposal;
    async function finish(note: Uint8Array, forRetention: boolean) {
      if (!note.length) throw Error("invalid-wire");
      const r = fields(await pipe.exchange(frame(note, 1024 * 1024)));
      if (
        Object.keys(r).length !== 7 ||
        r["position"] !== position ||
        r["tracker"] !== tracker ||
        r["revision"] !== revision
      )
        throw Error("verifier-failure");
      const receipt = await readRecording(r, trusted, input, forRetention, activeSchedule);
      finished = true;
      return receipt;
    }
    function confirm(note: Uint8Array, forRetention = false) {
      if (confirmation) return Promise.reject<Recording>(Error("verifier-failure"));
      confirmation = finish(note, forRetention);
      // A callback can abandon its in-flight confirmation.
      void confirmation.catch(() => {});
      return confirmation;
    }
    pipe.active();
    const value = await work(proposal, confirm, pipe.active);
    if (confirmation && !finished) throw Error("verifier-failure");
    pipe.active();
    return value;
  } finally {
    await pipe.close();
    await confirmation?.catch(() => {});
  }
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
  return [...framed(history), ...framed(body), ...framed(credential)];
}
// Existing ballots carry an SVB1, while a credential replacement's signed
// CBOR body begins with an array. This tag identifies the third reservation
// unambiguously in both existing stores and the independent custody journal.
const scheduleTag = Buffer.from("SVH1");
export function schedulePayload(body: Uint8Array): Buffer {
  if (!body.length || body.length + scheduleTag.length > 1048576) throw Error("limits.exceeded");
  return Buffer.concat([scheduleTag, body]);
}
export function isSchedulePayload(payload: Buffer): boolean {
  return payload.subarray(0, scheduleTag.length).equals(scheduleTag);
}

interface ScheduleChange {
  position: number;
  root: string;
  opens: number;
  oldCloses: number;
  closes: number;
}
export type ScheduleProposal = ScheduleChange & { checkpoint: Buffer };
export type Scheduled = ScheduleChange & { history: Buffer };

async function scheduleStep(
  pins: Pins,
  prior: Buffer,
  payload: Buffer,
  definition: Buffer,
  note?: Buffer,
) {
  if (!isSchedulePayload(payload) || payload.length > 1048576) throw Error("invalid-wire");
  const parts = reissueInput(prior, payload.subarray(scheduleTag.length), definition);
  if (note) {
    if (!note.length || note.length > 1048576) throw Error("limits.exceeded");
    parts.push(note);
  }
  const field = note ? "history" : "checkpoint";
  const reply = await run(pins, note ? "check-schedule" : "propose-schedule", Buffer.concat(parts));
  const { position, root, opens, oldCloses, closes } = reply;
  if (
    Object.keys(reply).length !== 6 ||
    !count(position) ||
    position >= 256 ||
    !digest(root) ||
    !count(opens) ||
    !count(oldCloses) ||
    !count(closes) ||
    opens >= oldCloses ||
    oldCloses >= closes
  )
    throw Error("verifier-failure");
  return {
    details: { position, root, opens, oldCloses, closes },
    bytes: operatorBytes(reply[field], note ? limit : 318),
  };
}
export interface ActiveSchedule extends Head {
  history: Buffer;
  opens: number;
  oldCloses: number;
  closes: number;
}

/** Check that this exact admission still follows the single installed extension. */
export async function activeHead(
  pins: Pins,
  active: ActiveSchedule,
  history: Buffer,
): Promise<Head> {
  const [link, review] = await Promise.all([
    verifyAdmissionPrefix(pins, active.history, history),
    run(pins, "review-schedule", history),
  ]);
  const extensions = review["extensions"];
  const extension =
    Array.isArray(extensions) && extensions.length === 1 ? (extensions[0] as unknown) : undefined;
  if (
    !isFields(extension) ||
    extension["position"] !== active.size - 1 ||
    extension["closes"] !== active.closes ||
    extension["oldCloses"] !== active.oldCloses ||
    extension["opens"] !== active.opens ||
    review["size"] !== link.size ||
    review["root"] !== link.root ||
    (link.size === active.size && !active.history.equals(history)) ||
    link.prior.size !== active.size ||
    link.prior.root !== active.root
  )
    throw Error("schedule-mismatch");
  return { size: link.size, root: link.root };
}

export async function proposeSchedule(
  pins: Pins,
  prior: Buffer,
  payload: Buffer,
  definition: Buffer,
): Promise<ScheduleProposal> {
  const { details, bytes } = await scheduleStep(pins, prior, payload, definition);
  return { ...details, checkpoint: bytes };
}
export async function checkSchedule(
  pins: Pins,
  prior: Buffer,
  payload: Buffer,
  definition: Buffer,
  note: Buffer,
): Promise<Scheduled> {
  const { details, bytes } = await scheduleStep(pins, prior, payload, definition, note);
  return { ...details, history: bytes };
}

/** Re-propose exactly what the primary and custody journals reserved. */
export function proposeReserved(
  pins: Pins,
  prior: Buffer,
  payload: Buffer,
  credential: Buffer,
): Promise<Proposal | ReissueProposal | ScheduleProposal> {
  if (!credential.length) return propose(pins, prior, payload);
  return isSchedulePayload(payload)
    ? proposeSchedule(pins, prior, payload, credential)
    : proposeReissue(pins, prior, payload, credential);
}

/** Independently reconstruct an already reserved admission from its stored
 * request and actual signed note. No grant or signing capability is used. */
export function checkReserved(
  pins: Pins,
  prior: Buffer,
  payload: Buffer,
  credential: Buffer,
  note: Buffer,
  forRetention = false,
  active?: ActiveSchedule,
): Promise<Recording | Reissued | Scheduled> {
  if (credential.length && isSchedulePayload(payload))
    return checkSchedule(pins, prior, payload, credential, note);
  return credential.length
    ? checkReissue(pins, prior, payload, credential, note, active)
    : checkRecording(pins, prior, payload, note, forRetention, active);
}

/** Authenticate the signed device change and check that both signers signed
 * the exact statement reserved by the registrar for this witnessed history. */
export async function matchReservedReissue(
  pins: Pins,
  history: Buffer,
  body: Buffer,
  credential: Buffer,
  reserved: Uint8Array,
): Promise<void> {
  const input = Buffer.concat([
    ...framed(reserved, 1024),
    ...reissueInput(history, body, credential),
  ]);
  const line = await runLine(pins, "check-reserved-reissue", input);
  if (line !== '{"check":"matched"}\n') throw Error("verifier-failure");
}

export async function proposeReissue(
  pins: Pins,
  history: Buffer,
  body: Buffer,
  credential: Buffer,
): Promise<ReissueProposal> {
  const r = await run(
    pins,
    "propose-reissue",
    Buffer.concat(reissueInput(history, body, credential)),
  );
  return { ...change(r, "reissue-candidate"), checkpoint: operatorBytes(r["checkpoint"], 305) };
}
export async function checkReissue(
  pins: Pins,
  history: Buffer,
  body: Buffer,
  credential: Buffer,
  note: Buffer,
  active?: ActiveSchedule,
): Promise<Reissued> {
  if (!note.length || note.length > 1048576) throw Error("limits.exceeded");
  const r = await run(
    pins,
    "check-reissue",
    Buffer.concat([...reissueInput(history, body, credential), note]),
  );
  const result = change(r, "reissued");
  const historyBytes = operatorBytes(r["history"], limit);
  if (active) {
    const checked = await activeHead(pins, active, historyBytes);
    if (checked.root !== result.root || checked.size !== result.position + 1)
      throw Error("verifier-failure");
  } else confirmedHead(r, result);
  return { ...result, history: historyBytes };
}

export function setupReport(
  pins: Pins | undefined,
  operation:
    | "prepare-enrollment"
    | "verify-enrollment"
    | "check-enrollment"
    | "verify-enrollment-part"
    | "prepare-checkpoint"
    | "verify-checkpoint-part"
    | "finish-checkpoint"
    | "prepare-schedule-extension"
    | "assemble-schedule-extension"
    | "prepare-record"
    | "attach-record"
    | "prepare-roster-approval"
    | "verify-roster-approval"
    | "review-test"
    | "prepare-test"
    | "propose-test"
    | "finish-test"
    | "review-open-test"
    | "prepare-open-test"
    | "propose-open-test"
    | "finish-open-test",
  input: Buffer,
): Promise<Fields> {
  return run(pins, operation, input);
}
