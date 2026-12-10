// One fully signed election with two contests. Each scenario has its own
// final witnessed note, including the intentionally invalid count rows.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { item } from "./helpers.ts";
import { frameElection } from "./tally-fixture.ts";

export function districtsFixture(): {
  pin: string;
  election: string;
  valid: Buffer;
  reordered: Buffer;
  refusals: [string, Buffer, string][];
} {
  const fields = readFileSync("tests/fixtures/districts.txt", "utf8").trim().split(/\r?\n/);
  assert.equal(fields.length, 64);
  const raw = (index: number) => Buffer.from(item(fields, index), "base64");
  const packet = (checkpoint: number, a: number, b: number) =>
    frameElection(raw, {
      canvass: 37,
      checkpoint,
      end: [38, 40],
      bodies: [39, 41],
      first: [42],
      second: [43],
      counts: [a, a + 1, b, b + 1],
    });
  return {
    pin: raw(1).toString("hex"),
    election: raw(2).toString("hex"),
    valid: packet(58, 44, 46),
    reordered: packet(59, 48, 50),
    refusals: [
      ["copied group proof", packet(60, 48, 52), "proof.share"],
      ["reversed groups", packet(61, 48, 54), "tally.group"],
      ["stale second fingerprint", packet(62, 44, 48), "log.fingerprint"],
      ["duplicate city omits library", packet(63, 44, 56), "tally.rows"],
    ],
  };
}
