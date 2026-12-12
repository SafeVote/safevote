// One full input per named command. All bytes are reconstructed from the
// public test fixtures. The expected refusal comes from the case author.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { runPublicVerifier } from "../clients/typescript/public-input.ts";
import { admissionsCases } from "./wire-admissions.ts";
import { amendedCountCases } from "./wire-amended-counts.ts";
import { definitionCases } from "./wire-definitions.ts";
import { exportCases } from "./wire-exports.ts";
import { policyCases } from "./wire-policy.ts";
import { chapterTwoCases } from "./test_chapter_two.ts";
import { encodingCases } from "./wire-encoding.ts";
import { ballotCases } from "./wire-ballots.ts";
import { ceremonyCases } from "./wire-ceremony.ts";
import { logCases } from "./wire-log.ts";
import { openFaultCases } from "./wire-open-faults.ts";
import { historyCases } from "./wire-history.ts";
import { proofCases } from "./wire-proofs.ts";
import { parameterCases } from "./wire-parameters.ts";
import type { WireCase } from "./wire-case.ts";
import { fieldsOf, itemsOf, parse } from "./helpers.ts";

const revision = "83b482e39b005483df47ef51a71480bee92d5c923cb972ed235aaa55f4d2e211";
const manifest = "tests/fixtures/wire-replays.json";
const hash = (value: Buffer) => createHash("sha256").update(value).digest("hex");

function replay({ id, args, input, refusal }: WireCase) {
  const result = runPublicVerifier(".lake/build/bin/safevote", args, input, 16 << 20);
  if (result.error) throw result.error;
  assert.equal(result.stderr.length, 0, id + " " + result.stderr.toString());
  assert.equal(
    result.status,
    refusal === undefined ? 0 : 1,
    id + " " + result.stdout.subarray(0, 120).toString(),
  );
  assert(result.stdout.length > 0, id);
  if (refusal !== undefined)
    assert.deepEqual(result.stdout, Buffer.from("refuse " + refusal + "\n"), id);
  return {
    id,
    args,
    bytes: input.length,
    sha256: hash(input),
    replySha256: hash(result.stdout),
    ...(refusal !== undefined && { refusal }),
  };
}

const flags = process.argv.slice(2);
const emit = flags.length === 2 && flags[0] === "--emit";
const write = flags.length === 1 && flags[0] === "--write";
assert(
  emit || write || flags.length === 0,
  "Usage: node tests/test_wire_replays.ts [--emit ID | --write]",
);
const cases = [
  definitionCases(),
  admissionsCases(),
  amendedCountCases(),
  exportCases(),
  policyCases(),
  encodingCases(),
  chapterTwoCases(),
  ballotCases(),
  ceremonyCases(),
  logCases(),
  openFaultCases(),
  historyCases(),
  proofCases(),
  parameterCases(),
].flat();
assert.equal(new Set(cases.map(({ id }) => id)).size, cases.length, "duplicate replay ID");
for (const { id, args, input } of cases) {
  assert.match(id, /^[a-z0-9]+(?:-[a-z0-9]+)*$/);
  assert(input.length > 0, id);
  const command = args[0] ?? "";
  if (command === "prepare-enrollment") {
    assert.deepEqual(args, ["prepare-enrollment", "test"], id);
    continue;
  }
  assert.match(command, /^(?:verify-[a-z0-9]+(?:-[a-z0-9]+)*|check-submission)$/, id);
  assert.equal(args[1], "test", id);
  const digest = /^[a-f0-9]{64}$/;
  assert.match(args[2] ?? "", digest, id);
  if (command === "verify-ceremony-stream") {
    assert.equal(args.length, 3, id);
  } else {
    assert.match(args[3] ?? "", digest, id);
    if (command === "verify-intake-reply") {
      assert.equal(args.length, 6, id);
      assert.match(args[4] ?? "", /^(?:received|refusal)$/, id);
      assert.match(args[5] ?? "", digest, id);
    } else if (command === "verify-preset-definition" || command === "verify-preset-tally") {
      assert.equal(args.length, 5, id);
      assert.match(args[4] ?? "", digest, id);
    } else if (/^verify-(?:witnessed-)?(?:results|cvr)-export$/.test(command)) {
      assert.equal(args.length, 5, id);
      assert.match(args[4] ?? "", /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/, id);
    } else assert.equal(args.length, 4, id);
  }
}
if (write) {
  const rows = cases.map(replay);
  writeFileSync(manifest, JSON.stringify({ revision, cases: rows }, null, 2) + "\n");
} else {
  const expected = fieldsOf(parse(readFileSync(manifest, "utf8")));
  assert.equal(expected["revision"], revision);
  const rows = itemsOf(expected["cases"]).map(fieldsOf);
  assert.deepEqual(
    rows.map((r) => r["id"]),
    cases.map((c) => c.id),
    "missing or reordered case",
  );
  if (emit)
    assert(
      cases.some((c) => c.id === flags[1]),
      "unknown replay ID",
    );
  for (const [index, entry] of cases.entries()) {
    if (emit && entry.id !== flags[1]) continue;
    assert.deepEqual(replay(entry), rows[index], entry.id);
    if (emit) process.stdout.write(entry.input);
    else console.log(entry.id, entry.refusal ?? "accepted");
  }
}
