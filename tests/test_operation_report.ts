import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { operationReport } from "../remote/format2/recording.ts";
import { amendedTallyFixture } from "./amended-tally-fixture.ts";
import { districtsFixture } from "./districts-fixture.ts";
import { treeHash } from "./reference/log.ts";
import { tallyFixture } from "./tally-fixture.ts";

// The signed scenarios share the same 11-entry layout through West's
// replacement ballot. Derive the approved head independently of the CLI.
function head(name: string, length = 11) {
  const entries = readFileSync("tests/fixtures/" + name + ".txt", "utf8")
    .trim()
    .split(/\r?\n/)
    .slice(9, 9 + length)
    .map((s) => Buffer.from(s, "base64"));
  return { size: entries.length, root: Buffer.from(treeHash(entries)).toString("hex") };
}

const t = tallyFixture();
const pins = { definition: t.pin, election: t.election };
const approved = head("tally");
const expected = { ...approved };
const packet = Buffer.from(t.valid);
const report = operationReport(pins, expected, packet);
// The check must capture both the approval and the evidence before yielding.
expected.root = "00".repeat(32);
packet.fill(0);
assert.deepEqual(await report, { counted: 2, totals: [1, 1] });
assert.deepEqual(await operationReport(pins, approved, t.empty), { counted: 0, totals: [0, 0] });

for (const prior of [
  head("tally", 10), // a genuine prefix, but earlier than the voting close
  { ...approved, size: approved.size + 1 },
  { ...approved, root: head("districts").root }, // same size, different history
]) {
  await assert.rejects(operationReport(pins, prior, t.valid), /stale-head/);
}
await assert.rejects(
  operationReport({ ...pins, definition: t.election }, approved, t.valid),
  /row\.body-digest/,
);
await assert.rejects(
  operationReport({ ...pins, election: t.pin }, approved, t.valid),
  /lock\.code/,
);
await assert.rejects(operationReport(pins, approved, t.wrongTotal), /tally\.combine/);
await assert.rejects(operationReport(pins, approved, t.wrongRoot), /proof\.share/);
await assert.rejects(
  operationReport(pins, approved, Buffer.alloc(16 * 1024 * 1024 + 1)),
  /limits\.exceeded/,
);

// A valid multi-contest, multi-group result must not silently become a
// two-column summary of whichever row happens to appear first.
const d = districtsFixture();
for (const bytes of [d.valid, d.reordered]) {
  await assert.rejects(
    operationReport({ definition: d.pin, election: d.election }, head("districts"), bytes),
    /class\.unsupported/,
  );
}
// The amended tally verifier accepts this correctly signed reorder. A city
// Yes/No organizer display for the original question cannot summarize it.
const a = amendedTallyFixture();
await assert.rejects(
  operationReport({ definition: a.pin, election: a.election }, approved, a.valid),
  { message: "class.unsupported" },
);
console.log(
  "Organizer totals require the approved pre-close head and a verified single city measure.",
);
