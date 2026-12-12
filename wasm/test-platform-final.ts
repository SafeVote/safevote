// Replay the final witnessed platform ballot and its private receipt queries in
// an offline browser worker. SV_ENGINE selects the installed browser engine.
import assert from "node:assert/strict";
import { chosenEngine } from "../tests/browser.ts";
import { fieldsOf, parse } from "../tests/helpers.ts";
import { readCheckpoint, readNote } from "../tests/reference/log.ts";
import { witnessedPlatformFinal } from "../tests/test_witnessed_platform.ts";
import { withPublicWorker } from "./test-public-worker.ts";

const { pin, code, tracker, record } = witnessedPlatformFinal();
for (const value of [pin, code, tracker]) assert.equal(value.length, 32);
assert.notDeepEqual(tracker, Buffer.alloc(32));
assert.equal(record.subarray(0, 4).toString(), "SVT1");
// The fifth SVT1 frame holds the final checkpoint. Independently read the
// expected root and size against which every reported receipt is checked.
let offset = 32;
for (let i = 0; i < 4; i++) offset += 4 + record.readUInt32BE(offset);
const checkpoint = readCheckpoint(
  readNote(record.subarray(offset + 4, offset + 4 + record.readUInt32BE(offset))).text,
);
assert.equal(checkpoint.size, 12);
const root = Buffer.from(checkpoint.root).toString("hex");

await withPublicWorker(async (worker) => {
  const replies = await worker.evaluate(
    async (client, input) => {
      const bytes = (key: keyof typeof input) =>
        Uint8Array.from(atob(input[key]), (c) => c.charCodeAt(0));
      const definition = bytes("pin"),
        electionCode = bytes("code"),
        tallyPacket = bytes("record"),
        saved = bytes("tracker");
      const text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
      const receipt = async (track: Uint8Array, revision: number, election: Uint8Array) => {
        const query = new Uint8Array(tallyPacket.length + 36);
        try {
          query.set(track);
          new DataView(query.buffer).setUint32(32, revision);
          query.set(tallyPacket, 36);
          return text.decode(await client.verifyReceiptLookup("test", definition, election, query));
        } finally {
          query.fill(0);
        }
      };
      const otherCode = electionCode.slice();
      otherCode[0] = (otherCode[0] ?? 0) ^ 1;
      return {
        tally: text.decode(await client.verifyTally("test", definition, electionCode, tallyPacket)),
        disposition: text.decode(
          await client.verifyDisposition("test", definition, electionCode, tallyPacket),
        ),
        counted: await receipt(saved, 1, electionCode),
        mismatch: await receipt(saved, 2, electionCode),
        missing: await receipt(new Uint8Array(32), 1, electionCode),
        wrongCode: await receipt(saved, 1, otherCode),
      };
    },
    {
      pin: pin.toString("base64"),
      code: code.toString("base64"),
      tracker: tracker.toString("base64"),
      record: record.toString("base64"),
    },
  );
  const tally = fieldsOf(parse(replies.tally));
  assert.equal(tally["root"], root);
  assert.equal(tally["size"], 12);
  assert.equal(tally["counted"], 1);
  assert.deepEqual(tally["contests"], [
    {
      id: "city",
      unknown: [],
      groups: [{ ballots: 1, cells: [{ category: "voter", unit: "ward" }], totals: [1, 0] }],
    },
  ]);
  assert.deepEqual(parse(replies.disposition), {
    ...tally,
    ballots: [{ position: 8, tracker: tracker.toString("hex"), revision: 1, counted: true }],
  });
  for (const status of ["counted", "mismatch", "missing"] as const)
    assert.deepEqual(parse(replies[status]), { root, size: 12, status, unchecked: [] });
  assert.equal(replies.wrongCode, "refuse lock.code");
  console.log(
    chosenEngine(),
    "verified the mixed platform ballot, final tally, disposition and four receipt queries in an offline worker.",
  );
});
