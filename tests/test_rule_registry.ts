// Exercise the rule projection of the real definition reader and the catalogue
// used before sealing. Variants of the public fixture are pinned definitions,
// not claims that its issuers signed the variants.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readRules } from "../ui/draft/rules.ts";
import { createSession } from "../ui/draft/session.ts";
import { describeRules } from "../ui/i18n/rules.ts";
import { runPublicVerifier } from "../clients/typescript/public-input.ts";
import { definitionFixture, definitionLines } from "./definition-fixture.ts";
import { baselineRules as baseline, measureRule as contest } from "./definition-rule-answers.ts";
import { draftFixture } from "./draft-fixture.ts";
import { decode, encode, type Value } from "./reference/cbor.ts";
import { sha256 } from "./reference/log.ts";
import { item, fieldsOf, parse } from "./helpers.ts";

const limits = { depth: 16, size: 16 << 20 };
function unpack(bytes: Uint8Array): Value {
  const result = decode(limits, bytes);
  assert(result.ok);
  return result.value;
}
function pack(value: Value): Uint8Array {
  const result = encode(limits, value);
  assert(result.ok);
  return result.bytes;
}
function children(value: Value): readonly Value[] {
  assert(Array.isArray(value));
  return value as readonly Value[];
}
function at(value: Value, path: number[]): Value {
  return path.reduce<Value>((node, index) => item(children(node), index), value);
}
function replace(value: Value, [index, ...rest]: readonly number[], next: Value): Value {
  if (index === undefined) return next;
  const fields = children(value);
  return fields.with(index, replace(item(fields, index), rest, next));
}

const original = definitionFixture();
const definition = unpack(original.view.locked);
const cases: { bytes: Uint8Array; pin: Uint8Array; want: Value; label: string }[] = [];
function add(label: string, raw: Value, want: Value, pin?: Uint8Array): void {
  const bytes = pack(raw);
  cases.push({ bytes, pin: pin ?? sha256(bytes), want, label });
}
add("signed fixture definition", definition, baseline, Buffer.from(original.pin, "hex"));
add("different independent pin", definition, "row.body-digest", Buffer.alloc(32));
// §14 chapter 4. West elects three council members. Each voter can mark two
// of the four named candidates. Retain the authority bytes from the source.
const candidates = ["avery", "blair", "casey", "devon"];
const english = (label: string): Value => [["en", label]];
const council = children(at(definition, [8, 0]))
  .with(1, "candidate")
  .with(2, english("City council"))
  .with(4, "n-of-m")
  .with(5, 2n)
  .with(6, 3n)
  .with(
    9,
    candidates.map((id) => [id, "candidate", [id], [], english(id), []]),
  );
const limitedBounds = [1n, 4n, 4n, 1n, 0n];
const limitedRules = baseline
  .with(17, ["limits", limitedBounds])
  .with(19, contest.with(2, "n-of-m").with(3, 2n).with(4, 3n));
let limited = replace(
  definition,
  [7],
  candidates.map((id) => [id, english(id), [], []]),
);
limited = replace(limited, [8, 0], council);
limited = replace(limited, [9, 0, 4, 0, 1], candidates);
limited = replace(limited, [11, 11], limitedBounds);
add(
  "four candidates for three seats, two votes",
  limited,
  limitedRules,
  Buffer.from("0f8ddd53957044ca61e9403950aa04273aae6a9d1842fa543528d4619a778ca0", "hex"),
);
// Minimal nonempty catalog: one district, one style, one measure and one choice.
const minimalBounds = [1n, 1n, 1n, 1n, 0n];
let minimal = replace(definition, [8, 0, 9], [at(definition, [8, 0, 9, 0])]);
minimal = replace(minimal, [9, 0, 4, 0, 1], ["yes"]);
minimal = replace(minimal, [11, 11], minimalBounds);
add(
  "minimal one-option definition",
  minimal,
  baseline.with(17, ["limits", minimalBounds]),
  Buffer.from("bad061bbfa8d58d9e2a79a5fba7eb57d1c9b60115b2aacb420a68861798e9598", "hex"),
);

