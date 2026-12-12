// Link a genuine browser assertion's witnessed admission to the signed final tally.
import assert from "node:assert/strict";
import { verifyDisposition, verifyReceiptLookup } from "../clients/typescript/safevote.ts";
import { receiptEvidence } from "../ui/receipt/request.ts";
import { fieldsOf, parse } from "./helpers.ts";
import { treeHash } from "./reference/log.ts";
import { tallyLog } from "./results-export-fixture.ts";

const json = (bytes: Uint8Array) => fieldsOf(parse(Buffer.from(bytes).toString("utf8")));

export async function checkPlatformTally(
  pin: Buffer,
  code: Buffer,
  tracker: Buffer,
  tally: Buffer,
  admission: { size: number; root: string },
): Promise<void> {
  const args = [".lake/build/bin/safevote", "test", pin, code] as const;
  const selector = { tracker: tracker.toString("hex"), revision: 1 };
  const report = json(verifyDisposition(...args, tally));
  assert.equal(report["size"], 12);
  assert.equal(report["counted"], 1);
  assert.deepEqual(report["ballots"], [{ position: 8, ...selector, counted: true }]);
  assert.deepEqual(report["contests"], [
    {
      id: "city",
      unknown: [],
      groups: [{ cells: [{ unit: "ward", category: "voter" }], ballots: 1, totals: [1, 0] }],
    },
  ]);

  // The tracker alone cannot distinguish two assertions on the same statement.
  // Match the authenticated admission checkpoint to the exact final log prefix.
  const { entries } = tallyLog(tally);
  assert.equal(admission.size, 9);
  assert.equal(
    Buffer.from(treeHash(entries.slice(0, admission.size))).toString("hex"),
    admission.root,
  );
  assert.deepEqual(json(await verifyReceiptLookup(...args, receiptEvidence(tally, selector))), {
    status: "counted",
    root: report["root"],
    size: 12,
    unchecked: [],
  });
}
