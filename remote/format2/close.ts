// Test-mode operation only. Lean prepares the signed statements, verifies
// the returned rows against their prefixes and emits the exact SVT1 bytes.
// The host transports public data and never takes custody of signing keys.
import { frame, operatorField, type Pins } from "./recording.ts";

export interface SignedRow {
  readonly entry: Uint8Array;
  readonly body: Uint8Array;
}

const packetLimit = 16 * 1024 * 1024;
const headerLimit = 1024 * 1024;
const entryLimit = 65535;
const checkpointLimit = 318; // origin, size, base64 SHA-256 root and three LF

function closeRow(row: SignedRow): Buffer[] {
  return [frame(row.entry, entryLimit), frame(row.body, headerLimit)];
}

interface CloseCommands {
  readonly voting: (pins: Pins, history: Uint8Array) => Promise<Buffer>;
  readonly canvass: (pins: Pins, history: Uint8Array, voting: SignedRow) => Promise<Buffer>;
  readonly propose: (
    pins: Pins,
    history: Uint8Array,
    voting: SignedRow,
    canvass: SignedRow,
  ) => Promise<Buffer>;
  readonly check: (
    pins: Pins,
    history: Uint8Array,
    voting: SignedRow,
    canvass: SignedRow,
    note: Uint8Array,
  ) => Promise<Buffer>;
}

// Both profiles use identical wire frames. The selected Lean command fixes
// which definition capabilities are admitted for every step of the close.
function closeCommands(prefix: "" | "open-"): CloseCommands {
  return Object.freeze<CloseCommands>({
    async voting(pins, history) {
      return operatorField(
        pins,
        `prepare-${prefix}voting-close`,
        frame(history),
        "statement",
        headerLimit,
      );
    },
    async canvass(pins, history, voting) {
      const input = Buffer.concat([frame(history), ...closeRow(voting)]);
      return operatorField(pins, `prepare-${prefix}canvass-close`, input, "statement", headerLimit);
    },
    async propose(pins, history, voting, canvass) {
      const input = Buffer.concat([frame(history), ...closeRow(voting), ...closeRow(canvass)]);
      return operatorField(pins, `propose-${prefix}close`, input, "checkpoint", checkpointLimit);
    },
    async check(pins, history, voting, canvass, note) {
      const input = Buffer.concat([
        frame(history),
        ...closeRow(voting),
        ...closeRow(canvass),
        frame(note, headerLimit),
      ]);
      return operatorField(pins, `check-${prefix}close`, input, "closed", packetLimit);
    },
  });
}

export const ordinaryClose: CloseCommands = closeCommands("");
export const openClose: CloseCommands = closeCommands("open-");

export const prepareVotingClose: CloseCommands["voting"] = ordinaryClose.voting;
export const prepareCanvassClose: CloseCommands["canvass"] = ordinaryClose.canvass;
export const proposeClose: CloseCommands["propose"] = ordinaryClose.propose;
export const checkClose: CloseCommands["check"] = ordinaryClose.check;
export const prepareOpenVotingClose: CloseCommands["voting"] = openClose.voting;
export const prepareOpenCanvassClose: CloseCommands["canvass"] = openClose.canvass;
export const proposeOpenClose: CloseCommands["propose"] = openClose.propose;
export const checkOpenClose: CloseCommands["check"] = openClose.check;

function keyBytes(keyDigest: string): Buffer {
  if (typeof keyDigest !== "string" || !/^[a-f0-9]{64}$/.test(keyDigest))
    throw Error("invalid-pin");
  return Buffer.from(keyDigest, "hex");
}

/** Authenticate the test voting key against the exact frozen history before dispatch. */
export async function prepareEnrolledVotingClose(
  pins: Pins,
  history: Uint8Array,
  keyDigest: string,
): Promise<Buffer> {
  const input = Buffer.concat([keyBytes(keyDigest), frame(history)]);
  return operatorField(pins, "prepare-enrolled-voting-close", input, "statement", headerLimit);
}

export async function prepareEnrolledCanvassClose(
  pins: Pins,
  history: Uint8Array,
  voting: SignedRow,
  keyDigest: string,
): Promise<Buffer> {
  const input = Buffer.concat([keyBytes(keyDigest), frame(history), ...closeRow(voting)]);
  return operatorField(pins, "prepare-enrolled-canvass-close", input, "statement", headerLimit);
}

// Only the row pairs consume this budget, including each length word.
// Enforce it before concatenation and bound the number of retained frames.
function countRows(rows: readonly SignedRow[]): Buffer[] {
  if (!rows.length || rows.length > 256) throw Error("limits.exceeded");
  let remaining = packetLimit;
  const result: Buffer[] = [];
  for (const row of rows) {
    const entry = frame(row.entry, Math.min(entryLimit, remaining - 4));
    remaining -= entry.length;
    const body = frame(row.body, remaining - 4);
    remaining -= body.length;
    result.push(entry, body);
  }
  return result;
}

/** Compare the returned framed statements with the exact requested prefix.
 * Only proposeCount on the complete set can produce a checkpoint. */
export async function checkCountPrefix(
  pins: Pins,
  closed: Uint8Array,
  rows: readonly SignedRow[],
): Promise<Buffer> {
  const input = Buffer.concat([frame(closed), ...countRows(rows)]);
  return operatorField(pins, "check-count-prefix", input, "statements", packetLimit);
}

/** Authenticate all signed guardian sums at the close before giving them to the mixer. */
export async function checkOpenSumPrefix(
  pins: Pins,
  closed: Uint8Array,
  rows: readonly SignedRow[],
): Promise<Buffer> {
  const input = Buffer.concat([frame(closed), ...countRows(rows)]);
  return operatorField(pins, "check-open-sum-prefix", input, "statements", packetLimit);
}

export async function proposeCount(
  pins: Pins,
  closed: Uint8Array,
  rows: readonly SignedRow[],
): Promise<Buffer> {
  const input = Buffer.concat([frame(closed), ...countRows(rows)]);
  return operatorField(pins, "propose-count", input, "checkpoint", checkpointLimit);
}

export async function checkCount(
  pins: Pins,
  closed: Uint8Array,
  note: Uint8Array,
  rows: readonly SignedRow[],
): Promise<Buffer> {
  const input = Buffer.concat([frame(closed), frame(note, headerLimit), ...countRows(rows)]);
  return operatorField(pins, "check-count", input, "tally", packetLimit);
}