// A general election mixes candidate races and referendums on one long ballot.
const offices = [
  "governor",
  "senator",
  "representative",
  "treasurer",
  "auditor",
  "attorney-general",
  "mayor",
  "sheriff",
  "clerk",
  "assessor",
  "comptroller",
  "recorder",
];
const measures = [
  "libraries",
  "schools",
  "parks",
  "transit",
  "roads",
  "housing",
  "water",
  "bridges",
  "clinics",
  "trails",
  "sewers",
  "ambulances",
];
const generalContests: Value[] = [];
const generalRules: Value[] = [];
const generalCandidates: Value[] = [];
const generalStyle: Value[] = [];
const baseContest = children(at(definition, [8, 0]));
for (const office of offices) {
  const ids = ["a", "b", "c"].map((suffix) => office + "-" + suffix);
  generalCandidates.push(...ids.map((id) => [id, english(id), [], []]));
  generalContests.push(
    baseContest
      .with(0, office)
      .with(1, "candidate")
      .with(2, english(office))
      .with(6, 1n)
      .with(
        9,
        ids.map((id) => [id, "candidate", [id], [], english(id), []]),
      ),
  );
  generalRules.push(contest.with(1, office).with(4, 1n));
  generalStyle.push([office, ids.toReversed()]);
}
for (const measure of measures) {
  generalContests.push(baseContest.with(0, measure).with(2, english(measure)));
  generalRules.push(contest.with(1, measure));
  generalStyle.push([measure, ["no", "yes"]]);
}
const generalBounds = [24n, 3n, 60n, 1n, 0n];
let general = replace(definition, [4, 2], "general");
general = replace(general, [7], generalCandidates);
general = replace(general, [8], generalContests);
general = replace(general, [9, 0, 4], generalStyle.toReversed());
general = replace(general, [11, 11], generalBounds);
add(
  "24-contest general election",
  general,
  [...baseline.slice(0, 19).with(17, ["limits", generalBounds]), ...generalRules],
  Buffer.from("418e71c542dad010cd961662610eabfa8a6a1835b281c9243837e47cfdebb6e0", "hex"),
);
function accept(path: number[], next: Value, row: number, expected: Value): void {
  add(JSON.stringify(path), replace(definition, path, next), baseline.with(row, expected));
}
for (const kinds of [
  ["voter-hybrid-prf"],
  ["voter-hybrid", "voter-hybrid-prf"],
  ["voter-hybrid-prf", "voter-hybrid"],
]) {
  accept([11, 8], kinds, 6, ["credential-types", kinds]);
}
// Mixed definitions opt into verification of a replacement platform credential.
// The generic draft can display this policy. Sealing requires a named signer.
const mixedKinds = ["voter-hybrid", "webauthn-es256"];
const mixedDefinition = replace(definition, [11, 8], mixedKinds);
const mixedRules = baseline.with(6, ["credential-types", mixedKinds]);
const enrollment = definitionLines("tests/fixtures/webauthn-enrollment.txt");
const markerPrefix = "urn:safevote:ballot-rp:v1:sha256:";
const marker = markerPrefix + item(enrollment, 4).toString("hex");
add(
  "mixed credential policy at the pinned test RP",
  replace(mixedDefinition, [12], [["other", marker]]),
  mixedRules,
);
add("mixed credential policy without an RP marker", mixedDefinition, "definition.registry");
const wrongPolicy = pack([
  "sv2/ballot-rp",
  1n,
  "webauthn-es256",
  "other.example.test",
  "https://other.example.test",
]);
const wrongMarker = markerPrefix + Buffer.from(sha256(wrongPolicy)).toString("hex");
add(
  "mixed credential policy at another RP",
  replace(mixedDefinition, [12], [["other", wrongMarker]]),
  "definition.registry",
);
for (const choice of ["none", "last-counts"]) accept([11, 0], choice, 7, ["replacement", choice]);
accept([11, 2], "reviewed", 9, ["acceptance", "reviewed"]);
const uint64Max = 0xffffffffffffffffn;
for (const seconds of [0n, 30n, uint64Max]) {
  add(
    "declared cure deadline " + seconds,
    replace(definition, [11, 3], [seconds]),
    baseline.with(10, ["cure-deadline", [seconds]]),
  );
}
for (const variation of ["n-of-m", "approval"]) {
  accept([8, 0, 4], variation, 19, [...contest].with(2, variation));
}
accept([4, 5], 25n, 2, ["voting", 10n, 25n]);
accept([11, 6], 4n, 13, ["mismatch-threshold", 4n]);
accept([11, 7], ["registered"], 14, ["write-in-modes", ["registered"]]);
accept([11, 9], 5n, 15, ["minimum-group-size", 5n]);
accept([11, 10], [30n, 30n], 16, ["retention", [30n, 30n]]);
accept([11, 11, 3], 3n, 17, ["limits", [1n, 2n, 2n, 3n, 0n]]);

