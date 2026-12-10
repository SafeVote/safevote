// Signature checks establish who signed a time. They do not enforce a clock window.
import assert from "node:assert/strict";
import {
  MAX_AGREEMENT_REPORT_BYTES,
  parseAgreementReport,
  type Witness,
} from "../clients/typescript/agreement-report-response.ts";
import { runPublicVerifier } from "../clients/typescript/public-input.ts";
import { item } from "./helpers.ts";
import { witnessQuorumsFixture } from "./witness-quorums-fixture.ts";

const f = witnessQuorumsFixture();
const size = Buffer.alloc(4);
size.writeUInt32BE(f.valid.length);
function compare(right: Buffer) {
  const child = runPublicVerifier(
    ".lake/build/bin/safevote",
    ["verify-agreement-report", "test", f.pin, f.election],
    Buffer.concat([size, f.valid, right]),
    MAX_AGREEMENT_REPORT_BYTES + 1,
  );
  if (child.error) throw child.error;
  assert.match(child.stdout.toString(), /^[^\r\n]+\n$/, child.stderr.toString());
  return parseAgreementReport(child.stdout.subarray(0, -1), 11, 11, child.status);
}

function witness(index: number, signedAt: number): Witness {
  const suffix = item(["review", "south", "west"], index);
  return { index, name: Buffer.from("witness.example/" + suffix).toString("hex"), signedAt };
}
const before = [witness(0, 1800000011), witness(1, 1800000012)];
const final = [witness(0, 1800000012), witness(1, 1800000013)];
const third = witness(2, 1800000023);
function check(packet: Buffer, expectedFinal: Witness[], expectedBefore = before) {
  const report = compare(packet);
  assert(!("refusal" in report), JSON.stringify(report));
  assert.equal(report.left.throughCanvass.size, 10);
  assert.equal(report.left.throughCanvass.intakeSignedAt, 1800000010);
  assert.equal(report.left.final.intakeSignedAt, 1800000011);
  assert.deepEqual(report.left.throughCanvass.witnesses, before);
  assert.deepEqual(report.left.final.witnesses, final);
  assert.deepEqual(report.right.throughCanvass, {
    ...report.left.throughCanvass,
    witnesses: expectedBefore,
  });
  assert.deepEqual(report.right.final, { ...report.left.final, witnesses: expectedFinal });
}

check(f.renewed, [witness(1, 1800000022), third], [witness(1, 1800000021), witness(2, 1800000022)]);
check(f.old, [witness(0, 1799990012), witness(1, 1800000013)]);
check(f.future, [witness(0, 1800010012), witness(1, 1800000013)]);
check(f.oldExtra, [witness(0, 1799990012), witness(1, 1800000013), third]);
check(f.unknown, final);
for (const packet of [f.insufficient, f.unknownOnly])
  assert.deepEqual(compare(packet), { refusal: "log.cosignature" });
for (const packet of [f.duplicate, f.invalidExtra])
  assert.deepEqual(compare(packet), { refusal: "log.signature" });
