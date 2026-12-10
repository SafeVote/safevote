import type { CipherWire, GroupWire } from "../ui/web/verifier.ts";
import type { BoardSummary, RecountSummary } from "./recount.ts";
export type Guard<T> = (value: unknown) => value is T;
export type Fields = Record<string, unknown>;
export const isFields = (x: unknown): x is Fields =>
  typeof x === "object" && x !== null && !Array.isArray(x);
export const isText = (x: unknown): x is string => typeof x === "string";
export const isCount = (x: unknown): x is number => Number.isSafeInteger(x);
export const isGroup = (x: unknown): x is GroupWire =>
  Array.isArray(x) && x.length === 2 && x.every(isText);
export const isCipher = (x: unknown): x is CipherWire =>
  Array.isArray(x) && x.length === 2 && x.every(isGroup);
export const isBoard = (r: unknown): r is Fields & BoardSummary =>
  isFields(r) &&
  isText(r["electionPin"]) &&
  isText(r["close"]) &&
  isCount(r["admissions"]) &&
  isCount(r["turnout"]);
export const isChecked = <Op extends string>(r: unknown, op: Op): r is Fields & { check: Op } =>
  isFields(r) && r["check"] === op && isText(r["electionPin"]);
const outcomes: readonly unknown[] = [
  "not-requested",
  "outside-close",
  "slot-conflict",
  "counted",
  "superseded",
] satisfies RecountSummary["receipt"][];
export const isRecount: Guard<RecountSummary> = (r): r is RecountSummary =>
  isBoard(r) &&
  r["check"] === "verified-recount" &&
  outcomes.includes(r["receipt"]) &&
  Array.isArray(r["totals"]) &&
  r["totals"].every(isCount);