const witnessFields = definitionLines("tests/fixtures/witness-quorums.txt");
const panel = unpack(item(witnessFields, 2));
accept([10, 3], at(panel, [10, 3]), 4, ["witnesses", 2n, 3n]);
const guardianFields = definitionLines("tests/fixtures/ceremony-three.txt");
accept([10, 5], at(unpack(item(guardianFields, 0)), [10, 5]), 3, ["guardians", 2n, 3n]);
accept([10, 4], [[at(definition, [10, 4, 0, 0]), at(panel, [10, 4, 0, 0])], 2n], 5, [
  "canvass",
  2n,
  2n,
]);

const refused: readonly [number[], Value, string][] = [
  [[1], "sv2-p384-sha512", "class.unsupported"],
  [[1], "unregistered", "suite.unknown"],
  [[2], "live", "definition.invalid"],
  [[4, 5], 10n, "definition.invalid"],
  [[10, 5, 0], 1n, "definition.invalid"],
  [[10, 3, 1], 2n, "definition.invalid"],
  [[10, 4, 1], 0n, "definition.invalid"],
  [[11, 8], ["webauthn-es256"], "definition.registry"],
  [[11, 8], ["voter-hybrid", "voter-hybrid"], "definition.invalid"],
  [[11, 0], "unknown", "definition.invalid"],
  [[11, 1], ["paper"], "class.unsupported"],
  [[11, 2], "unknown", "definition.invalid"],
  [[11, 3], 30n, "class.unsupported"],
  [[11, 3], ["30"], "class.unsupported"],
  [[11, 3], [30n, 30n], "class.unsupported"],
  [[11, 4], ["second-device"], "class.unsupported"],
  [[11, 4], ["mailed-codes"], "class.unsupported"],
  [[11, 4], ["second-device-deniable"], "class.unsupported"],
  [[11, 5], [60n, 1n], "class.unsupported"],
  [[11, 6], "four", "class.unsupported"],
  [[11, 7], ["counter"], "class.unsupported"],
  [[11, 7], ["open"], "class.unsupported"],
  [[11, 9], "five", "class.unsupported"],
  [[11, 10], [19n, 40n], "definition.invalid"],
  [[11, 10], [40n, 30n], "definition.invalid"],
  [[11, 11, 0], 257n, "limits.exceeded"],
  [[11, 12], [Buffer.alloc(32)], "class.unsupported"],
  [[8, 0, 1], "candidate", "definition.invalid"], // zero seats
  [[8, 0, 9, 0, 1], "candidate", "class.unsupported"], // missing candidate reference
  [[8, 0, 4], "rcv", "class.unsupported"],
  [[8, 0, 5], 0n, "definition.invalid"],
  [[8, 0, 6], 1n, "definition.invalid"],
  [[8, 0, 7], 1n, "class.unsupported"],
  [[8, 0, 8], 2n, "class.unsupported"],
  [[8, 0, 9, 0, 1], "list", "class.unsupported"],
  [[8, 0, 9, 0, 1], "list-candidate", "class.unsupported"],
  [[8, 0, 11], "unknown", "definition.registry"],
  [[8, 0, 12], "open", "class.unsupported"],
  [[8, 0, 13], ["city"], "class.unsupported"],
  [[8, 0, 14], ["tw-rows"], "class.unsupported"],
  [[8, 0, 10], [[0n, "registered", 0n]], "definition.invalid"],
  [[8, 0, 15], ["irv", []], "class.unsupported"],
  [[8, 0, 16], [[["city"], "unknown"]], "class.unsupported"],
];
for (const [path, next, code] of refused)
  add(JSON.stringify(path), replace(definition, path, next), code);

