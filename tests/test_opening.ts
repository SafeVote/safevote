// Independently signed checkpoints of the same test election. The middle
// checkpoint has a ready guardian, and the last also has a canvass report.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runPublicVerifier } from "../clients/typescript/public-input.ts";
import { fieldsOf, item, parse, textOf } from "./helpers.ts";
import { amendedFixture } from "./amended-fixture.ts";
import { openingHolder } from "./opening-holder.ts";
import { treeHash } from "./reference/log.ts";
import { openingFixture } from "./opening-fixture.ts";

const f = openingFixture();
const pin = f.pin.toString("hex");
const code = f.code.toString("hex");
const args = ["test", pin, code];
function run(input: Buffer, refusal?: string, pins = args, command = "verify-opening") {
  const result = runPublicVerifier(".lake/build/bin/safevote", [command, ...pins], input, 4096);
  if (result.error) throw result.error;
  const text = result.stdout.toString();
  assert.equal(result.status, refusal ? 1 : 0, result.stderr.toString() + text);
  assert.match(text, /^[^\r\n]+\n$/);
  if (refusal) assert.equal(text, "refuse " + refusal + "\n");
  return text;
}

assert.deepEqual(parse(run(f.empty)), {
  root: f.emptyRoot,
  size: 7,
  guardians: [],
  threshold: 2,
  quorum: false,
  zeroReports: [],
});
assert.deepEqual(parse(run(f.partial)), {
  root: f.partialRoot,
  size: 8,
  guardians: [1],
  threshold: 2,
  quorum: false,
  zeroReports: [],
});
assert.deepEqual(parse(run(f.full)), {
  root: f.fullRoot,
  size: 10,
  guardians: [1, 2],
  threshold: 2,
  quorum: true,
  zeroReports: [{ position: 8, size: 8 }],
});
// Ordinary reports above stay informative for every prefix. The stopped
// evidence operation checks the same authenticated snapshot before its gate.
run(f.empty, "insufficient-readiness", args, "check-opening-start");
run(f.partial, "insufficient-readiness", args, "check-opening-start");
run(f.full, "incomplete-zero-coverage", args, "check-opening-start");
run(f.wrongNote, "log.root", args, "check-opening-start");
run(f.missing, "row.missing", args, "check-opening-start");
run(Buffer.alloc(0), "invalid-arguments", ["live", pin, code], "check-opening-start");
run(f.missing, "row.missing");
run(f.extra, "encoding.shape");
run(f.swapped, "row.body-digest");
run(f.wrongNote, "log.root");
run(f.full, "definition.invalid", ["live", pin, code]);
run(f.full, "row.body-digest", ["test", code, code]);
run(f.full, "lock.code", ["test", pin, pin]);

// Each maximum is permitted as a length. The fixture is shorter, so lying
// about the length at that boundary fails separately from exceeding it.
const limit = 16 * 1024 * 1024;
const body = 12 + f.admissions.length;
for (const [offset, max] of [
  [4, 128],
  [8, limit],
  [body, 1 << 20],
] as const) {
  const changed = Buffer.from(f.full);
  changed.writeUInt32BE(max, offset);
  run(changed, "invalid-wire");
  changed.writeUInt32BE(max + 1, offset);
  run(changed, "limits.exceeded");
}
run(f.admissions, "invalid-wire");
run(f.full.subarray(0, -1), "invalid-wire");
run(Buffer.concat([f.full, Buffer.of(0)]), "invalid-wire");
run(Buffer.alloc(limit), "invalid-wire");
run(Buffer.alloc(limit + 1), "limits.exceeded");
execFileSync(process.execPath, ["tests/generate-views.ts", "--opening-signatures"], {
  stdio: "inherit",
});
console.log("Verified witnessed opening reports before readiness, below threshold and at quorum.");
execFileSync(process.execPath, ["tests/generate-views.ts", "--independent-opening"], {
  stdio: "inherit",
});
console.log(
  "Replayed independent guardian and canvass evidence against a separately approved opening head.",
);
// A genuine, witnessed ballot prevents a canvass producer from signing a zero
// report even when the submitted snapshot matches the requested head exactly.
const occupied = amendedFixture();
const canvass = await openingHolder("canvass");
try {
  await canvass.ask({
    kind: "bind",
    pin: Buffer.from(occupied.pin, "hex"),
    code: Buffer.from(occupied.election, "hex"),
  });
  await assert.rejects(
    canvass.ask({
      kind: "opening",
      history: item(occupied.prefixes, 0),
      size: 8,
      root: Buffer.from(treeHash(occupied.view.rules.entries.slice(0, 8))).toString("hex"),
    }),
    /prior-has-ballot/,
  );
} finally {
  canvass.close();
}
// File handoff to the standalone operator command. This second election emits
// just the chosen history; the generator produces no conflicting test branches.
const dir = mkdtempSync(join(tmpdir(), "safevote-opening-"));
try {
  const file = join(dir, "current.svo");
  const output = execFileSync(
    process.execPath,
    ["tests/generate-views.ts", "--independent-opening", file],
    { encoding: "utf8" },
  );
  const issued = fieldsOf(parse(output));
  assert.equal(issued["size"], 10);
  const supplied = ["test", textOf(issued["pin"]), textOf(issued["code"])];
  const evidence = readFileSync(file);
  const publicReport = fieldsOf(parse(run(evidence, undefined, supplied)));
  assert.equal(publicReport["quorum"], true);
  assert.deepEqual(publicReport["zeroReports"], [{ position: 9, size: 9 }]);
  assert.deepEqual(parse(run(evidence, undefined, supplied, "check-opening-start")), {
    root: publicReport["root"],
    size: publicReport["size"],
  });
  const argsStart = [
    "scripts/rehearse-opening.ts",
    file,
    textOf(issued["pin"]),
    textOf(issued["code"]),
    "10",
    textOf(issued["root"]),
  ];
  const runStart = (more: string[], root = textOf(issued["root"])) =>
    spawnSync(process.execPath, [...argsStart.with(5, root), ...more], {
      encoding: "utf8",
      timeout: 120000,
    });
  const pass = runStart(["--authorize-start"]);
  assert.deepEqual(
    [pass.status, pass.stdout, pass.stderr],
    [0, "Test opening review passed.\n", ""],
  );
  assert.equal(runStart([]).status, 2);
  const stale = runStart(["--authorize-start"], f.fullRoot);
  assert.deepEqual(
    [stale.status, stale.stdout, stale.stderr],
    [1, "", "Opening review refused.\n"],
  );
} finally {
  rmSync(dir, { recursive: true, force: true });
}
