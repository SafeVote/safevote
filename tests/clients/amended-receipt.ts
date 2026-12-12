// Write once so all clients receive identical signed records, selectors, pins and oracle bytes.
import assert from "node:assert/strict";
import { closeSync, mkdirSync, openSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { isAmendedReceipt } from "../../clients/typescript/amended-receipt-response.ts";
import { receiptRequest } from "../../ui/receipt/request.ts";
import { amendedTallyFixture, amendedTicket } from "../amended-tally-fixture.ts";

const directory = process.argv[2];
if (!directory) throw Error("Pass the output directory.");
const tally = amendedTallyFixture();
const latest = amendedTicket(tally, 12);
const earlier = amendedTicket(tally, 9);

for (const [name, saved, record, expected] of [
  ["selected", latest, tally.valid, ["city"]],
  ["selected-empty", earlier, tally.valid, []],
  ["excluded", latest, tally.empty, []],
  ["missing", { ...latest, tracker: "0".repeat(64) }, tally.valid, []],
  ["mismatch", { ...latest, revision: 1 }, tally.valid, []],
  ["wrong-total", latest, tally.wrongTotal, "tally.combine"],
  ["wrong-pin", { ...latest, pin: "0".repeat(64) }, tally.valid, "row.body-digest"],
  ["wrong-code", { ...latest, code: tally.pin }, tally.valid, "lock.code"],
  ["bad-revision", { ...latest, revision: 0 }, tally.valid, "invalid-wire"],
] as const) {
  // The UI rejects revision zero before the verifier runs. Corrupt the
  // four-byte revision only after encoding a valid selector so each binding
  // still has to handle the same malformed wire input.
  const { input } = receiptRequest(record, name === "bad-revision" ? latest : saved);
  if (name === "bad-revision") {
    assert.throws(() => receiptRequest(record, saved), { message: "invalid-receipt-selector" });
    new DataView(input.buffer, input.byteOffset, input.byteLength).setUint32(32, saved.revision);
  }
  const folder = join(directory, name);
  mkdirSync(folder);
  const evidence = join(folder, "evidence.bin");
  writeFileSync(evidence, input, { mode: 0o600 });
  const fd = openSync(evidence, "r");
  let result;
  try {
    result = spawnSync(
      ".lake/build/bin/safevote",
      ["verify-amended-receipt", "test", saved.pin, saved.code],
      { stdio: [fd, "pipe", "pipe"] },
    );
  } finally {
    closeSync(fd);
  }
  const { stdout, stderr, status, error } = result;
  if (error) throw error;
  assert.equal(stderr.length, 0);
  assert.equal(stdout.at(-1), 10);
  const reply = stdout.subarray(0, -1);
  if (typeof expected === "string") {
    assert.equal(status, 1);
    assert.equal(reply.toString(), "refuse " + expected);
  } else {
    assert.equal(status, 0);
    const report: unknown = JSON.parse(reply.toString());
    assert(isAmendedReceipt(report));
    assert.equal(report.status, name);
    assert.deepEqual(report.parts, expected);
  }
  for (const [file, bytes] of Object.entries({
    definition: Buffer.from(saved.pin, "hex"),
    election: Buffer.from(saved.code, "hex"),
    reply,
  }))
    writeFileSync(join(folder, file + ".bin"), bytes);
}
