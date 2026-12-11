// Local public examples only. Pack the checked-in synthetic signed records
// without changing election signatures. Only the signed-delivery example
// creates two temporary source keys and fresh challenges.
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { amendedTallyFixture } from "../tests/amended-tally-fixture.ts";
import { districtsFixture } from "../tests/districts-fixture.ts";
import { witnessQuorumsFixture } from "../tests/witness-quorums-fixture.ts";
import { clockPolicy, signedReview } from "../tests/review-fixture.ts";

mkdirSync("build", { recursive: true });
const directory = mkdtempSync("build/comparison-");
const districts = districtsFixture();
const amended = amendedTallyFixture();

function example(
  family: "svt" | "svx",
  fixture: { pin: string; election: string; valid: Buffer },
  alternatives: Record<string, Buffer>,
  subfolder: string = family,
) {
  const folder = join(directory, subfolder);
  mkdirSync(folder);
  const save = (file: string, value: string | Buffer) =>
    writeFileSync(join(folder, file), value, { flag: "wx" });
  save(
    "pins.json",
    JSON.stringify(
      { mode: "test", definitionPin: fixture.pin, electionCode: fixture.election },
      null,
      2,
    ) + "\n",
  );
  save("original." + family, fixture.valid);
  const length = Buffer.alloc(4);
  length.writeUInt32BE(fixture.valid.byteLength);
  const command = family === "svt" ? "verify-agreement-report" : "verify-amended-agreement-report";
  for (const [name, right] of Object.entries(alternatives)) {
    save(name + "." + family, right);
    const pair = name + ".pair";
    save(pair, Buffer.concat([length, fixture.valid, right]));
    console.log(
      `.lake/build/bin/safevote ${command} test ${fixture.pin} ${fixture.election} < ${join(folder, pair)}`,
    );
  }
  return folder;
}

console.log("Synthetic test data only. Each pair starts with its original packet.");
example("svt", districts, {
  renewed: districts.freshWitness,
  "different-count-order": districts.reordered,
});
example("svx", amended, {
  "same-record": amended.valid,
  "different-decision": amended.accepted,
  "wrong-total": amended.wrongTotal,
});

const quorum = witnessQuorumsFixture();
const folder = example("svt", quorum, { "two-quorums": quorum.renewed }, "quorum");
for (const skew of [0, 1]) {
  const policy = clockPolicy(false, 1800000022, 10, skew);
  console.log(
    `.lake/build/bin/safevote verify-review test ${quorum.pin} ${quorum.election} ${policy.toString("hex")} < ${join(folder, "two-quorums.pair")}`,
  );
}

// The request is a reviewer input. Each delivery contains a separately signed
// copy of a completed election. No fixture key is written to disk.
const deliveries = signedReview(quorum, false, quorum.renewed);
writeFileSync(join(folder, "request.svr"), deliveries.policy, { flag: "wx" });
writeFileSync(join(folder, "first.svs"), deliveries.left, { flag: "wx" });
writeFileSync(join(folder, "second.svs"), deliveries.right, { flag: "wx" });
