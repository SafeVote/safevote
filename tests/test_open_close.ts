// Exercise the actual open-profile close over admitted, encrypted ballots with
// the fixed election's voting, canvass and witness test keys.
import assert from "node:assert/strict";
import { hash } from "node:crypto";
import { runPublicVerifier } from "../clients/typescript/public-input.ts";
import { closeOpenElection } from "../remote/format2/operator.ts";
import { rehearseOpenSum } from "../remote/format2/sum.ts";
import { frameAdmissions } from "./amended-fixture.ts";
import { item, parse } from "./helpers.ts";
import { fixedOpenCountAuthorities } from "./open-count-authorities.ts";
import { openCountPrefix } from "./open-count-prefix.ts";
import { openCloseSource, openRowFields, precloseNote } from "./open-close-history.ts";
import { readCheckpoint, readNote, treeHash } from "./reference/log.ts";
import { cbor } from "./results-export-fixture.ts";

const a = fixedOpenCountAuthorities();
const { pins, witness } = a;
const original = openCountPrefix(a.original).closed;
const source = openCloseSource(original, witness);
const { before, history, view } = source;
const admissionRoot = "f6af4b7e12cbc50125165aac72a7a831ba2155959bd5e5600a510dc1cb05d908";
assert.equal(Buffer.from(treeHash(before)).toString("hex"), admissionRoot);
function verify(sva: Buffer, refused?: string) {
  const r = runPublicVerifier(
    ".lake/build/bin/safevote",
    ["verify-open-admissions", "test", pins.definition, pins.election],
    sva,
    1 << 20,
  );
  assert.ifError(r.error);
  assert.equal(r.stderr.length, 0);
  assert.equal(r.status, refused ? 1 : 0, r.stdout.toString());
  if (refused) assert.equal(r.stdout.toString(), "refuse " + refused + "\n");
  else
    assert.deepEqual(parse(r.stdout.toString()), {
      size: 11,
      root: admissionRoot,
    });
}
verify(history);

// Replace the final ballot's signature, update the body digest, and ask both
// test witnesses to sign the changed prefix. The ballot signature still fails.
const index = 10;
const [header, key, parts] = item(view.ballots, 2);
const raw = openRowFields(header),
  signature = item(raw, 6);
assert(signature instanceof Uint8Array && signature.length === 3405);
const damaged = cbor(raw.with(6, Buffer.from(signature).fill(0, signature.length - 48)));
const entry = openRowFields(item(before, index));
assert.equal(entry[0], "ballot-header");
const changed = before.with(index, cbor(entry.with(4, hash("sha256", damaged, "buffer"))));
const invalid = frameAdmissions({
  ...view,
  rules: { ...view.rules, entries: changed, note: precloseNote(changed, witness) },
  ballots: view.ballots.with(2, [damaged, key, parts]),
});
verify(invalid, "ballot.signature");
const unexpected = () => assert.fail("invalid admission reached an election signer");
await assert.rejects(
  closeOpenElection(pins, invalid, {
    voting: unexpected,
    canvass: unexpected,
    witness: unexpected,
  }),
  { message: "ballot.signature" },
);

const calls: string[] = [];
const fresh = await closeOpenElection(pins, history, {
  voting(statement) {
    calls.push("voting");
    return a.closeVoting(statement);
  },
  canvass(statement) {
    calls.push("canvass");
    return a.closeCanvass(statement);
  },
  witness(checkpoint) {
    calls.push("witness");
    assert.equal(readCheckpoint(checkpoint).size, 13);
    return witness(checkpoint);
  },
});
assert.deepEqual(calls, ["voting", "canvass", "witness"]);
const after = openCloseSource(fresh, witness);
assert.deepEqual(after.before, before);
assert.deepEqual(after.history, history);
const [voting, canvass] = after.closes.map((row) => openRowFields(row.body));
assert(voting && canvass);
assert.deepEqual(voting.slice(0, 4), ["voting", 11n, treeHash(before), []]);
assert.deepEqual(canvass.slice(0, 4), [
  "canvass",
  12n,
  treeHash([...before, item(after.closes, 0).entry]),
  [],
]);
assert.notDeepEqual(after.note, source.note);
assert.equal(readCheckpoint(readNote(after.note).text).size, 13);
const tally = await rehearseOpenSum(pins, fresh);
assert.equal(tally.counted, 2);
assert.equal(
  tally.canvassRoot,
  Buffer.from(treeHash([...before, item(after.closes, 0).entry])).toString("hex"),
);
assert.equal(tally.statements.length, 1);
const [city, kind, groups] = openRowFields(item(tally.statements, 0));
assert.equal(city, "city");
assert.equal(kind, "sum");
assert(Array.isArray(groups) && groups.length === 1);
const group: unknown = groups[0];
assert(Array.isArray(group));
assert.deepEqual(group[2], [1n, 0n, 1n]);

console.log(
  "Three admitted submissions closed under the voting and canvass authorities. The fresh witnessed close counted two ballots; a re-witnessed invalid ballot signature was refused.",
);
