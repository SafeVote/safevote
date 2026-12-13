// Capture a fresh public signed election with:
// node tests/generate-views.ts --open-unit-report-faults > tests/fixtures/open-report-faults.br
// node tests/generate-views.ts --open-unit-repeat-mixer > tests/fixtures/open-repeat-mixer.br
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { brotliDecompressSync } from "node:zlib";
import { item } from "./helpers.ts";
import { decode } from "./reference/cbor.ts";
import type { WireCase } from "./wire-case.ts";

// Assign the last signed mixing stage to the openings section. Both sections use
// the same framing. Every log entry stays at its original witnessed position.
function shortenedChain(good: Buffer): Buffer {
  const packet = Buffer.from(good);
  assert.equal(packet.toString("ascii", 0, 4), "SVU1");
  assert.equal(packet.readUInt32BE(4), 1); // One sum count before the unit.
  let offset = 16;
  for (let i = 0; i < 4; i++) offset += 4 + packet.readUInt32BE(offset);
  assert.equal(packet.readUInt32BE(offset), 2);
  assert.equal(packet.readUInt32BE(offset + 4), 2);
  packet.writeUInt32BE(1, offset);
  packet.writeUInt32BE(3, offset + 4);
  return packet;
}

function archived(name: string): Buffer {
  return brotliDecompressSync(readFileSync("tests/fixtures/" + name), { maxOutputLength: 4 << 20 });
}

function readCapture(capture: Buffer, count: number): { args: string[]; packets: Buffer[] } {
  const fields = decode({ size: 4 << 20, depth: 1 }, capture);
  assert(fields.ok && typeof fields.value === "object" && !(fields.value instanceof Uint8Array));
  assert.equal(fields.value.length, 2 + count);
  const parts = fields.value.map((field) => {
    assert(field instanceof Uint8Array);
    return Buffer.from(field);
  });
  assert.equal(item(parts, 0).length, 32);
  assert.equal(item(parts, 1).length, 32);
  const args = [
    "verify-open-tally",
    "test",
    item(parts, 0).toString("hex"),
    item(parts, 1).toString("hex"),
  ];
  return { args, packets: parts.slice(2) };
}

export function openFaultCases(
  reports: Buffer = archived("open-report-faults.br"),
  repeated: Buffer = archived("open-repeat-mixer.br"),
): WireCase[] {
  const { args, packets } = readCapture(reports, 3);
  const good = item(packets, 0);
  const mixers = readCapture(repeated, 2);
  return [
    { id: "open-fault-signed", args, input: good },
    { id: "open-fault-short-mix", args, input: shortenedChain(good), refusal: "tally.mixers" },
    { id: "open-fault-other-audit-id", args, input: item(packets, 1), refusal: "tally.audit-id" },
    { id: "open-fault-incorrect-marks", args, input: item(packets, 2), refusal: "tally.opened" },
    { id: "open-fault-distinct-mixers", args: mixers.args, input: item(mixers.packets, 0) },
    {
      id: "open-fault-repeat-mixer",
      args: mixers.args,
      input: item(mixers.packets, 1),
      refusal: "tally.mixers",
    },
  ];
}
