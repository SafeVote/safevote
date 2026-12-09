// Typed reading of the JSON that tests receive from HTTP responses, files and
// child processes. Production types stay strict: a test narrows what it reads.
import assert from "node:assert/strict";
import type { Intake } from "../remote/intake.ts";
import type { BallotService, Served } from "../remote/server.ts";
import type {
  BoxTrust,
  CredentialFile,
  Envelope,
  Receipt,
  RecordRow,
  TallyRow,
} from "../remote/shared.ts";

type Guard<T> = (value: unknown) => value is T;
type Guarded<G> = G extends Guard<infer T> ? T : never;
type GuardedEach<Guards> = { -readonly [I in keyof Guards]: Guarded<Guards[I]> };

const isList: Guard<unknown[]> = (value): value is unknown[] => Array.isArray(value);
const isFields: Guard<Record<string, unknown>> = (value): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const isText: Guard<string> = (value): value is string => typeof value === "string";

// The wire guards below are composed from these, so each checks every item it claims.
const exactly =
  <const Text extends string>(expected: Text): Guard<Text> =>
  (value): value is Text =>
    value === expected;
const each =
  <Item>(isItem: Guard<Item>): Guard<Item[]> =>
  (value): value is Item[] =>
    isList(value) && value.every(isItem);
const tuple =
  <Guards extends readonly Guard<unknown>[]>(...guards: Guards): Guard<GuardedEach<Guards>> =>
  (value): value is GuardedEach<Guards> =>
    isList(value) && value.length === guards.length && guards.every((is, i) => is(value[i]));
const oneOf =
  <Guards extends readonly Guard<unknown>[]>(...guards: Guards): Guard<Guarded<Guards[number]>> =>
  (value): value is Guarded<Guards[number]> =>
    guards.some((is) => is(value));

// A group element, a proof and a witness signature are each two strings on the wire.
const isPair = tuple(isText, isText);
const isBit = tuple(tuple(isPair, isPair), isPair, isPair);
const isProven = tuple(isPair, isPair);
const isConfig = tuple(
  isText,
  isText,
  each(tuple(isText, each(isText))),
  isText,
  isText,
  isText,
  isText,
  each(tuple(isProven, isProven, isText)),
  isText,
  each(isText),
);
const isBoxTrust: Guard<BoxTrust> = tuple(isText, isConfig);
const isCredentialFile: Guard<CredentialFile> = tuple(
  exactly("sv-key-1"),
  isText,
  isText,
  isText,
  isText,
);
const isReceipt: Guard<Receipt> = tuple(isText, isText, isText, isText, isText);
const isEnvelope: Guard<Envelope> = tuple(
  tuple(isText, isText, each(tuple(each(isBit), isPair))),
  isText,
);
const isRecordRow: Guard<RecordRow> = oneOf(
  tuple(exactly("sv-box-1"), isConfig),
  tuple(exactly("key"), isText),
  tuple(exactly("cast"), isEnvelope, isReceipt),
  tuple(exactly("close"), each(isPair)),
  tuple(exactly("tally"), each(tuple(isText, each(isProven))), each(isText)),
);

// The same value under the type its guard accepts. Any other shape fails the test.
function narrow<T>(value: unknown, guard: Guard<T>, name: string): T {
  assert(guard(value), "expected " + name);
  return value;
}

/** JSON text as a value that is still to be narrowed. */
export const parse = (json: string): unknown => JSON.parse(json);
/** A JSON object, for reading fields by name. */
export const fieldsOf = (value: unknown): Record<string, unknown> =>
  narrow(value, isFields, "a JSON object");
/** A JSON array. */
export const itemsOf = (value: unknown): unknown[] => narrow(value, isList, "a JSON array");
export const textOf = (value: unknown): string => narrow(value, isText, "a string");
export const boxTrustOf = (value: unknown): BoxTrust =>
  narrow(value, isBoxTrust, "a pinned box-1 configuration");
export const credentialFileOf = (value: unknown): CredentialFile =>
  narrow(value, isCredentialFile, "a voter key file");
export const envelopeOf = (value: unknown): Envelope =>
  narrow(value, isEnvelope, "a signed ballot envelope");
export const receiptOf = (value: unknown): Receipt => narrow(value, isReceipt, "an intake receipt");
/** Every row of a record file, in order. */
export const recordRowsOf = (ndjson: string): RecordRow[] =>
  ndjson
    .trimEnd()
    .split("\n")
    .map((line) => narrow(parse(line), isRecordRow, "a record row"));

/** The item at `index`, counted from the end when negative. Fails the test if there is none. */
export function item<Item>(items: readonly Item[], index: number): Item {
  const found = items.at(index);
  assert(found !== undefined, "expected an item at " + index);
  return found;
}
/** The value at a path of indexes through nested JSON arrays. */
export function at(value: unknown, ...path: number[]): unknown {
  return path.reduce((found, index) => item(itemsOf(found), index), value);
}
/** The tally that ends a finished record. */
export function tallyRow(rows: readonly RecordRow[]): TallyRow {
  const row = rows.at(-1);
  assert(row?.[0] === "tally", "expected a tally row");
  return row;
}

type LocalBox = BallotService & Pick<Intake, "freeze">;
const canFreeze = (box: BallotService): box is LocalBox =>
  "freeze" in box && typeof box.freeze === "function";
/** The box behind a loopback server: the SQLite intake, which a test may also freeze. */
export function localBox(served: Served): LocalBox {
  const { box } = served;
  assert(canFreeze(box), "expected the local SQLite box");
  return box;
}
