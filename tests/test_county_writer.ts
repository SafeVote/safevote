import assert from "node:assert/strict";
import { mkdtemp, readFile, readdir, rm, truncate, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { writeCountyHistory } from "./county-writer.ts";
import { frameTally } from "./tally-fixture.ts";

const bytes = (value: number) => Buffer.from([value]);

const dir = await mkdtemp(join(tmpdir(), "safevote-county-writer-"));
try {
  const ballotsFile = join(dir, "ballots");
  const parts: [Buffer, Buffer, Buffer[]][] = [
    [Buffer.alloc(65_530, 42), bytes(1), [bytes(2)]],
    [bytes(3), bytes(4), [bytes(5)]],
  ];
  const x = {
    definition: bytes(0),
    note: bytes(1),
    lock: bytes(2),
    head: bytes(3),
    entries: Array.from({ length: 11 }, (_, i) => bytes(i + 4)),
    ceremony: Array.from({ length: 6 }, (_, i) => bytes(i + 15)),
    roll: [
      { leaf: bytes(21), credential: bytes(1) },
      { leaf: bytes(22), credential: bytes(4) },
    ],
    ballotsFile,
    bodies: [bytes(23), bytes(24)] as [Buffer, Buffer],
  };
  const packet = (ballots: typeof parts) =>
    frameTally({
      ...x,
      canvass: x.note,
      checkpoint: x.note,
      roll: x.roll.map(({ leaf, credential }) => [leaf, credential]),
      changes: [],
      ballots,
      counts: [],
    });
  const expected = packet(parts);
  const bodiesLength = x.bodies.reduce((sum, body) => sum + 4 + body.length, 0);
  const spool = expected.subarray(packet([]).length - bodiesLength, expected.length - bodiesLength);
  await writeFile(ballotsFile, spool);
  await writeCountyHistory(dir, x);
  const output = join(dir, "history.svt");
  assert.deepEqual(await readFile(output), expected);

  const badCount = Buffer.from(spool);
  badCount.writeUInt32BE(2, 65_539);
  for (const bad of [spool.subarray(0, -1), Buffer.concat([spool, bytes(0)]), badCount]) {
    await writeFile(ballotsFile, bad);
    await assert.rejects(writeCountyHistory(dir, x));
  }
  await truncate(ballotsFile, 769 * 1024 * 1024);
  await assert.rejects(writeCountyHistory(dir, x), /county payload budget/);
  const firstVoter = x.roll[0];
  assert(firstVoter);
  await assert.rejects(
    writeCountyHistory(dir, { ...x, roll: Array.from({ length: 48_899 }, () => firstVoter) }),
    /county voter count/,
  );
  assert.deepEqual(await readFile(output), expected);
  assert.deepEqual((await readdir(dir)).toSorted(), ["ballots", "history.svt"]);
  // Exercise the full number of rows with tiny opaque framing payloads.
  const county = 48_898;
  const ballot = Buffer.alloc(16);
  ballot.writeUInt32BE(1, 8);
  await writeFile(ballotsFile, Buffer.alloc(ballot.length * county, ballot));
  await writeCountyHistory(dir, {
    ...x,
    roll: Array.from({ length: county }, () => firstVoter),
    entries: Array.from({ length: county + 9 }, () => x.note),
  });
  const full = await readFile(output);
  assert.equal(full.readUInt32BE(4), county + 9);
  assert.equal(full.readUInt32BE(12), county);
  assert.equal(full.readUInt32BE(20), county);
  console.log(
    "County SVT1 matches frameTally across stream chunks and preserves the prior record on refusal.",
  );
} finally {
  await rm(dir, { recursive: true, force: true });
}
