import {
  isRuleRow,
  type AmendmentReview,
  type Rule,
} from "../../clients/typescript/definition-review.ts";
// This is a presentation catalogue schema, not a definition parser. Lean supplies the
// §4.13 rows from the authenticated current election. Keep unknown rows for display.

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
type Form = {
  key: string;
  fields: readonly Pattern[];
  labels?: readonly string[];
  unavailable?: true;
  mixedCredentials?: true;
};
const hybridLists = [
  ["voter-hybrid"],
  ["voter-hybrid-prf"],
  ["voter-hybrid", "voter-hybrid-prf"],
  ["voter-hybrid-prf", "voter-hybrid"],
];
const forms: Form[] = [
  { key: "suite", fields: ["suite", "sv2-int4096-sha256"] },
  { key: "mode", fields: ["mode", "test"] },
  ...["voting", "guardians", "witnesses", "canvass"].map((key) => ({
    key,
    fields: [key, uint, uint] as Pattern[],
  })),
  ...hybridLists.map((kinds) => ({
    key: "credential-types",
    fields: ["credential-types", kinds],
    labels: kinds,
  })),
  ...hybridLists.flatMap((kinds) =>
    Array.from({ length: kinds.length + 1 }, (_, index) => {
      const labels = kinds.toSpliced(index, 0, "webauthn-es256");
      return {
        key: "credential-types",
        fields: ["credential-types", labels],
        labels,
        mixedCredentials: true as const,
      };
    }),
  ),
  ...["reissue", "last-counts", "none"].map((value) => ({
    key: "replacement-" + value,
    fields: ["replacement", value],
  })),
  ...["precedence", "cure-deadline", "write-in-modes", "preset"].map((key) => ({
    key,
    fields: [key, []],
  })),
  { key: "registeredWriteIns", fields: ["write-in-modes", ["registered"]] },
  { key: "cure-deadline-at", fields: ["cure-deadline", [uint]] },
  ...["auto", "reviewed"].map((value) => ({
    key: "acceptance-" + value,
    fields: ["acceptance", value],
  })),
  { key: "cast-as-intended", fields: ["cast-as-intended", ["draft-check"]] },
  { key: "check", fields: ["check", ["0", "0"]] },
  ...[["second-device"], ["draft-check", "second-device"], ["second-device", "draft-check"]].map(
    (methods) => ({
      key: "unavailableSecondDevice",
      fields: ["cast-as-intended", methods],
      unavailable: true as const,
    }),
  ),
  { key: "unavailableCheckWindow", fields: ["check", [uint, uint]], unavailable: true },
  ...variations.map((value) => ({
    key: "unavailableOpenTally",
    fields: [
      "contest",
      id,
      value,
      uint,
      uint,
      "0",
      "1",
      "dl",
      "open",
      [id],
      ["tw-rows"],
      [],
      ["plurality", []],
      [],
    ] as Pattern[],
    unavailable: true as const,
  })),
  ...["mismatch-threshold", "minimum-group-size"].map((key) => ({
    key,
    fields: [key, uint] as Pattern[],
  })),
  { key: "retention", fields: ["retention", [uint, uint]] },
  { key: "limits", fields: ["limits", [uint, uint, uint, uint, uint]] },
  ...variations.flatMap((value) =>
    [
      { key: "contest", descriptor: [] },
      { key: "contestRegistered", descriptor: [["0", "registered", "0"]] },
    ].map(({ key, descriptor }) => ({
      key: key + "-" + value,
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
        descriptor,
        ["plurality", []],
        [],
      ] as Pattern[],
    })),
  ),
];
type RuleValue = string | Rule;
export interface RuleLine {
  readonly key: string;
  readonly args: readonly string[];
}
export interface RuleList {
  readonly review?: AmendmentReview;
  readonly known: boolean;
  readonly lines: readonly RuleLine[];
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
export function readRules(rows: unknown, signer?: "hybrid" | "webauthn-es256"): RuleList {
  if (!Array.isArray(rows) || rows.length <= ordered.length || rows.length > ordered.length + 256)
    throw Error("presentation");
  let known = true;
  const lines = rows.map((row: unknown, i): RuleLine => {
    if (!isRuleRow(row) || typeof row[0] !== "string") throw Error("presentation");
    if (row[0] === (ordered[i] ?? "contest")) {
      for (const form of forms) {
        const args: string[] = [];
        if (match(form.fields, row, args)) {
          if (form.unavailable) {
            known = false;
            args.push(JSON.stringify(row));
          }
          if (form.mixedCredentials && !signer) known = false;
          if (
            form.key === "credential-types" &&
            !form.mixedCredentials &&
            signer === "webauthn-es256"
          )
            known = false;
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
