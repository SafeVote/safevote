// One fuzz case under construction, and the fuzzer's own opinion of it. The
// opinion is a third reading of docs/box-wire.md, used only to notice when the
// two verifiers agree with each other but not with the document.
import type { Base, Summary } from "./corpus.ts";
import { worldOf } from "./corpus.ts";
import {
  closeDigest,
  effectiveBodies,
  totalsOf,
  trackerOf,
  widthsOf,
  type Board,
  type World,
} from "./forge.ts";
import { W } from "../../remote/shared.ts";
import type { Rng } from "./prng.ts";
import { at, isHex, isList, parseRow, serialize, textAt, type Node } from "./wire.ts";

/** What an edit does to a record that was valid before it. */
export type Effect = "accept" | "reject" | "unknown";
/** What the fuzzer believes about the record so far. */
export type Belief = "valid" | "invalid" | "unknown";
/** The stage of the record an edit works on. Stages run in this order. */
export type Level = "rows" | "text" | "bytes";
/** What one edit did, in words, and what it should do to the verdict. */
export interface Change {
  note: string;
  effect: Effect;
}

/** A record under edit, from parsed rows down to the bytes both verifiers read. */
export interface Doc extends Board {
  base: Base;
  /** A valid record of another election, to borrow rows from. */
  donor: Base;
  world: World | undefined;
  /** The private receipt as a row, or null when none is presented. */
  ticket: Node | null;
  /** Trackers of known ballots that are honest in every respect. */
  sound: Set<string>;
  /** Row text, once every row-level edit is done. */
  lines: string[];
  /** The record file, once every text-level edit is done. */
  bytes: Uint8Array<ArrayBuffer>;
  belief: Belief;
  /** Whether any edit used a signing key or a guardian secret. */
  insider: boolean;
  notes: string[];
}
/** A named way to edit a record. */
export interface Mutation {
  name: string;
  level: Level;
  /** Relative frequency among the mutations a base allows. Zero keeps it out of plans. */
  weight: number;
  /** Needs signing keys and guardian secrets, so only generated bases qualify. */
  keys?: boolean;
  /** Needs at least this many cast rows. */
  casts?: number;
  /** Needs a record without cast rows. */
  empty?: boolean;
  /** Needs spare ballots. */
  spares?: boolean;
  /**
   * Returns null when the record offers nothing for this edit to work on. `salt`
   * is the number `rng` was seeded from, for the few edits that are told exactly
   * what to do.
   */
  apply: (doc: Doc, rng: Rng, salt: number) => Promise<Change | null> | Change | null;
}

const soundRoles = new Set(["cast", "next", "gap", "rival", "repeat-first", "first", "late-start"]);

/** A fresh case over a base, with or without one of its receipts. */
export function open(base: Base, donor: Base, receipt: number): Doc {
  const line = receipt < 0 ? undefined : base.receipts[receipt % base.receipts.length];
  return {
    base,
    donor,
    pin: base.pin,
    rows: base.rows.map(parseRow),
    world: worldOf(base),
    ticket: line === undefined ? null : parseRow(line),
    sound: new Set(
      (base.inside?.ballots ?? [])
        .filter((ballot) => soundRoles.has(ballot.role))
        .map((ballot) => ballot.tracker),
    ),
    lines: [],
    bytes: new Uint8Array(),
    belief: "valid",
    insider: false,
    notes: [],
  };
}

export const kindOf = (row: Node | undefined): string =>
  isList(row) && typeof row[0] === "string" ? row[0] : "";
/** Indexes of the rows of one kind: "sv-box-1", "key", "cast", "close" or "tally". */
export const rowsOf = (doc: Doc, kind: string): number[] =>
  doc.rows.flatMap((row, index) => (kindOf(row) === kind ? [index] : []));
/** The first row of a kind as a list, if the record still has one. */
export function rowOf(doc: Doc, kind: string): Node[] | undefined {
  const row = doc.rows.find((candidate) => kindOf(candidate) === kind);
  return isList(row) ? row : undefined;
}

/** Fold one edit's effect into the belief about the record. */
export function believe(belief: Belief, effect: Effect): Belief {
  if (effect === "reject") return "invalid";
  // An edit that keeps a valid record valid may also happen to mend a broken one.
  return effect === "accept" && belief === "valid" ? "valid" : "unknown";
}

const uint = (text: string | undefined): number | undefined =>
  text !== undefined && /^(0|[1-9][0-9]{0,9})$/.test(text) && Number(text) < 2 ** 32
    ? Number(text)
    : undefined;