// Whole declarations from the draft. The test profile rejects these at its
// definition boundary before an unsupported verifier could be selected.
type Edit = [number[], Value];
const openContest: Edit[] = [
  [[8, 0, 12], "open"],
  [[8, 0, 13], ["city-unit"]],
  [[8, 0, 14], ["tw-rows"]],
];
function declared(label: string, edits: Edit[], reason = "class.unsupported") {
  const raw = edits.reduce((v, [path, next]) => replace(v, path, next), definition);
  add(label, raw, reason);
}
declared("open tally with mix unit and shuffle", openContest);
for (const methods of [
  ["second-device"],
  ["draft-check", "second-device"],
  ["second-device", "draft-check"],
]) {
  declared("second-device fetch policy " + methods.join("/"), [
    [[11, 4], methods],
    [
      [11, 5],
      [60n, 2n],
    ],
  ]);
}
for (const mode of ["counter", "open"]) {
  declared("encrypted write-in slot " + mode, [
    ...openContest.filter(([path]) => mode === "open" || path[2] !== 12),
    [[11, 7], [mode]],
    [[8, 0, 10], [[1n, mode, 16n]]],
    [[11, 11, 2], 3n],
    [[11, 11, 4], 16n],
  ]);
}
declared(
  "a measure cannot contain a filed candidate",
  [
    [[11, 7], ["registered"]],
    [[8, 0, 10], [[0n, "registered", 0n]]],
    [[8, 0, 9, 0, 1], "write-in"],
  ],
  "definition.invalid",
);
declared("ranked contest with open count", [
  ...openContest,
  [[8, 0, 4], "rcv"],
  [[8, 0, 7], 2n],
  [
    [8, 0, 15],
    ["irv", []],
  ],
]);
declared("scored options with a total limit", [
  [[8, 0, 4], "range"],
  [[8, 0, 8], 3n],
  [[8, 0, 5], 4n],
]);

// Schema labels beyond the three executable variations do not select a
// fallback plurality election. Positive baselines for the three are above.
for (const variation of ["majority", "super-majority", "proportional", "other"])
  declared("schema variation " + variation, [[[8, 0, 4], variation]]);
// Freeze the proposed cumulative rule bytes separately from today's refusal.
let cumulative = replace(definition, [8, 0, 4], "cumulative");
cumulative = replace(cumulative, [8, 0, 5], 3n);
cumulative = replace(cumulative, [8, 0, 8], 3n);
add(
  "cumulative contest",
  cumulative,
  "class.unsupported",
  Buffer.from("794a8b23f534e5b62f58956201e8ed5016a890a1edf0f4369dff01b654f5410b", "hex"),
);
const cumulativeRules = baseline.with(19, contest.with(2, "cumulative").with(3, 3n).with(6, 3n));
assert.equal(
  Buffer.from(sha256(pack(cumulativeRules))).toString("hex"),
  "9d194a999ffd123836e67a4d274bb8cca1cd5049e157cd16e0766b30308c3454",
);
declared("Borda contest with open count", [
  ...openContest,
  [[8, 0, 4], "borda"],
  [[8, 0, 7], 2n],
  [
    [8, 0, 15],
    ["borda", []],
  ],
]);

