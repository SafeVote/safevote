// Compare the native two-source report with the known histories of independently
// signed elections. Public and private outputs have exact field allowlists.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { runPublicVerifier } from "../clients/typescript/public-input.ts";
import { disputeBranches } from "./dispute-branches.ts";
import { disputeDistricts } from "./dispute-districts.ts";
import { item, parse } from "./helpers.ts";

interface Admission {
  pin: string;
  code: string;
  position: number;
  tracker: Buffer;
  revision: number;
  admission: Buffer;
}
type Source =
  | {
      status: "verified";
      bytes: Buffer;
      history: string;
      ballot: string;
      firstDifference: number | null;
    }
  | { status: "invalid"; bytes: Buffer; reason: string }
  | { status: "unavailable" };
const absent: Source = { status: "unavailable" };
const digest = (data: Buffer) => createHash("sha256").update(data).digest("hex");
function word(n: number) {
  const b = Buffer.alloc(4);
  b.writeUInt32BE(n);
  return b;
}
function frame(b: Buffer) {
  return Buffer.concat([word(b.length), b]);
}
function prefix(a: Admission) {
  return Buffer.concat([word(a.position), a.tracker, word(a.revision), frame(a.admission)]);
}
function signed(
  bytes: Buffer,
  history = "consistent",
  ballot = "counted",
  firstDifference: number | null = null,
): Source {
  return { status: "verified", bytes, history, ballot, firstDifference };
}
function behavior(a: Source, privateMode: boolean) {
  if (a.status === "unavailable") return { status: a.status };
  if (a.status === "invalid") return { status: a.status, reason: a.reason };
  return {
    status: a.status,
    history: a.history,
    ballot: a.ballot,
    ...(privateMode ? { finalSha256: digest(a.bytes), firstDifference: a.firstDifference } : {}),
  };
}
function sourceFrame(a: Source) {
  return a.status === "unavailable" ? Buffer.of(0) : Buffer.concat([Buffer.of(1), frame(a.bytes)]);
}
function run(args: string[], input: Buffer, expectedStatus: number) {
  const r = runPublicVerifier(
    ".lake/build/bin/safevote",
    ["verify-admission-dispute-sources", ...args],
    input,
    4096,
  );
  if (r.error) throw r.error;
  const out = r.stdout.toString();
  assert.equal(r.status, expectedStatus, out + r.stderr.toString());
  assert.equal(r.stderr.toString(), "");
  assert.match(out, /^[^\r\n]+\n$/);
  return out;
}
function report(
  a: Admission,
  first: Source,
  second: Source,
  comparison: "agreed" | "unavailable" | `log.${string}`,
) {
  const sides = [first, second];
  const input = Buffer.concat([prefix(a), ...sides.map(sourceFrame)]);
  const agreement = comparison.startsWith("log.")
    ? { status: "conflict", reason: comparison }
    : { status: comparison };
  for (const privateMode of [false, true]) {
    const expected = {
      definitionPin: a.pin,
      electionCode: a.code,
      sources: sides.map((s) => behavior(s, privateMode)),
      agreement,
      ...(privateMode && sides.some((s) => s.status === "verified")
        ? { admissionSha256: digest(a.admission) }
        : {}),
    };
    const out = run(["test", a.pin, a.code, ...(privateMode ? ["--private"] : [])], input, 0);
    assert.deepEqual(parse(out), expected);
    assert.equal(out.length, JSON.stringify(expected).length + 1);
  }
}

const a = disputeDistricts();
const valid = signed(a.final);
report(a, valid, valid, "agreed");
const renewed = signed(a.districts.freshWitness);
assert.notDeepEqual(a.final, a.districts.freshWitness);
report(a, valid, renewed, "agreed");
// A conflict at the voting-close row itself leaves both pre-close ballot findings equal.
report(a, valid, signed(a.districts.alternateVoting), "log.voting-conflict");
report(a, signed(a.districts.reordered), valid, "log.tally-conflict");
const [, badCount, badCountReason] = item(a.districts.refusals, 0);
const invalid: Source = { status: "invalid", bytes: badCount, reason: badCountReason };
const malformed: Source = { status: "invalid", bytes: Buffer.alloc(0), reason: "invalid-wire" };
report(a, absent, absent, "unavailable");
report(a, invalid, malformed, "unavailable");
report(a, invalid, absent, "unavailable");
report(a, valid, absent, "unavailable");

const args = ["test", a.pin, a.code, "--private"];
function refused(bytes: Buffer, reason: string, params = args) {
  assert.equal(run(params, bytes, 1), "refuse " + reason + "\n");
}
const tail = Buffer.concat([sourceFrame(invalid), sourceFrame(valid)]);
const shared = prefix(a);
const forged = Buffer.from(a.admission);
const note = forged.indexOf(a.note);
assert(note >= 0);
const offset = note + a.note.length - 8;
forged[offset] = forged[offset] === 65 ? 66 : 65;
for (const [bad, reason] of [
  [{ ...a, admission: forged }, "log.signature"],
  [{ ...a, revision: a.revision + 1 }, "row.missing"],
] as const) {
  for (const fields of [tail, Buffer.of(0, 0)])
    refused(Buffer.concat([prefix(bad), fields]), reason);
}
for (const fields of [
  Buffer.alloc(0),
  Buffer.of(0),
  Buffer.of(2, 0),
  Buffer.of(0, 2),
  Buffer.of(0, 0, 0),
  Buffer.of(1, 0, 0, 0),
  Buffer.concat([Buffer.of(0, 1), word(2), Buffer.of(4)]),
])
  refused(Buffer.concat([shared, fields]), "invalid-wire");
refused(Buffer.alloc(43), "invalid-wire");
refused(
  Buffer.concat([prefix({ ...a, admission: Buffer.alloc(0) }), Buffer.of(0, 0)]),
  "invalid-wire",
);
const limit = 16 * 1024 * 1024;
const over = Buffer.concat([Buffer.of(1), word(limit + 1)]);
for (const fields of [over, Buffer.concat([Buffer.of(0), over])])
  refused(Buffer.concat([shared, fields]), "limits.exceeded");
refused(Buffer.concat([shared.subarray(0, 40), word(limit + 1)]), "limits.exceeded");
// At the joint cap all three packet lengths pass framing. The all-zero
// admission then fails its own reader.
const fullFrame = frame(Buffer.alloc(limit));
refused(
  Buffer.concat([
    shared.subarray(0, 40),
    fullFrame,
    Buffer.of(1),
    fullFrame,
    Buffer.of(1),
    fullFrame,
  ]),
  "invalid-wire",
);
refused(Buffer.alloc(3 * limit + 55), "limits.exceeded");
refused(Buffer.alloc(0), "invalid-arguments", ["live", a.pin, a.code]);

const { pins, pair } = await disputeBranches();
const branch = { ...pair, pin: pins.definition, code: pins.election };
const contradiction = signed(pair.fork, "divergent", "slot-conflict", 7);
const wrongElection: Source = { status: "invalid", bytes: a.final, reason: "row.body-digest" };
for (const peer of [absent, wrongElection]) {
  report(branch, contradiction, peer, "unavailable");
  report(branch, peer, contradiction, "unavailable");
}
// Both ordinary finals have verified [2,0] totals. The ballot at the disputed
// slot has the same tracker but a different signature in the second branch.
report(branch, signed(pair.matching), contradiction, "log.voting-conflict");
report(branch, contradiction, signed(pair.matching), "log.voting-conflict");
console.log(
  "Verified independent two-source outcomes, agreement boundaries and exact redaction in both orders.",
);
