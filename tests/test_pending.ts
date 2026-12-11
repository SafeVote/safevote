// Compare a saved signed submission locally. No tracker or ballot bytes
// should be echoed in the report, including on malformed input.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { frame } from "../remote/format2/recording.ts";
import { amendedFixture } from "./amended-fixture.ts";
import { draftFixture } from "./draft-fixture.ts";
import { item, parse } from "./helpers.ts";
import {
  badWitness,
  pendingFixture,
  pendingInput,
  type PendingCase,
  type PendingPairCase,
} from "./pending-fixture.ts";
import { decode } from "./reference/cbor.ts";
import { treeHash } from "./reference/log.ts";

const { pins, cases, pairs } = await pendingFixture();
const args = ["test", pins.definition, pins.election];

async function check(
  input: Buffer,
  expected: PendingCase["expected"] | PendingPairCase["expected"],
  parameters = args,
  label = "check-pending",
  command: "check-pending" | "check-pending-pair" = "check-pending",
) {
  // Trackers and pending bytes use a pipe on every platform, including macOS.
  const result = await new Promise<{ status: number | string; stderr: string; stdout: string }>(
    (resolve, reject) => {
      const child = execFile(
        ".lake/build/bin/safevote",
        [command, ...parameters],
        { encoding: "utf8", maxBuffer: 1024, timeout: 60000 },
        (error, stdout, stderr) => {
          if (error && error.code !== 1) reject(error);
          else resolve({ status: error?.code ?? 0, stdout, stderr });
        },
      );
      assert(child.stdin);
      // Malformed arguments or an oversize input may close stdin early.
      child.stdin.on("error", (error: NodeJS.ErrnoException) => {
        if (error.code !== "EPIPE") reject(error);
      });
      child.stdin.end(input);
    },
  );
  assert.equal(result.stderr, "", label);
  assert.equal(result.status, typeof expected === "string" ? 1 : 0, label);
  const reply = result.stdout;
  assert(Buffer.byteLength(reply) <= (command === "check-pending" ? 256 : 640) + 1, label);
  assert.match(reply, /^[^\r\n]+\n$/, label);
  if (typeof expected === "string") assert.equal(reply, "refuse " + expected + "\n", label);
  else assert.deepEqual(parse(reply), expected, label);
}
for (const test of cases) await check(test.input, test.expected, args, test.label);

// A later amendment and credential change must not change the rules at the
// saved head. Recheck the first and replacement ballots in the final history.
const { view, valid, pin, election } = amendedFixture();
const changed = ["test", pin, election];
const head = (size: number) => ({
  size,
  root: Buffer.from(treeHash(view.rules.entries.slice(0, size))).toString("hex"),
});
const [body, key, parts] = item(view.ballots, 0);
const entry = item(view.rules.entries, 7);
const decoded = decode({ depth: 16, size: 65535 }, entry);
assert(decoded.ok && Array.isArray(decoded.value));
const oldTracker: unknown = decoded.value[3];
assert(oldTracker instanceof Uint8Array);
assert.equal(parts.length, 1);
const original = Buffer.concat([
  Buffer.from("SVB1"),
  frame(entry),
  frame(body),
  frame(key),
  Buffer.from([0, 0, 0, 1]),
  frame(item(parts, 0)),
]);
await check(
  pendingInput(head(7), Buffer.from(oldTracker), original, valid),
  { ...head(13), status: "exact", resolution: "seen", position: 7, revision: 1 },
  changed,
);
const draft = draftFixture();
const replacement = draft.review.subarray(4, 36);
// An authenticated root alone cannot authorize a future key or a duplicate
// revision. The submitted bytes are valid only at the intervening boundary.
await check(
  pendingInput(head(11), replacement, draft.submission, valid),
  "ballot.credential",
  changed,
);
await check(
  pendingInput(head(13), replacement, draft.submission, valid),
  "ballot.revision",
  changed,
);
await check(
  pendingInput(head(6), Buffer.from(oldTracker), original, valid),
  "log.consistency",
  changed,
);
await check(
  pendingInput(head(12), replacement, draft.submission, draft.evidence),
  { ...head(12), status: "pending", resolution: "unresolved", position: 12, revision: 2 },
  changed,
);
await check(
  pendingInput(head(12), replacement, draft.submission, valid),
  { ...head(13), status: "exact", resolution: "seen", position: 12, revision: 2 },
  changed,
);

