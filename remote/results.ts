import { isFields, type Fields } from "./fields.ts";
export { isFields, type Fields } from "./fields.ts";
import type { CipherWire, GroupWire } from "../tests/reference/box/primitives.ts";
import type { BoardSummary, RecountSummary } from "./recount.ts";
export type Guard<T> = (value: unknown) => value is T;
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

/** Read the pinned Lean reply for a native ballot or tabulation request. */
export function answer(text: string, pin: string): Record<string, unknown> {
  const reply: unknown = JSON.parse(text);
  if (!isFields(reply) || reply["version"] !== 1) throw Error("verifier-failure");
  if (reply["ok"] === false && typeof reply["error"] === "string") throw Error(reply["error"]);
  const result = reply["result"];
  if (reply["ok"] !== true || !isFields(result) || result["electionPin"] !== pin)
    throw Error("verifier-failure");
  return result;
}
