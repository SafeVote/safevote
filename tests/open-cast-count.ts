// Finish the same election the voter just used. Every signature is requested
// through a test authority enrolled in that election, then checked by Lean.
import assert from "node:assert/strict";
import { verifyOpenReceipt } from "../clients/typescript/safevote.ts";
import {
  createTestAuthorities,
  type AuthoritySigner,
  type TestAuthorities,
} from "../remote/format2/authorities.ts";
import {
  finishOpenCount,
  openCountPacket,
  readOpenCount,
} from "../remote/format2/open-operator.ts";
import { produceOpenSums } from "../remote/format2/open-sum.ts";
import { rehearseOpenUnit } from "../remote/format2/open-unit.ts";
import type { Operators } from "../remote/format2/operator.ts";
import type { Pins } from "../remote/format2/recording.ts";
import type { SumResult } from "../remote/format2/sum.ts";
import { receiptRequest } from "../ui/receipt/request.ts";
import { savedReceipt } from "../ui/receipt/saved.ts";
import { parse } from "./helpers.ts";
import { openCountPrefix } from "./open-count-prefix.ts";
import { openSumResponse } from "./open-sum-response.ts";
import { readCheckpoint, readNote } from "./reference/log.ts";

function observe(authorities: TestAuthorities, election: string) {
  const calls: string[] = [];
  function signer(id: string, key: AuthoritySigner): AuthoritySigner {
    return {
      publicKey: key.publicKey,
      async sign(kind, message, scope) {
        calls.push(id + " " + kind);
        assert.equal(scope, election);
        return key.sign(kind, message, scope);
      },
    };
  }
  const observed: TestAuthorities = {
    ...authorities,
    east: { ...authorities.east, row: signer("east", authorities.east.row) },
    west: { ...authorities.west, row: signer("west", authorities.west.row) },
    authority: { ...authorities.authority, row: signer("canvass", authorities.authority.row) },
  };
  return { calls, observed };
}

function damageFirstMixChunk(unit: Buffer): Buffer {
  const bad = Buffer.from(unit);
  assert.deepEqual(
    [0, 4, 8].map((i) => bad.readUInt32BE(i)),
    [2, 2, 1],
  );
  let pos = 12;
  // Skip the signed entry and body. Change one ciphertext byte in its first detached chunk.
  for (let i = 0; i < 2; i++) pos += 4 + bad.readUInt32BE(pos);
  assert(bad.readUInt32BE(pos) > 0);
  const length = bad.readUInt32BE(pos + 4);
  assert(length > 0 && pos + 8 + length <= bad.length);
  const last = pos + 7 + length;
  bad.writeUInt8(bad.readUInt8(last) ^ 1, last);
  return bad;
}

function unexpected(): never {
  return assert.fail("invalid count prefix reached final signer");
}

export async function checkOpenCastCount(
  pins: Pins,
  closed: Buffer,
  tally: SumResult,
  authorities: TestAuthorities,
  operators: Operators,
  receiptFile: Buffer,
): Promise<void> {
  const sums = await produceOpenSums(pins, closed, operators, (request) => {
    assert.equal(request.counted, 1);
    assert.equal(request.canvassRoot, tally.canvassRoot);
    return openSumResponse(tally.statements.map((body) => ({ body })));
  });
  assert.equal(sums.length, 1);
  const signing = observe(authorities, pins.election);
  await assert.rejects(
    rehearseOpenUnit({ ...pins, definition: pins.election }, closed, sums, signing.observed),
    {
      message: "row.body-digest",
    },
  );
  await assert.rejects(
    rehearseOpenUnit({ ...pins, election: pins.definition }, closed, sums, signing.observed),
    {
      message: "lock.code",
    },
  );
  assert.deepEqual(signing.calls, []);
  const disabled = observe(createTestAuthorities(), pins.election);
  await assert.rejects(rehearseOpenUnit(pins, closed, sums, disabled.observed), {
    message: "unexpected-role",
  });
  assert.deepEqual(disabled.calls, ["east mix-row"]);
  // The other enrolled guardian can sign a well-formed request, but cannot act as mixer 1.
  const wrong = observe(
    { ...authorities, east: { ...authorities.east, row: authorities.west.row } },
    pins.election,
  );
  await assert.rejects(rehearseOpenUnit(pins, closed, sums, wrong.observed), {
    message: "row.signature",
  });
  assert.deepEqual(wrong.calls, ["east mix-row"]);
  const unit = await rehearseOpenUnit(pins, closed, sums, signing.observed);
  assert.deepEqual(signing.calls, [
    "east mix-row",
    "west mix-row",
    "east open-row",
    "west open-row",
    "canvass ballots-row",
  ]);
  await assert.rejects(
    finishOpenCount(pins, openCountPacket(closed, sums, [damageFirstMixChunk(unit)]), {
      count: unexpected,
      witness: unexpected,
    }),
    { message: "row.body-digest" },
  );
  const prefix = openCountPacket(closed, sums, [unit]);
  const final = await finishOpenCount(pins, prefix, operators);
  assert.deepEqual(readOpenCount(pins, final), {
    counted: 1,
    contests: [{ id: "city", totals: [1, 0], writeIns: [] }],
  });
  const decoded = openCountPrefix(final);
  assert.deepEqual(decoded.closed, closed);
  assert.deepEqual(decoded.units, [unit]);
  const head = readCheckpoint(readNote(decoded.note).text);
  assert.equal(head.size, 17);
  const receipt = savedReceipt(receiptFile);
  assert(receipt);
  assert.deepEqual([receipt.pin, receipt.code], [pins.definition, pins.election]);
  const lookup = receiptRequest(final, receipt);
  assert(lookup.open);
  const reply = await verifyOpenReceipt(
    ".lake/build/bin/safevote",
    "test",
    Buffer.from(receipt.pin, "hex"),
    Buffer.from(receipt.code, "hex"),
    lookup.input,
  );
  assert.deepEqual(parse(Buffer.from(reply).toString()), {
    root: Buffer.from(head.root).toString("hex"),
    size: 17,
    status: "counted",
    unchecked: [],
  });
}
