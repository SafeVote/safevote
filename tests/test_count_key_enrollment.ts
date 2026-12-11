// The same two enrolled record roles appear in the signed definition and
// close. Only index zero under a threshold of one fits this signer profile.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { runPublicVerifier } from "../clients/typescript/public-input.ts";
import { prepareSum } from "../remote/format2/sum.ts";
import { parseDefinitionLines } from "./definition-fixture.ts";
import { item } from "./helpers.ts";

for (const threshold of [1, 2]) {
  const fields = parseDefinitionLines(
    execFileSync(
      process.execPath,
      ["tests/generate-views.ts", "--count-key-roster", String(threshold)],
      { encoding: "utf8" },
    ),
  );
  assert.equal(fields.length, 7);
  const definition = item(fields, 0).toString("hex"),
    election = item(fields, 1).toString("hex");
  const closed = item(fields, 2);
  assert.equal((await prepareSum({ definition, election }, closed)).counted, 1);
  const args = ["check-count-key", "test", definition, election];
  const digests = fields.slice(3).map((key) => createHash("sha256").update(key).digest());
  assert.equal(new Set(digests.map((key) => key.toString("hex"))).size, 4);
  function check(input: Buffer, expected: string, status: number, argv = args) {
    const run = runPublicVerifier(".lake/build/bin/safevote", argv, input);
    assert.ifError(run.error);
    assert.equal(run.signal, null);
    assert.equal(run.stderr.length, 0);
    assert.equal(run.stdout.toString(), expected + "\n");
    assert.equal(run.status, status);
  }
  // In order: canvass record keys 0 and 1, canvass row key 0, witness record key 0.
  for (const [idx, key] of digests.entries()) {
    const accepts = idx === 0 && threshold === 1;
    check(
      Buffer.concat([key, closed]),
      accepts ? '{"check":"enrolled"}' : "refuse row.signature",
      accepts ? 0 : 1,
    );
  }
  const first = item(digests, 0);
  if (threshold === 1) {
    check(first, "refuse invalid-wire", 1);
    check(Buffer.concat([first, closed]), "refuse invalid-arguments", 1, [
      "check-count-key",
      "live",
      definition,
      election,
    ]);
  }
}
console.log(
  "Both signed canvass rosters verified. Count key enrollment accepted only the first record key under threshold one.",
);
