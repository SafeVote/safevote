// Witnessed closes and count rows from the retained amendment fixtures.
import { amendedTallyFixture } from "./amended-tally-fixture.ts";
import { closedAmendedFixture, frameAmendedCanvass } from "./closed-amended-fixture.ts";
import { item } from "./helpers.ts";
import { mixedAmendedFixture } from "./mixed-amended-fixture.ts";
import type { WireCase } from "./wire-case.ts";

export function amendedCountCases(): WireCase[] {
  const cases: WireCase[] = [];
  function add(
    kind: "canvass" | "tally",
    pins: { pin: string; election: string },
    examples: [id: string, input: Buffer, refusal?: string][],
  ) {
    for (const [id, input, refusal] of examples) {
      cases.push({
        id: `amended-${kind}-${id}`,
        args: [`verify-amended-${kind}`, "test", pins.pin, pins.election],
        input,
        ...(refusal && { refusal }),
      });
    }
  }

  const c = closedAmendedFixture();
  add("canvass", c, [
    ["selected", c.valid],
    ["accepted", c.accepted],
    ["rejected", c.rejected],
    ["voting-fingerprint", c.wrongVoting, "log.fingerprint"],
    ["canvass-fingerprint", c.wrongCanvass, "log.fingerprint"],
    ["late-ballot", c.late, "close.order"],
    ["wrong-target", c.wrongTarget, "decision.target"],
    ["missing-close", frameAmendedCanvass(c.view, c.bodies.slice(0, -1)), "row.missing"],
    [
      "duplicate-close",
      frameAmendedCanvass(c.view, [...c.bodies, item(c.bodies, 2)]),
      "encoding.shape",
    ],
    ["reversed-bodies", frameAmendedCanvass(c.view, c.bodies.toReversed()), "row.body-digest"],
  ]);

  const t = amendedTallyFixture();
  add("tally", t, [
    ["counted", t.valid],
    ["accepted", t.accepted],
    ["empty-group", t.empty],
    ["wrong-total", t.wrongTotal, "tally.combine"],
    ["missing-close", t.missingClose, "row.missing"],
    ["extra-part", t.extraPart, "tally.group"],
    ["substituted-part", t.substituted, "proof.share"],
    ["stale-shares", t.staleShares, "proof.share"],
    ["wrong-fingerprint", t.wrongFingerprint, "log.fingerprint"],
    ["wrong-note", t.wrongNote, "log.root"],
    ["wrong-body", t.wrongBody, "row.body-digest"],
  ]);

  for (const restored of [false, true]) {
    const mixed = mixedAmendedFixture(restored);
    const scenario = restored ? "restored" : "reordered";
    add("tally", mixed, [
      [scenario, mixed.valid],
      [scenario + "-reverse-count-order", mixed.reversed],
      ...mixed.refusals.map(([label, input, refusal]): [string, Buffer, string] => [
        scenario + "-" + label.replaceAll(" ", "-"),
        input,
        refusal,
      ]),
    ]);
  }
  return cases;
}
