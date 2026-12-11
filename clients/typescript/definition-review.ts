import { isToken } from "./text.ts";

// Transport checks only. Lean compares the checked definition trees and verifies
// the signed effect of every amendment. Path numbers are zero-based CBOR slots.
export type Cell = string | { readonly uint: string } | { readonly hex: string } | readonly Cell[];
export type Rule = readonly (string | Rule)[];
export interface Amendment {
  readonly version: number | string;
  readonly state: number;
  readonly position: number;
  readonly changed: readonly (readonly number[])[];
  readonly values: readonly (readonly [Cell | null, Cell | null])[];
  readonly options: readonly (readonly [number, number, string | null, string | null])[];
  readonly effects: readonly (readonly [string, "count" | "void"])[];
}
export interface RuleChange {
  readonly index: number;
  readonly before: Rule | null;
  readonly after: Rule | null;
}
export interface AmendmentReview {
  readonly lockedVersion: number | string;
  readonly amendments: readonly Amendment[];
  readonly ruleChanges: readonly RuleChange[];
}
export function version(value: unknown): value is number | string {
  if (typeof value === "number") return Number.isSafeInteger(value) && value > 0;
  return (
    typeof value === "string" &&
    /^[1-9][0-9]{15,19}$/.test(value) &&
    BigInt(value) >= 2n ** 53n &&
    BigInt(value) < 2n ** 64n
  );
}
function object(v: unknown): v is Record<string, unknown> {
  return v !== null && typeof v === "object" && !Array.isArray(v);
}
function nat(v: unknown): v is number {
  return typeof v === "number" && Number.isSafeInteger(v) && v >= 0;
}
export function isRuleRow(v: unknown, depth = 4): v is Rule {
  return (
    depth > 0 &&
    Array.isArray(v) &&
    v.length <= 20 &&
    v.every((x: unknown) => (typeof x === "string" ? isToken(x) : isRuleRow(x, depth - 1)))
  );
}
function cell(v: unknown, depth = 18): v is Cell {
  if (typeof v === "string") return true;
  if (Array.isArray(v)) return depth > 0 && v.every((x: unknown) => cell(x, depth - 1));
  if (!object(v) || Object.keys(v).length !== 1) return false;
  const n = v["uint"],
    h = v["hex"];
  return (
    (typeof n === "string" && /^(0|[1-9][0-9]{0,19})$/.test(n) && BigInt(n) < 2n ** 64n) ||
    (typeof h === "string" && h.length % 2 === 0 && /^[0-9a-f]*$/.test(h))
  );
}
function amendment(v: unknown, i: number): v is Amendment {
  return (
    object(v) &&
    version(v["version"]) &&
    v["state"] === i + 1 &&
    nat(v["position"]) &&
    typeof v["definition"] === "string" &&
    /^[0-9a-f]{64}$/.test(v["definition"]) &&
    typeof v["stateDigest"] === "string" &&
    /^[0-9a-f]{64}$/.test(v["stateDigest"]) &&
    v["stage"] === "pre-close" &&
    Array.isArray(v["changed"]) &&
    v["changed"].every((p: unknown) => Array.isArray(p) && p.length <= 16 && p.every(nat)) &&
    Array.isArray(v["values"]) &&
    v["values"].length === v["changed"].length &&
    v["values"].every(
      (pair: unknown) =>
        Array.isArray(pair) &&
        pair.length === 2 &&
        pair.some((x: unknown) => x !== null) &&
        pair.every((x: unknown) => x === null || cell(x)),
    ) &&
    Array.isArray(v["options"]) &&
    v["options"].length <= v["changed"].length &&
    v["options"].every(
      (o: unknown) =>
        Array.isArray(o) &&
        o.length === 4 &&
        nat(o[0]) &&
        nat(o[1]) &&
        [o[2], o[3]].every(
          (id: unknown) => id === null || (typeof id === "string" && isToken(id)),
        ) &&
        (o[2] !== null || o[3] !== null),
    ) &&
    Array.isArray(v["effects"]) &&
    v["effects"].every(
      (e: unknown) =>
        Array.isArray(e) &&
        e.length === 2 &&
        typeof e[0] === "string" &&
        isToken(e[0]) &&
        (e[1] === "count" || e[1] === "void"),
    )
  );
}
export function readAmendmentReview(v: Record<string, unknown>, count: number): AmendmentReview {
  const lockedVersion = v["lockedVersion"],
    rows: unknown = v["rules"],
    changes: unknown = v["ruleChanges"],
    amendments: unknown = v["amendments"];
  if (
    !version(lockedVersion) ||
    !Array.isArray(rows) ||
    rows.length <= 19 ||
    rows.length > 275 ||
    !rows.every((r: unknown) => isRuleRow(r)) ||
    !Array.isArray(amendments) ||
    amendments.length !== count ||
    count > 64 ||
    !amendments.every(amendment) ||
    !Array.isArray(changes) ||
    changes.length > 275 ||
    (count === 0 && changes.length !== 0)
  )
    throw Error("invalid-definition-response");
  const ruleChanges: RuleChange[] = [];
  for (const entry of changes as unknown[]) {
    if (!Array.isArray(entry)) throw Error("invalid-definition-response");
    const [index, before, after]: unknown[] = entry;
    if (
      entry.length !== 3 ||
      !nat(index) ||
      index >= 275 ||
      index <= (ruleChanges.at(-1)?.index ?? -1) ||
      (before !== null && !isRuleRow(before)) ||
      (after !== null && !isRuleRow(after)) ||
      JSON.stringify(before) === JSON.stringify(after) ||
      JSON.stringify(rows[index] ?? null) !== JSON.stringify(after)
    )
      throw Error("invalid-definition-response");
    ruleChanges.push({ index, before, after });
  }
  let paths = 0;
  let previous = -1;
  let expected = BigInt(lockedVersion);
  for (const a of amendments) {
    expected += 1n;
    if (
      a.position <= previous ||
      !nat(v["size"]) ||
      a.position >= v["size"] ||
      BigInt(a.version) !== expected
    )
      throw Error("invalid-definition-response");
    previous = a.position;
    paths += a.changed.length;
  }
  if (paths > 8192) throw Error("invalid-definition-response");
  return { lockedVersion, amendments, ruleChanges };
}
