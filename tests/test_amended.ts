// The fixture includes two voters, one silent registration, two signed rule
// changes and one credential reissue. These are admissions, not final votes.
import assert from "node:assert/strict";
import { runPublicVerifier } from "../clients/typescript/public-input.ts";
import { decode } from "./reference/cbor.ts";
import { treeHash } from "./reference/log.ts";
import { amendedFixture, frameAdmissions } from "./amended-fixture.ts";
import { item, parse } from "./helpers.ts";

const f = amendedFixture();
const { pin, election, view, valid } = f;
const pins = ["test", pin, election];
function run(input: Buffer, reason?: string, args = pins): string {
  const result = runPublicVerifier(
    ".lake/build/bin/safevote",
    ["verify-admissions", ...args],
    input,
    1 << 20,
  );
  if (result.error) throw result.error;
  const text = result.stdout.toString();
  assert.equal(result.status, reason ? 1 : 0, result.stderr.toString() + text);
  assert.match(text, /^[^\r\n]+\n$/);
  if (reason) assert.equal(text, "refuse " + reason + "\n");
  return text.slice(0, -1);
}
function ballot(position: number, state: number, revision: number, parts: string[]) {
  const decoded = decode({ depth: 16, size: 65536 }, item(view.rules.entries, position));
  assert(decoded.ok && Array.isArray(decoded.value));
  const tracker: unknown = decoded.value[3];
  assert(tracker instanceof Uint8Array && tracker.length === 32);
  return { position, state, revision, tracker: Buffer.from(tracker).toString("hex"), parts };
}
const west = ballot(7, 0, 1, ["city"]);
const east = ballot(9, 1, 1, ["city"]);
const voided = [
  { ...west, parts: [] },
  { ...east, parts: [] },
];
// A title correction leaves the earlier mark intact. Reordering the two
// options voids both earlier parts. A subsequent ballot uses the new order.
const expected = [
  [0, 0, [west]],
  [1, 0, [west]],
  [1, 0, [west, east]],
  [2, 0, voided],
  [2, 1, voided],
  [2, 1, [...voided, ballot(12, 2, 2, ["city"])]],
] as const;
const packets = [...f.prefixes, valid];
assert.equal(packets.length, expected.length);
for (const [i, [state, replacements, ballots]] of expected.entries()) {
  const size = i + 8;
  const root = Buffer.from(treeHash(view.rules.entries.slice(0, size))).toString("hex");
  assert.deepEqual(parse(run(item(packets, i))), {
    root,
    size,
    state,
    registrations: 3,
    replacements,
    ballots,
  });
}
// Each alternate carries its own signed root, header or replacement and proof.
run(f.stale, "ballot.state");
run(f.retired, "ballot.credential");
run(f.skipped, "ballot.revision");
run(f.wrongRoll, "amend.credential");
run(f.early, "ballot.credential");
run(frameAdmissions({ ...view, replacements: [] }), "row.missing");
run(
  frameAdmissions({ ...view, replacements: [...view.replacements, ...view.replacements] }),
  "encoding.shape",
);
run(frameAdmissions({ ...view, ballots: view.ballots.slice(0, -1) }), "row.missing");
run(
  frameAdmissions({ ...view, rules: { ...view.rules, changes: view.rules.changes.toReversed() } }),
  "row.body-digest",
);
// Earlier parts must still verify even though both were subsequently voided.
const [header, key] = item(view.ballots, 0);
run(
  frameAdmissions({
    ...view,
    ballots: view.ballots.with(0, [header, key, item(view.ballots, 1)[2]]),
  }),
  "ballot.part",
);
run(valid, "definition.invalid", ["live", pin, election]);
run(valid, "row.body-digest", ["test", election, election]);
run(valid, "lock.code", ["test", pin, pin]);
run(valid.subarray(0, -1), "invalid-wire");
run(Buffer.concat([valid, Buffer.of(0)]), "invalid-wire");
run(Buffer.alloc(16 * 1024 * 1024 + 1), "limits.exceeded");
for (const [offset, limit] of [
  [4, 64],
  [8, 256],
  [12, 256],
] as const) {
  const over = Buffer.from(valid);
  over.writeUInt32BE(limit + 1, offset);
  run(over, "limits.exceeded");
}
console.log(
  "Verified all six witnessed admission prefixes, including part survival and credential reissue.",
);