/**
 * Whether the cast rows satisfy the admission rules of docs/box-wire.md, given
 * that their signatures are intact: consecutive slots from zero, times inside
 * the window and never decreasing, enrolled voters, honest ballots and each
 * voter's revisions counting up from one.
 */
export async function admissible(doc: Doc): Promise<boolean> {
  const start = uint(textAt(doc.rows[0], 1, 3)),
    stop = uint(textAt(doc.rows[0], 1, 4));
  if (start === undefined || stop === undefined) return false;
  const enrolled = new Set(rowsOf(doc, "key").map((index) => textAt(doc.rows[index], 1)));
  const revisions = new Map<string, number>();
  let last = 0;
  for (const [slot, index] of rowsOf(doc, "cast").entries()) {
    const row = doc.rows[index],
      body = at(row, 1, 0),
      voter = textAt(body, 0),
      revision = uint(textAt(body, 1)),
      time = uint(textAt(row, 2, 2));
    const tracker = await trackerOf(doc.pin, body);
    if (
      textAt(row, 2, 1) !== String(slot) ||
      time === undefined ||
      time < start ||
      time >= stop ||
      time < last ||
      voter === undefined ||
      !enrolled.has(voter) ||
      tracker === undefined ||
      !doc.sound.has(tracker) ||
      revision !== (revisions.get(voter) ?? 0) + 1
    )
      return false;
    last = time;
    revisions.set(voter, revision);
  }
  return true;
}

/** The summary both verifiers should give a record believed valid. */
export async function expectedSummary(doc: Doc): Promise<Summary | undefined> {
  // Without the ballots' contents only an unchanged set of admissions is known.
  if (!doc.world) return doc.pin === doc.base.pin ? doc.base.summary : undefined;
  const widths = widthsOf(doc.rows[0]),
    digest = await closeDigest(doc.pin, doc.rows);
  if (!widths || !digest) return undefined;
  const bodies = effectiveBodies(doc.rows);
  const trackers: (string | undefined)[] = [];
  for (const body of bodies) trackers.push(await trackerOf(doc.pin, body));
  const totals = totalsOf(doc.world, trackers, widths);
  if (!totals) return undefined;
  return {
    electionPin: doc.pin,
    close: W.hex(digest),
    admissions: rowsOf(doc, "cast").length,
    turnout: bodies.length,
    totals,
  };
}

/** The verdict a valid record should give the presented receipt, if it is itself valid. */
export function expectedReceipt(doc: Doc): string | undefined {
  if (doc.ticket === null) return "not-requested";
  const slot = uint(textAt(doc.ticket, 1)),
    time = textAt(doc.ticket, 2),
    tracker = textAt(doc.ticket, 3);
  if (slot === undefined || time === undefined || !isHex(tracker, 32)) return undefined;
  const casts = rowsOf(doc, "cast");
  const index = casts[slot];
  if (index === undefined) return "outside-close";
  const row = doc.rows[index];
  if (textAt(row, 2, 2) !== time || textAt(row, 2, 3) !== tracker) return "slot-conflict";
  const voter = textAt(row, 1, 0, 0);
  // Counted only if this is the last ballot from the same voter.
  const later = casts.slice(slot + 1).some((i) => textAt(doc.rows[i], 1, 0, 0) === voter);
  return later ? "superseded" : "counted";
}

/**
 * Close the row stage. A presented receipt must name this election and a second
 * inside its window, whatever else is true of it, and a case that ended where it
 * began is the base itself.
 */
export function settleRows(doc: Doc): void {
  if (doc.ticket === null || doc.belief !== "valid") return;
  const start = uint(textAt(doc.rows[0], 1, 3)),
    stop = uint(textAt(doc.rows[0], 1, 4)),
    time = uint(textAt(doc.ticket, 2));
  if (
    textAt(doc.ticket, 0) !== doc.pin ||
    start === undefined ||
    stop === undefined ||
    time === undefined ||
    time < start ||
    time >= stop
  )
    doc.belief = "invalid";
}

/** Freeze the rows into text lines, ready for text-level edits. */
export function toLines(doc: Doc): void {
  doc.lines = doc.rows.map(serialize);
}
/** Freeze the lines into the record file: each line followed by one LF. */
export function toBytes(doc: Doc): void {
  doc.bytes = new Uint8Array(Buffer.from(doc.lines.map((line) => line + "\n").join(""), "utf8"));
}
