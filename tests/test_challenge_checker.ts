// The original log supplies the tracker and signed statement independently
// of the export. Run each verification in a new process and Wasm instance.
import assert from "node:assert/strict";
import { execFile, execFileSync } from "node:child_process";
import { hash } from "node:crypto";
import { readFileSync } from "node:fs";
import { encodeChallenge, type ChallengeFields } from "../scripts/dev/challenge-packet.ts";
import { nodeDraftThread } from "../scripts/dev/node-draft-thread.ts";
import { verifyDisclosedDraft } from "../scripts/dev/verify-challenge.ts";
import { parseDefinitionLines } from "./definition-fixture.ts";
import { draftFixture } from "./draft-fixture.ts";

const flags = process.argv.slice(2);
assert(flags.length === 0 || (flags.length === 1 && flags[0] === "--fixed-vectors"));
const seeded = flags.length === 1;
function seededAudit(): Buffer[] {
  const audit = execFileSync(
    process.execPath,
    ["tests/generate-views.ts", "--fixed-vectors", "--amended-audit"],
    { encoding: "utf8", maxBuffer: 1 << 20 },
  );
  return parseDefinitionLines(audit);
}
const fixture = draftFixture(seeded ? seededAudit() : undefined);
const pins = [fixture.pin.toString("hex"), fixture.code.toString("hex")];
const tracker = fixture.review.subarray(4, 36);
const fields: ChallengeFields = {
  choice: "yes",
  seed: fixture.seed,
  handle: fixture.handle,
  credential: fixture.credential,
  evidence: fixture.evidence,
  presentation: fixture.presentation,
  statement: fixture.review.subarray(36),
};

function disclosure(overrides: Partial<ChallengeFields> = {}, locator = tracker): Buffer {
  return Buffer.concat([locator, encodeChallenge({ ...fields, ...overrides })]);
}

function flip(bytes: Uint8Array): Buffer {
  const changed = Buffer.from(bytes);
  changed.writeUInt8(changed.readUInt8(0) ^ 1, 0);
  return changed;
}

interface Output {
  status: number;
  stdout: string;
  stderr: string;
}

function run(input: Uint8Array, args = pins): Promise<Output> {
  return new Promise((resolve, reject) => {
    const child = execFile(
      process.execPath,
      ["scripts/dev/check-challenge.ts", ...args],
      { encoding: "utf8", timeout: 60000, maxBuffer: 4096 },
      (err, stdout, stderr) => {
        if (err && err.code !== 1) reject(err);
        else resolve({ status: err ? 1 : 0, stdout, stderr });
      },
    );
    assert(child.stdin);
    child.stdin.on("error", (err: NodeJS.ErrnoException) => {
      if (err.code !== "EPIPE") reject(err);
    });
    child.stdin.end(input);
  });
}

const correct = disclosure();
if (seeded) {
  assert.equal(
    hash("sha256", correct),
    "07d9b8bc74b89ac198ad6a5b887440abc571e191333f12d8d8e61331287ae512",
  );
}
const good = await run(correct);
assert.equal(good.status, 0, good.stderr);
assert.equal(good.stderr, "");
assert.equal(good.stdout, '{"status":"matched","contest":"city","choice":"yes"}\n');

async function refused(name: string, input: Uint8Array, args = pins) {
  assert.deepEqual(
    await run(input, args),
    {
      status: 1,
      stdout: "",
      stderr: "Could not check challenged draft.\n",
    },
    name,
  );
}

const binary = readFileSync("build/wasm/draft.wasm");
for (const [name, altered] of [
  ["different tracker", disclosure({}, flip(tracker))],
  ["changed signing statement", disclosure({ statement: flip(fields.statement) })],
] as const) {
  await assert.rejects(
    verifyDisclosedDraft(
      binary,
      nodeDraftThread,
      fixture,
      altered.subarray(0, 32),
      altered.subarray(32),
    ),
    { message: "draft-mismatch" },
    name,
  );
  await refused(name, altered);
}
await refused("different choice", disclosure({ choice: "no" }));
await refused("blank ballot", disclosure({ choice: null }));
await refused("different seed", disclosure({ seed: flip(fields.seed) }));
const alteredTitle = Buffer.from(
  fixture.presentation.toString("utf8").replace("Corrected measure", "Unrelated measure"),
);
assert(!fixture.presentation.equals(alteredTitle));
await refused("changed displayed title", disclosure({ presentation: alteredTitle }));
await refused("different signed history", disclosure({ evidence: fixture.changedEvidence }));
await refused("different definition", correct, [
  flip(fixture.pin).toString("hex"),
  fixture.code.toString("hex"),
]);
await refused("different election", correct, [
  fixture.pin.toString("hex"),
  flip(fixture.code).toString("hex"),
]);
await refused("uppercase pin", correct, [
  fixture.pin.toString("hex").toUpperCase(),
  fixture.code.toString("hex"),
]);
await refused("truncated final frame", correct.subarray(0, -1));
await refused("data after the final frame", Buffer.concat([correct, Buffer.of(0)]));

console.log(
  "Independent draft checker reproduced the signed yes choice and refused changed ballot evidence.",
);
