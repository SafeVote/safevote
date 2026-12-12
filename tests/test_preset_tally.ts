// Each close is signed over the fingerprint byte stream for its own branch.
import assert from "node:assert/strict";
import { frame } from "../remote/format2/recording.ts";
import { treeHash } from "./reference/log.ts";
import { tallyLog } from "./results-export-fixture.ts";
import { fixture, run } from "./preset-fixture.ts";

const good = fixture("tally", "good");
const { entries, checkpoint } = tallyLog(good.record);
assert.equal(entries.length, 11);
// Eight entries precede the voting close, nine precede the canvass close.
assert.deepEqual(run(good.args, good.packet), {
  size: 11,
  root: Buffer.from(checkpoint.root).toString("hex"),
  canvassRoot: Buffer.from(treeHash(entries.slice(0, 9))).toString("hex"),
  counted: 1,
  votingUnknown: [],
  canvassUnknown: [],
  contests: [
    {
      id: "city",
      unknown: [],
      groups: [{ cells: [{ unit: "ward", category: "voter" }], ballots: 1, totals: [1, 0] }],
    },
  ],
  preset: {
    digest: good.digest,
    name: "town-rules",
    jurisdiction: "Example town",
    openFields: ["retention"],
  },
});
for (const [kind, reason] of [
  ["omitted", "log.fingerprint"],
  ["misordered", "log.fingerprint"],
  ["fixed", "definition.preset"],
] as const) {
  const f = fixture("tally", kind);
  assert.equal(f.digest, good.digest);
  run(f.args, f.packet, reason);
}
run(good.ordinary, good.record, "class.unsupported");
run(good.args.with(4, "00".repeat(32)), good.packet, "row.body-digest");
const changed = Buffer.from(good.preset);
changed[changed.length - 1] = changed.readUInt8(changed.length - 1) ^ 1;
run(good.args, Buffer.concat([frame(changed), good.record]), "row.body-digest");
run(good.args, Buffer.concat([good.packet, Buffer.from([0])]), "invalid-wire");
console.log(
  "Verified the preset-bound count and signed close fingerprints, including the preset body's position.",
);
