// Generate a fresh election with node tests/generate-views.ts --mixed-units.
// Its three base64 lines contain the definition pin, election code and public SVU1.
import assert from "node:assert/strict";
import { decode } from "./reference/cbor.ts";
import { cbor, sha } from "./results-export-fixture.ts";

export function checkMixedUnits(input: Buffer, code: string): void {
  assert.equal(input.toString("ascii", 0, 4), "SVU1");
  let offset = 4;
  function word() {
    const n = input.readUInt32BE(offset);
    offset += 4;
    return n;
  }
  function frame() {
    const size = word();
    const field = input.subarray(offset, offset + size);
    assert.equal(field.length, size);
    offset += size;
    return field;
  }
  assert.deepEqual([word(), word(), word()], [2, 2, 2]);
  // Closed tally, checkpoint, then two independently signed sum rows.
  for (let i = 0; i < 6; i++) frame();
  for (const merged of [0n, 1n]) {
    const unit = sha(
      Buffer.concat([
        Buffer.from("sv2/mix-unit\0"),
        cbor([Buffer.from(code, "hex"), "district-mix", ["city", "library"], merged]),
      ]),
    );
    const [stages, guardians, ballots] = [word(), word(), word()];
    assert.deepEqual([stages, guardians, ballots], [2, 2, 2]);
    for (const kind of [
      "mix-row",
      "mix-row",
      "open-row",
      "open-row",
      "ballots-row",
      "ballots-row",
    ]) {
      const entry = decode({ depth: 16, size: 65535 }, frame());
      assert(entry.ok && Array.isArray(entry.value) && entry.value[0] === kind);
      const projection: unknown = entry.value[5];
      assert(Array.isArray(projection) && projection[0] instanceof Uint8Array);
      assert.deepEqual(Buffer.from(projection[0]), unit);
      frame();
      if (kind !== "ballots-row") {
        assert.equal(word(), 2);
        frame();
        frame();
      }
    }
  }
  for (let i = 0; i < 4; i++) frame();
  assert.equal(offset, input.length);
}
