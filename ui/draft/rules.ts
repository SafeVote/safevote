// This is a presentation catalogue schema, not a definition parser. Lean supplies the
// §4.13 rows from the authenticated current election. Keep unknown rows for display.
import { isToken } from "../../clients/typescript/text.ts";

const uint = Symbol("uint");
const id = Symbol("identifier");
type Pattern = string | typeof uint | typeof id | readonly Pattern[];
const ordered = [
  "suite",
  "mode",
  "voting",
  "guardians",
  "witnesses",
  "canvass",
  "credential-types",
  "replacement",
  "precedence",
  "acceptance",
  "cure-deadline",
  "cast-as-intended",
  "check",
  "mismatch-threshold",
  "write-in-modes",
  "minimum-group-size",
  "retention",
  "limits",
  "preset",
] as const;
const variations = ["plurality", "approval", "n-of-m"] as const;
type Form = { key: string; fields: readonly Pattern[]; labels?: readonly string[] };
const forms: Form[] = [
  { key: "suite", fields: ["suite", "sv2-int4096-sha256"] },
  { key: "mode", fields: ["mode", "test"] },
  ...["voting", "guardians", "witnesses", "canvass"].map((key) => ({
    key,
    fields: [key, uint, uint] as Pattern[],
  })),
  ...[
    ["voter-hybrid"],
    ["voter-hybrid-prf"],
    ["voter-hybrid", "voter-hybrid-prf"],
    ["voter-hybrid-prf", "voter-hybrid"],
  ].map((kinds) => ({
    key: "credential-types",
    fields: ["credential-types", kinds],
    labels: kinds,
  })),
  ...["reissue", "last-counts", "none"].map((value) => ({
    key: "replacement-" + value,
    fields: ["replacement", value],
  })),
  ...["precedence", "cure-deadline", "write-in-modes", "preset"].map((key) => ({
    key,
    fields: [key, []],
  })),
  ...["auto", "reviewed"].map((value) => ({
    key: "acceptance-" + value,
    fields: ["acceptance", value],
  })),
  { key: "cast-as-intended", fields: ["cast-as-intended", ["draft-check"]] },
  { key: "check", fields: ["check", ["0", "0"]] },
  ...["mismatch-threshold", "minimum-group-size"].map((key) => ({
    key,
    fields: [key, uint] as Pattern[],
  })),
  { key: "retention", fields: ["retention", [uint, uint]] },
  { key: "limits", fields: ["limits", [uint, uint, uint, uint, uint]] },
  ...variations.map((value) => ({
    key: "contest-" + value,
    fields: [
      "contest",
      id,
      value,
      uint,
      uint,
      "0",
      "1",
      "dl",
      "sum",
      [],
      [],
      [],
      ["plurality", []],
      [],
    ] as Pattern[],
  })),
];
type RuleValue = string | readonly RuleValue[];
export interface RuleLine {
  readonly key: string;
  readonly args: readonly string[];
}
export interface RuleList {
  readonly known: boolean;
  readonly lines: readonly RuleLine[];
}

function safe(x: unknown, depth: number): x is RuleValue {
  if (typeof x === "string") return isToken(x);
  return (
    depth > 0 && Array.isArray(x) && x.length <= 20 && x.every((v: unknown) => safe(v, depth - 1))
  );
}
function match(p: Pattern, v: RuleValue, args: string[]): boolean {
  if (typeof p === "symbol") {
    if (typeof v !== "string") return false;
    if (p === uint && (!/^(0|[1-9][0-9]{0,19})$/.test(v) || BigInt(v) > 0xffffffffffffffffn))
      return false;
    args.push(v);
    return true;
  }
  if (typeof p === "string") return p === v;
  return (
    typeof v !== "string" &&
    v.length === p.length &&
    p.every((part, i) => {
      const value = v[i];
      return value !== undefined && match(part, value, args);
    })
  );
}
export function readRules(rows: unknown): RuleList {
  if (!Array.isArray(rows) || rows.length <= ordered.length || rows.length > ordered.length + 256)
    throw Error("presentation");
  let known = true;
  const lines = rows.map((row: unknown, i): RuleLine => {
    if (!safe(row, 4) || !Array.isArray(row) || typeof row[0] !== "string")
      throw Error("presentation");
    if (row[0] === (ordered[i] ?? "contest")) {
      for (const form of forms) {
        const args: string[] = [];
        if (match(form.fields, row, args)) {
          if (form.labels) args.push(...form.labels);
          return Object.freeze({ key: form.key, args: Object.freeze(args) });
        }
      }
    }
    known = false;
    return Object.freeze({ key: "unknown", args: Object.freeze([JSON.stringify(row)]) });
  });
  return Object.freeze({ known, lines: Object.freeze(lines) });
}
