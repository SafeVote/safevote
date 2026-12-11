import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { compareUploads } from "./compare-poll-uploads.ts";
import { fieldsOf, parse } from "./helpers.ts";

function retained(run: string, store: string) {
  return fieldsOf(
    parse(readFileSync("docs/measurements/poll-" + run + "/" + store + ".json", "utf8")),
  );
}

const earlier = "48786636182";
const later = "48793402759";
for (const [store, prior, current] of [
  ["sqlite", 205623296, 165076992],
  ["postgres", 172695552, 140505088],
] as const) {
  const comparison = compareUploads(retained(earlier, store), retained(later, store));
  assert.equal(comparison.voters, 8);
  assert.equal(comparison.wireBytes, 32 * 1024 * 1024);
  assert.equal(comparison.sameVerifier, false);
  assert.equal(comparison.before.supervisorPeakIncreaseBytes, prior);
  assert.equal(comparison.after.supervisorPeakIncreaseBytes, current);
}

const first = retained(earlier, "sqlite");
const pg = retained(earlier, "postgres");
const rss = fieldsOf(first["supervisorMaxRssBytes"]);
const upload = fieldsOf(first["concurrentUploads"]);
const host = fieldsOf(first["host"]);
assert.equal(compareUploads(first, first).sameVerifier, true);
assert.throws(() =>
  compareUploads(pg, {
    ...pg,
    postgres: { ...fieldsOf(pg["postgres"]), version: "different" },
  }),
);
const changed = compareUploads(first, {
  ...first,
  binarySha256: "0".repeat(64),
  unreported: "private-value",
  supervisorMaxRssBytes: { ...rss, afterUpload: rss["beforeUpload"] },
});
assert.equal(changed.sameVerifier, false);
assert.equal(changed.after.supervisorPeakIncreaseBytes, 0);
assert(!JSON.stringify(changed).includes("private-value"));
for (const other of [
  pg,
  { ...first, host: { ...host, node: "different" } },
  { ...first, concurrentUploads: { ...upload, wireBytes: 33554430 } },
  { ...first, committedBytes: 221389 },
  { ...first, supervisorMaxRssBytes: { ...rss, afterUpload: 0 } },
  { ...first, concurrentUploads: { ...upload, streams: 1 } },
  { ...first, binarySha256: "bad" },
])
  assert.throws(() => compareUploads(first, other));

const child = spawnSync(
  process.execPath,
  ["tests/compare-poll-uploads.ts", "private-value", "unreadable"],
  { encoding: "utf8" },
);
assert.equal(child.status, 1);
assert.equal(child.stdout, "");
assert.equal(child.stderr, "Expected two comparable Linux upload reports\n");
console.log("Compared matched upload workloads and refused incompatible reports.");
