// Derive approval bytes from a separately pinned roster and the public keys
// supplied by the devices. No approval field is copied out of the history.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runPublicVerifier } from "../clients/typescript/public-input.ts";
import { createTestAuthorities } from "../remote/format2/authorities.ts";
import { freshTestProposal } from "../remote/format2/enrollment.ts";
import { beginEnrollment } from "../remote/format2/enrollment-proof.ts";
import { frame } from "../remote/format2/recording.ts";
import { parseRoster } from "../remote/format2/roster.ts";
import {
  enrollmentScope,
  provisionTestElection,
  type PublicElection,
  type TestProposal,
} from "../remote/format2/setup.ts";
import { createTestSigner } from "../remote/format2/signing.ts";
import { item } from "./helpers.ts";
import { badWitness } from "./pending-fixture.ts";
import { encode, type Value } from "./reference/cbor.ts";
import { sha256 } from "./reference/log.ts";

const approved = parseRoster(
  readFileSync("examples/sv2/approved-roster.txt"),
  "191b3e7ebbc5f21df726bbfd8429f00b01737656fc82c71fb95f2e559af2c900",
);
const original = approved.registrations.map(({ handle, style }) => ({
  handle: Buffer.from(handle, "hex"),
  style,
}));
const authorities = createTestAuthorities();
const devices = Array.from({ length: 4 }, () => createTestSigner("row"));
const proposal = freshTestProposal();
type Registrations = TestProposal["registrations"];
function cbor(value: Value) {
  const result = encode({ depth: 16, size: 1 << 20 }, value);
  assert(result.ok);
  return Buffer.from(result.bytes);
}
function expected(registrations: Registrations, keys: typeof devices) {
  return registrations.map(({ handle, style }, i) => {
    const credential = cbor(["voter-hybrid", item(keys, i).publicKey, []]);
    const commitment = sha256(
      Buffer.concat([Buffer.from("sv2/reg-commit\0"), cbor([handle, "test"])]),
    );
    return [
      cbor([handle, sha256(credential), style, "ward", "voter", commitment]),
      credential,
    ] as const;
  });
}
async function issue(registrations: Registrations, signers: typeof devices) {
  const variant = { ...proposal, registrations };
  const keys = signers.map((s) => s.publicKey);
  const scope = await enrollmentScope(variant, authorities, keys);
  const round = await beginEnrollment(scope, keys, () => true);
  const roll = await round.complete(
    signers.map((s, i) => s.sign("enrollment", item(round.messages, i))),
  );
  return provisionTestElection(roll, authorities, variant);
}
function run(
  election: PublicElection,
  rows: ReturnType<typeof expected>,
  refusal?: string,
  history = election.history,
  pins = election.pins,
  tail = Buffer.alloc(0),
) {
  const count = Buffer.alloc(4);
  count.writeUInt32BE(rows.length);
  const input = Buffer.concat([
    frame(history),
    count,
    ...rows.flatMap(([leaf, credential]) => [frame(leaf), frame(credential)]),
    tail,
  ]);
  const result = runPublicVerifier(
    ".lake/build/bin/safevote",
    ["check-approved-roster", "test", pins.definition, pins.election],
    input,
    1024,
  );
  if (result.error) throw result.error;
  assert.equal(result.stderr.length, 0);
  assert.equal(
    result.stdout.toString(),
    refusal ? "refuse " + refusal + "\n" : '{"check":"matched"}\n',
  );
  assert.equal(result.status, refusal ? 1 : 0);
}
const approval = expected(original, devices);
const base = await issue(original, devices);
run(base, approval);
run(base, approval.slice(0, 2), "roll.mismatch");
run(base, approval.toReversed(), "roll.mismatch");
const [leaf] = item(approval, 1);
run(base, approval.with(1, [leaf, item(approval, 0)[1]]), "roll.mismatch");
run(base, approval, "lock.code", base.history, { ...base.pins, election: "00".repeat(32) });
run(base, approval, "log.signature", badWitness(base.history));
run(base, approval, "invalid-wire", base.history, base.pins, Buffer.of(0));
// Each variant signs a valid opening with its own correct pins and passes
// against its own roster. Only the independent comparison rejects it.
const quiet = item(original, 1);
for (const [registrations, signers] of [
  [original.with(1, { ...quiet, handle: Buffer.alloc(32, 0x23) }), devices],
  [original.with(1, { ...quiet, style: "east" }), devices],
  [original, devices.with(1, createTestSigner("row"))],
] as const) {
  const variant = await issue(registrations, signers);
  run(variant, expected(registrations, signers));
  run(variant, approval, "roll.mismatch");
}
console.log(
  "Compared all original registrations, including signed substitutions for the quiet voter.",
);
