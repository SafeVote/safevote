// The generator owns synthetic ballots. Only the supervisor owns the private
// checkpoint keys. Replace the placeholder text in the SVD1 inside an SVA1.
import assert from "node:assert/strict";
import { frame } from "../remote/format2/recording.ts";

export function withIndexNote(template: Buffer, note: Uint8Array): Buffer {
  assert.equal(template.subarray(0, 4).toString(), "SVA1");
  const definitionStart = 20;
  const definitionEnd = definitionStart + template.readUInt32BE(16);
  const definition = template.subarray(definitionStart, definitionEnd);
  assert.equal(definition.subarray(0, 4).toString(), "SVD1");
  let position = 20;
  for (let i = 0; i < 3; i++) position += 4 + definition.readUInt32BE(position);
  const next = position + 4 + definition.readUInt32BE(position);
  assert(next <= definition.length && definitionEnd <= template.length);
  const updated = Buffer.concat([
    definition.subarray(0, position),
    frame(note),
    definition.subarray(next),
  ]);
  return Buffer.concat([
    template.subarray(0, 16),
    frame(updated),
    template.subarray(definitionEnd),
  ]);
}
