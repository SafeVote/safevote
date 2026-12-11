// Public signed packets and selectors for the private terminal tests.
import assert from "node:assert/strict";
import { amendedFixture } from "./amended-fixture.ts";
import { amendedTallyFixture } from "./amended-tally-fixture.ts";
import { definitionLines } from "./definition-fixture.ts";
import { disputeDistricts, entryTracker } from "./dispute-districts.ts";
import { item } from "./helpers.ts";

function amended() {
  const fixture = amendedFixture(definitionLines("tests/fixtures/amended-close.txt").slice(0, 64));
  const position = 9;
  return {
    pin: fixture.pin,
    code: fixture.election,
    position,
    revision: 1,
    tracker: entryTracker(item(fixture.view.rules.entries, position)),
    admission: fixture.valid,
    final: amendedTallyFixture().valid,
  };
}

const mode = process.argv[2];
assert(mode === "ordinary" || mode === "amended");
const { pin, code, position, tracker, revision, admission, final } =
  mode === "amended" ? amended() : disputeDistricts();
console.log(
  JSON.stringify({
    pin,
    code,
    position,
    revision,
    tracker: tracker.toString("hex"),
    admission: admission.toString("base64"),
    final: final.toString("base64"),
  }),
);
