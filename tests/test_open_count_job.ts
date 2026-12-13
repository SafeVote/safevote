// A confirmed close gets one signing attempt, even if multiple callers are waiting for its archive.
import assert from "node:assert/strict";
import { hash } from "node:crypto";
import { readFileSync } from "node:fs";
import type { OpenCountArchive } from "../remote/organizer/open-count-port.ts";
import { createOpenCountJob } from "../scripts/dev/open-count.ts";
import { fieldsOf, itemsOf, parse, textOf } from "./helpers.ts";
import { openCountPrefix } from "./open-count-prefix.ts";

const manifest = fieldsOf(
  parse(readFileSync("tests/fixtures/wire-open-counts/manifest.json", "utf8")),
);
const cases = itemsOf(manifest["cases"]).map(fieldsOf);
function fixture(name: string) {
  const entry = cases.find((row) => row["name"] === name);
  assert(entry);
  const record = readFileSync(textOf(entry["packet"]));
  assert.equal(hash("sha256", record), entry["sha256"]);
  return {
    record,
    pins: { definition: textOf(entry["definitionPin"]), election: textOf(entry["electionCode"]) },
    ...openCountPrefix(record),
  };
}

const example = fixture("write-in");
const { pins, prefix, operators } = example;
const bad = fixture("displaced-write-in");
const noSigning = {
  count() {
    return assert.fail("preflight requested a count signature");
  },
  witness() {
    return assert.fail("preflight requested a witness signature");
  },
};
await assert.rejects(createOpenCountJob(bad.pins, bad.prefix, noSigning), {
  message: "proof.shuffle",
});
await assert.rejects(
  createOpenCountJob({ ...pins, election: pins.definition }, prefix, noSigning),
  { message: "lock.code" },
);
for (const alreadySigned of [
  example.record,
  example.draft([], example.note),
  example.draft(example.rows),
]) {
  await assert.rejects(createOpenCountJob(pins, alreadySigned, noSigning), {
    message: "invalid-wire",
  });
}

const calls: string[] = [];
const entered = Promise.withResolvers<void>();
const release = Promise.withResolvers<void>();
let reentered: Promise<OpenCountArchive> | undefined;
const submitted = Buffer.from(prefix);
const trusted = { ...pins };
const pending = createOpenCountJob(trusted, submitted, {
  count(statement) {
    calls.push("count");
    if (calls.length === 1) reentered = job.finish();
    return operators.count(statement);
  },
  async witness(checkpoint) {
    calls.push("witness");
    entered.resolve();
    await release.promise;
    return operators.witness(checkpoint);
  },
});
submitted.fill(0);
trusted.definition = "ff".repeat(32);
const job = await pending;
const scope = { ...pins, prefix: hash("sha256", prefix) };
assert.deepEqual(job.scope, scope);
assert(Object.isFrozen(job.scope));
assert.equal(Reflect.set(job.scope, "prefix", "00".repeat(32)), false);
assert.equal(job.archive, undefined);
assert.deepEqual(calls, []);

const first = job.finish();
assert.strictEqual(job.finish(), first);
await Promise.race([entered.promise, first.then(() => assert.fail("released before witnessing"))]);
assert.deepEqual(calls, ["count", "witness"]);
assert.strictEqual(reentered, first);
assert.equal(job.archive, undefined);
assert.strictEqual(job.finish(), first);
release.resolve();
const archive = await first;
assert.strictEqual(job.archive, archive);
assert.deepEqual(archive.file(), example.record);
assert.deepEqual(archive.report, {
  ...pins,
  digest: hash("sha256", example.record),
  counted: 2,
  contests: [{ id: "city", totals: [1, 0, 1], writeIns: [{ name: "A", votes: 1 }] }],
});
archive.file().fill(0);
assert.strictEqual(job.finish(), first);
assert.deepEqual((await job.finish()).file(), example.record);
assert.deepEqual(calls, ["count", "witness"]);

for (const fault of ["count", "witness"] as const) {
  const attempts: string[] = [];
  const failure = Error(fault + " lost its acknowledgment");
  const failed = await createOpenCountJob(pins, prefix, {
    count(statement) {
      attempts.push("count");
      if (fault === "count") throw failure;
      return operators.count(statement);
    },
    witness() {
      attempts.push("witness");
      throw failure;
    },
  });
  const attempt = failed.finish();
  assert.strictEqual(failed.finish(), attempt);
  await assert.rejects(attempt, (e: unknown) => e === failure);
  assert.strictEqual(failed.finish(), attempt);
  await assert.rejects(failed.finish(), (e: unknown) => e === failure);
  assert.equal(failed.archive, undefined);
  assert.deepEqual(attempts, fault === "count" ? ["count"] : ["count", "witness"]);
}
console.log(
  "Preflight authenticated the reviewed prefix without signing. Concurrent finish requests shared one signed archive; failed count and witness requests stayed terminal.",
);
