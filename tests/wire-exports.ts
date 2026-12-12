// Reproduce the complete detached results vectors in tests/WireVectors/Rows.lean.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { frame } from "../remote/format2/recording.ts";
import { decode } from "./reference/cbor.ts";
import { cbor, generated, sha } from "./results-export-fixture.ts";
import type { WireCase } from "./wire-case.ts";

export function exportCases(): WireCase[] {
  const capture = readFileSync("tests/fixtures/results-export.bin");
  const args = [
    "verify-results-export",
    "test",
    capture.subarray(0, 32).toString("hex"),
    capture.subarray(32, 64).toString("hex"),
    generated,
  ];
  const input = capture.subarray(64);
  let offset = 0;
  function nextFrame(): Buffer {
    const size = input.readUInt32BE(offset);
    const start = offset + 4;
    offset = start + size;
    assert(offset <= input.length);
    return input.subarray(start, offset);
  }
  const record = nextFrame();
  const entry = nextFrame();
  const body = Buffer.from(nextFrame());
  assert.equal(offset, input.length);
  const fields = decode({ depth: 16, size: 1 << 20 }, entry);
  assert(fields.ok && typeof fields.value === "object" && !(fields.value instanceof Uint8Array));
  // Hold the signed statement fixed. Rebind the body digest to reach the signature check.
  body.writeUInt8(body.readUInt8(body.length - 1) ^ 1, body.length - 1);
  const rebound = cbor(fields.value.with(4, sha(body)));
  return [
    { id: "export-signed-results", args, input },
    {
      id: "export-changed-time",
      args: args.with(4, "2026-01-02T12:00:01Z"),
      input,
      refusal: "export.mismatch",
    },
    {
      id: "export-canvass-signature",
      args,
      input: Buffer.concat([frame(record), frame(rebound), frame(body)]),
      refusal: "export.signature",
    },
  ];
}
