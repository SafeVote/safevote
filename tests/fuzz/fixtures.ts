// Fixed native regressions run independently of the random edit schedule.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { sampleDirectory, type Base } from "./corpus.ts";
import { ticketFor } from "./forge.ts";
import { runLean, type Input } from "./oracle.ts";
import { fieldsOf, parsed } from "./read.ts";
import { listAt, parseRow, serialize } from "./wire.ts";

const read = (name: string) => readFileSync(join(sampleDirectory, name), "utf8");

export async function checkFixtures(single: Base, timeout: number): Promise<void> {
  const expected = fieldsOf(parsed(read("expected.json")));
  const counted = read("counted.json").trimEnd();
  const superseded = read("superseded.json").trimEnd();
  const record = read("record.ndjson");
  const sample: Input = {
    pin: read("fingerprint.txt").trim(),
    record: Buffer.from(record),
    ticket: null,
  };
  const reject = async (input: Input, code: string) =>
    assert.deepEqual(await runLean(input, timeout), { verdict: "reject", code });
  for (const [ticket, receipt] of [
    [null, "not-requested"],
    [counted, "counted"],
    [superseded, "superseded"],
  ] as const) {
    assert.deepEqual(await runLean({ ...sample, ticket }, timeout), {
      verdict: "accept",
      summary: { ...expected, receipt },
    });
  }

  const rows = record.trimEnd().split("\n");
  const tally = parseRow(rows.pop() ?? "");
  const totals = listAt(tally, 2);
  assert(totals && totals[0] === "0");
  totals[0] = "2";
  const edited = Buffer.from([...rows, serialize(tally), ""].join("\n"));
  await reject({ ...sample, record: edited, ticket: counted }, "wrong-total");
  await reject({ ...sample, record: sample.record.subarray(0, -1) }, "truncated-record");
  await reject({ ...sample, record: Buffer.alloc(0) }, "empty-record");
  await reject({ ...sample, record: Buffer.from("[0]\n") }, "invalid-wire");

  // The first line is valid. At the second line's size limit, distinguish a
  // complete invalid row, EOF without LF and one extra byte of data.
  const header = sample.record.subarray(0, sample.record.indexOf(10) + 1);
  const limit = Buffer.alloc(1 << 20);
  for (const [tail, code] of [
    ["\n", "invalid-wire"],
    ["", "truncated-record"],
    ["x", "request-limit"],
  ] as const)
    await reject({ ...sample, record: Buffer.concat([header, limit, Buffer.from(tail)]) }, code);

  // The synthetic intake can sign conflicting receipts without changing the
  // public history. An invalid signature must still fail verification.
  assert(single.inside && single.summary.admissions === 1);
  const { intake } = single.inside.secrets;
  const generated = {
    pin: single.pin,
    record: Buffer.from(single.rows.join("\n") + "\n"),
    ticket: null,
  };
  for (const [slot, receipt] of ["slot-conflict", "outside-close"].entries()) {
    const ticket = serialize(await ticketFor(single.pin, slot, 0, "02".repeat(32), intake));
    assert.deepEqual(await runLean({ ...generated, ticket }, timeout), {
      verdict: "accept",
      summary: { check: "verified-recount", ...single.summary, receipt },
    });
    if (slot === 0) {
      const forged = ticket.replace(/.(?="\]$)/, (digit) => (digit === "0" ? "1" : "0"));
      assert.notEqual(forged, ticket);
      await reject({ ...generated, ticket: forged }, "invalid-receipt");
    }
  }
  await reject({ ...generated, pin: sample.pin }, "election-pin-mismatch");
  await reject({ ...generated, ticket: counted }, "invalid-receipt");
}