const { input } = item(cases, 0);
await check(input, "invalid-arguments", ["live", pins.definition, pins.election]);
await check(input, "invalid-arguments", ["test", pins.definition]);
await check(input, "row.body-digest", ["test", pins.election, pins.election]);
await check(input, "lock.code", ["test", pins.definition, pins.definition]);
function word(offset: number, value: number, source = input) {
  const copy = Buffer.from(source);
  copy.writeUInt32BE(value, offset);
  return copy;
}
await check(word(0, 0), "invalid-wire");
await check(word(0, 256), "log.consistency");
await check(word(0, 257), "limits.exceeded");
await check(word(0, 0x43000000), "invalid-wire");
await check(word(0, 0x48000101), "limits.exceeded");
await check(word(0, 0x49000007), "limits.exceeded");
await check(word(0, 0x00010007), "limits.exceeded");
await check(word(68, 0), "invalid-wire");
await check(input.subarray(0, 71), "invalid-wire");
await check(input.subarray(0, 72 + input.readUInt32BE(68)), "invalid-wire");
await check(input.subarray(0, -1), "invalid-wire");
await check(Buffer.concat([input, Buffer.of(0)]), "invalid-wire");
const cap = 16 * 1024 * 1024;
await check(word(68, cap + 1), "limits.exceeded");
const full = Buffer.alloc(72 + 2 * cap + 1);
full.writeUInt32BE(7);
full.writeUInt32BE(cap, 68);
await check(full.subarray(0, -1), "invalid-wire");
await check(full, "limits.exceeded");
full.writeUInt32BE(1, 68);
await check(full.subarray(0, 74 + cap), "limits.exceeded");
function pair(
  inputBytes: Buffer,
  expected: PendingPairCase["expected"],
  parameters = args,
  label = "check-pending-pair",
) {
  return check(inputBytes, expected, parameters, label, "check-pending-pair");
}
for (const test of pairs) await pair(test.input, test.expected, args, test.label);

const both = item(pairs, 0).input;
const leftLength = 72 + both.readUInt32BE(68);
const right = leftLength + 4 + both.readUInt32BE(leftLength);
await pair(both, "invalid-arguments", ["live", pins.definition, pins.election]);
await pair(both, "invalid-arguments", ["test", pins.definition]);
await pair(both, "row.body-digest", ["test", pins.election, pins.election]);
await pair(both, "lock.code", ["test", pins.definition, pins.definition]);
await pair(word(0, 0, both), "invalid-wire");
await pair(word(0, 257, both), "limits.exceeded");
await pair(word(0, 0x43000007, both), "limits.exceeded");
await pair(word(0, 0x48000007, both), "limits.exceeded");
await pair(word(68, cap + 1, both), "limits.exceeded");
await pair(word(leftLength, 0, both), "invalid-wire");
await pair(word(leftLength, cap + 1, both), "limits.exceeded");
await pair(both.subarray(0, leftLength + 3), "invalid-wire");
await pair(both.subarray(0, right), "invalid-wire");
await pair(both.subarray(0, -1), "invalid-wire");
await pair(Buffer.concat([both, Buffer.of(0)]), "invalid-wire");

// A corrupt first history must also refuse before reporting either finding.
await pair(badWitness(both), "log.signature");

// Three separate budgets. At the total cap, malformed content still
// reaches the packet reader. A single trailing byte exceeds the CLI cap.
const limit = Buffer.alloc(76 + 3 * cap + 1);
limit.writeUInt32BE(7);
limit.writeUInt32BE(cap, 68);
limit.writeUInt32BE(cap, 72 + cap);
await pair(limit.subarray(0, -1), "invalid-wire");
await pair(limit, "limits.exceeded");
limit.writeUInt32BE(1, 68);
limit.writeUInt32BE(1, 73);
await pair(limit.subarray(0, 79 + cap), "limits.exceeded");
console.log(
  "Verified saved ballots against individual histories and signed pairs, including extensions, credential changes and forks.",
);
