// A client must return exactly the verified bytes and refuse an unrelated,
// malformed or status-inconsistent subprocess reply.
import assert from "node:assert/strict";
import { openTallyResponse, openTallyShape } from "../../clients/typescript/open-tally-response.ts";

const json = (value: unknown) => Buffer.from(JSON.stringify(value));

export function checkOpenTallyResponse(packet: Buffer): void {
  const shape = openTallyShape(packet);
  const write = { name: "Éva", votes: 1 };
  const contest = { id: "city", totals: [0, 1], writeIns: [write] };
  const report = { counted: 2, contests: [contest] };
  const decode = (value: Buffer) => openTallyResponse(value, shape, "test", 0);
  const valid = json(report);
  assert.equal(decode(valid), valid);
  for (const changed of [
    { ...report, counted: 257 },
    { ...report, contests: [] },
    { ...report, ballots: 2 },
  ])
    assert.throws(() => decode(json(changed)));
  for (const row of [
    { ...contest, id: "" },
    { ...contest, totals: [3] },
    { ...contest, totals: [] },
    { ...contest, totals: Array.from({ length: 2049 }, () => 0) },
    { ...contest, writeIns: null },
  ])
    assert.throws(() => decode(json({ ...report, contests: [row] })));
  for (const row of [
    { name: "", votes: 0 },
    { name: "bad\u0080name", votes: 1 },
    { name: "\ud800", votes: 1 },
    { name: "é".repeat(16385), votes: 1 },
    { name: "Éva", votes: -1 },
    { name: "Éva", votes: 5 },
  ])
    assert.throws(() => decode(json({ ...report, contests: [{ ...contest, writeIns: [row] }] })));
  assert.throws(() => decode(Buffer.concat([valid, Buffer.from("\n")])));
  assert.throws(() => openTallyResponse(valid, shape, "live", 0));
  assert.throws(() => openTallyResponse(valid, shape, "test", 1));
  assert.throws(() => openTallyResponse(valid, openTallyShape(packet.subarray(1)), "test", 0));
  const refusal = Buffer.from("refuse invalid-wire");
  assert.throws(() => decode(refusal));
  assert.equal(openTallyResponse(refusal, undefined, "test", 1), refusal);
}
