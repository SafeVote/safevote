// Reordering city options or dropping and reintroducing the original
// contest must preserve library without resurrecting earlier city parts.
// The library is in slot 1 before the change and slot 0 after it.
import assert from "node:assert/strict";
import { runPublicVerifier } from "../clients/typescript/public-input.ts";
import { treeHash } from "./reference/log.ts";
import { fieldsOf, itemsOf, parse } from "./helpers.ts";
import { mixedAmendedFixture } from "./mixed-amended-fixture.ts";

const group = (ballots: number, totals: number[]) => [
  { cells: [{ unit: "ward", category: "voter" }], ballots, totals },
];
const city = { id: "city", unknown: [], groups: group(1, [0, 1]) };
const library = { id: "library", unknown: [], groups: group(2, [1, 1]) };
const root = (entries: Buffer[]) => Buffer.from(treeHash(entries)).toString("hex");

for (const restored of [false, true]) {
  const f = mixedAmendedFixture(restored);
  const extra = restored ? 1 : 0;
  function run(input: Buffer, reason?: string, command = "verify-amended-tally"): string {
    const child = runPublicVerifier(
      ".lake/build/bin/safevote",
      [command, "test", f.pin, f.election],
      input,
      1 << 20,
    );
    if (child.error) throw child.error;
    const text = child.stdout.toString();
    assert.equal(child.status, reason ? 1 : 0, child.stderr.toString() + text);
    assert.match(text, /^[^\r\n]+\n$/);
    return text.slice(0, -1);
  }
  const report = fieldsOf(parse(run(f.canvass, undefined, "verify-amended-canvass")));
  assert.deepEqual(
    itemsOf(report["selected"]).map((x) => {
      const row = fieldsOf(x);
      return [row["position"], row["state"], row["parts"]];
    }),
    [
      [7, 0, ["library"]],
      [9 + extra, 1 + extra, ["library", "city"]],
    ],
  );
  for (const [packet, entries, contests] of [
    [f.valid, f.entries, [library, city]],
    [f.reversed, f.reversedEntries, [city, library]],
  ] as const) {
    assert.deepEqual(parse(run(packet)), {
      root: root(entries),
      size: 14 + extra,
      canvassRoot: root(entries.slice(0, 11 + extra)),
      counted: 2,
      votingUnknown: [],
      canvassUnknown: [],
      contests,
    });
  }
  for (const [label, packet, reason] of f.refusals)
    assert.equal(run(packet, reason), "refuse " + reason, label);
}
console.log(
  "Verified both signed count orders after city option changes and after removal and restoration.",
);
