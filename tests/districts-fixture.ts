// One fully signed election with two contests. Each scenario has its own
// final witnessed note, including the intentionally invalid count rows.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { item } from "./helpers.ts";
import { frameElection } from "./tally-fixture.ts";

export function districtsFixture(
  source: string = readFileSync("tests/fixtures/districts.txt", "utf8"),
): {
  pin: string;
  election: string;
  valid: Buffer;
  reordered: Buffer;
  alternateVoting: Buffer;
  freshWitness: Buffer;
  refusals: [string, Buffer, string][];
} {
  const fields = source.trim().split(/\r?\n/);
  assert.equal(fields.length, 75);
  const raw = (index: number) => Buffer.from(item(fields, index), "base64");
  const packet = (checkpoint: number, a: number, b: number, canvass = 37) =>
    frameElection(raw, {
      canvass,
      checkpoint,
      end: [canvass + 1, canvass + 3],
      bodies: [canvass + 2, canvass + 4],
      first: [42],
      second: [43],
      counts: [a, a + 1, b, b + 1],
    });
  return {
    pin: raw(1).toString("hex"),
    election: raw(2).toString("hex"),
    valid: packet(58, 44, 46),
    reordered: packet(59, 48, 50),
    alternateVoting: packet(73, 69, 71, 64),
    freshWitness: packet(74, 44, 46),
    refusals: [
      ["copied group proof", packet(60, 48, 52), "proof.share"],
      ["reversed groups", packet(61, 48, 54), "tally.group"],
      ["stale second fingerprint", packet(62, 44, 48), "log.fingerprint"],
      ["duplicate city omits library", packet(63, 44, 56), "tally.rows"],
    ],
  };
}

const group = (unit: string, totals: number[]) => ({
  cells: [{ unit, category: "voter" }],
  ballots: 1,
  totals,
});

/** Expected final choices from the signed West replacement and East ballot. */
export function districtContestTotals(order: "city-first" | "library-first"): unknown[] {
  const city = { id: "city", unknown: [], groups: [group("ward", [0, 1]), group("annex", [1, 0])] };
  const library = { id: "library", unknown: [], groups: [group("ward", [1, 0])] };
  return order === "city-first" ? [city, library] : [library, city];
}