function displayValue(value: Value): unknown {
  if (typeof value === "bigint") return value.toString();
  return Array.isArray(value) ? children(value).map(displayValue) : value;
}
const dir = mkdtempSync(join(tmpdir(), "safevote-rule-registry-"));
try {
  const input = join(dir, "input"),
    output = join(dir, "output");
  writeFileSync(input, pack(cases.map(({ pin, bytes }) => [pin, bytes])));
  execFileSync(
    process.env["LAKE"] ?? "lake",
    ["env", "lean", "--run", "tests/RuleRegistry.lean", input, output],
    { stdio: "inherit" },
  );
  const encoded = readFileSync(output);
  const results = children(unpack(encoded));
  assert.equal(results.length, cases.length);
  // Compare the bytes Lean actually emitted, including the limited-voting
  // rule list independently encoded from §4.13 and retained in full.
  const limitedBytes = Buffer.from(
    readFileSync("tests/fixtures/limited-voting-rules.hex", "utf8").trim(),
    "hex",
  );
  assert.deepEqual(Buffer.from(pack(limitedRules)), limitedBytes);
  assert.deepEqual(encoded, Buffer.from(pack(cases.map(({ want }) => want))));
  const signed = runPublicVerifier(
    ".lake/build/bin/safevote",
    ["verify-definition", "test", original.pin, original.election],
    original.valid,
    1 << 20,
  );
  assert.equal(signed.status, 0, signed.stderr.toString());
  assert.deepEqual(
    fieldsOf(parse(signed.stdout.toString()))["rules"],
    displayValue(item(results, 0)),
  );
  for (const [i, { want, label }] of cases.entries()) {
    const actual = item(results, i);
    assert.deepEqual(actual, want, label);
    if (typeof actual === "string") continue;
    const rules = readRules(displayValue(actual));
    if (want === mixedRules) {
      assert.equal(rules.known, false, label);
      assert.equal(readRules(displayValue(actual), "webauthn-es256").known, true, label);
      const template = fieldsOf(parse(draftFixture().presentation.toString()));
      const presentation = Buffer.from(
        JSON.stringify({ ...template, rules: displayValue(actual) }),
      );
      let prepareCalls = 0;
      const session = createSession({
        present: async () => presentation,
        refresh: async (bytes) => bytes,
        prepare: async () => {
          prepareCalls++;
          assert.fail("Platform drafting reached the ballot signer");
        },
      });
      const opened = await session.send({ type: "start" });
      assert.equal(opened.status, "choosing");
      assert.equal(opened.ballot?.rules.known, false);
      await session.send({ type: "toggle", contest: "city", option: "yes" });
      assert.equal(session.state().ready, false);
      assert.equal((await session.send({ type: "prepare" })).status, "choosing");
      assert.equal(prepareCalls, 0);
      continue;
    }
    assert(rules.known, label);
    // Supported alternate identifiers must select the corresponding explanation.
    const tag = (row: number, field: number) => at(want, [row, field]);
    assert.equal(item(rules.lines, 7).key, "replacement-" + String(tag(7, 1)));
    assert.equal(item(rules.lines, 9).key, "acceptance-" + String(tag(9, 1)));
    assert.equal(item(rules.lines, 19).key, "contest-" + String(tag(19, 2)));
    assert.deepEqual(item(rules.lines, 6).args, tag(6, 1));
    const [deadline] = children(tag(10, 1));
    assert.deepEqual(item(rules.lines, 10), {
      key: deadline === undefined ? "cure-deadline" : "cure-deadline-at",
      args: deadline === undefined ? [] : [String(deadline)],
    });
    for (const locale of ["en", "es"]) {
      const shown = describeRules(rules, locale);
      assert.equal(shown.lines.length, children(want).length);
      assert(
        item(shown.lines, 11).includes(
          locale === "en"
            ? "Checking discards that draft"
            : "La comprobación descarta ese borrador",
        ),
      );
      const deadlineLine = item(shown.lines, 10);
      assert(deadlineLine.includes(locale === "en" ? "disputed ballot" : "papeleta impugnada"));
      if (deadline === uint64Max) {
        assert(
          deadlineLine.includes(
            locale === "en"
              ? "18446744073709551615 Unix seconds"
              : "18446744073709551615 segundos Unix",
          ),
        );
      } else if (typeof deadline === "bigint") {
        assert(deadlineLine.includes("1970") && deadlineLine.includes("UTC"), deadlineLine);
        assert(deadlineLine.includes(deadline === 0n ? ":00:00" : ":00:30"), deadlineLine);
      }
      if (tag(5, 1) === 2n) {
        const canvass = item(shown.lines, 5);
        assert(canvass.includes(locale === "en" ? "One canvass member" : "Un miembro"));
        assert(canvass.includes(locale === "en" ? "2 of 2" : "2 de los 2"));
      }
      for (const [index, line] of shown.lines.entries()) {
        assert(line.trim() && !/[{}]/.test(line), line);
        assert.notEqual(line, item(rules.lines, index).key);
      }
    }
  }
  // A malformed projected deadline cannot enable sealing, even when a future
  // presenter supplies a number outside the signed wire range.
  for (const malformed of ["30", ["00"], ["18446744073709551616"], ["30", "30"]]) {
    const row = ["cure-deadline", malformed];
    const rules = readRules(displayValue(baseline.with(10, row)));
    assert.equal(rules.known, false);
    assert.equal(item(rules.lines, 10).key, "unknown");
    for (const locale of ["en", "es"]) {
      assert(item(describeRules(rules, locale).lines, 10).includes(JSON.stringify(row)));
    }
  }
  // Future values remain visible in their own position and halt sealing.
  for (let i = 0; i < baseline.length; i++) {
    const unknown = [item(children(item(baseline, i)), 0), "future-value"];
    const rules = readRules(displayValue(baseline.with(i, unknown)));
    assert(!rules.known);
    assert.equal(item(rules.lines, i).key, "unknown");
    for (const locale of ["en", "es"]) {
      const line = item(describeRules(rules, locale).lines, i);
      assert(line.includes(JSON.stringify(unknown)));
    }
  }
  console.log(
    "Verified %d pinned definition cases and bilingual fallback for all %d rule rows.",
    cases.length,
    baseline.length,
  );
} finally {
  rmSync(dir, { recursive: true, force: true });
}
