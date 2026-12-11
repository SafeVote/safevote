// The service and a local observer each have a real witnessed append at
// position seven. Only the observer has the saved ballot. Comparing the two
// must preserve both histories without resending the ballot or issuing a receipt.
import assert from "node:assert/strict";
import { hash } from "node:crypto";
import { lstatSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { verifyHead } from "../remote/format2/recording.ts";
import { startVoterServer } from "../remote/format2/voter-server.ts";
import { privateAssignment } from "../scripts/dev/assignment.ts";
import { openHolderAssignment } from "../scripts/dev/holder-retry.ts";
import { runHolderVote } from "../scripts/dev/holder-vote.ts";
import { freshHistory } from "./fresh-recording.ts";
import { item } from "./helpers.ts";
import { pendingFixture } from "./pending-fixture.ts";
import { decode } from "./reference/cbor.ts";

const { pins, cases } = await pendingFixture();
// Unpack the fixture's shared check-pending header and signed SVB1 packet.
const { input } = item(cases, 0);
const offset = 72 + input.readUInt32BE(68);
const saved = {
  head: { size: input.readUInt32BE(0), root: input.subarray(4, 36).toString("hex") },
  tracker: Uint8Array.from(input.subarray(36, 68)),
  submission: Uint8Array.from(input.subarray(72, offset)),
};
function history(label: string) {
  const found = cases.find((entry) => entry.label === label);
  assert(found && found.input.subarray(0, offset).equals(input.subarray(0, offset)));
  return found.input.subarray(offset);
}
const opening = history("the saved checkpoint");
const exact = history("lost reply");
const [leaf, credential] = item((await freshHistory(pins, opening)).leaves, 0);
const decoded = decode({ depth: 16, size: 1048576 }, leaf);
assert(decoded.ok && Array.isArray(decoded.value));
const handle: unknown = decoded.value[0];
assert(handle instanceof Uint8Array && handle.length === 32);
assert(Buffer.from(saved.submission).includes(credential));
const assignment = privateAssignment(pins, Buffer.from(handle), { credential, history: opening });
const file = new File([Uint8Array.from(assignment)], "assignment.json");
const expected = hash("sha256", assignment);
const root = mkdtempSync(join(tmpdir(), "sv-holder-fork-"));
const folder = mkdtempSync(join(root, "holder-"));
const observer = join(root, "observer copy.sva");

async function checkRetry(create = false) {
  const { retry } = await openHolderAssignment(file, expected, folder, create);
  try {
    if (create) await retry.save(saved);
    assert.deepEqual(await retry.read(), saved);
  } finally {
    retry.close();
  }
}

const preserved = new Map<string, Buffer>();
async function recover(first: Buffer, displaced: boolean) {
  const requests: string[] = [];
  const site = await startVoterServer({
    pins,
    voter: {
      async head() {
        return { ...(await verifyHead(pins, first)), history: first };
      },
      async cast() {
        assert.fail("comparison reached intake");
      },
    },
  });
  site.server.on("request", (request) => requests.push(request.url ?? ""));
  const lines: string[] = [];
  const prompts = [
    ["Choose check, retry or stop", "check"],
    [
      displaced
        ? "Choose compare, observer or stop"
        : "Choose check, retry, compare, observer or stop",
      "compare",
    ],
    ["Second voting history file", observer],
  ] as const;
  let index = 0;
  try {
    await runHolderVote({
      signal: AbortSignal.timeout(90000),
      origin: site.origin,
      device: undefined,
      file,
      expected,
      folder,
      show(line) {
        lines.push(line);
      },
      async prompt(question) {
        const [wanted, answer] = item(prompts, index++);
        assert.equal(question, wanted);
        return answer;
      },
    });
  } finally {
    await site.close();
  }
  assert.equal(index, prompts.length);
  assert.deepEqual(requests, ["/api/head"]);
  assert(!lines.some((line) => line.startsWith("Receipt ")));
  const created = readdirSync(folder).filter(
    (name) => name !== "retry.sqlite" && !preserved.has(name),
  );
  assert.equal(created.length, 1);
  const name = item(created, 0);
  assert.match(name, /^disputed-[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}\.sva$/);
  const path = join(folder, name);
  const info = lstatSync(path);
  assert(info.isFile());
  assert.equal(info.mode & 0o777, 0o600);
  assert.deepEqual(lines.slice(-7), [
    displaced
      ? "From the voting service — In this record, a different ballot has already used your ballot number. Your saved ballot can never be accepted as this record grows."
      : "From the voting service — A different entry appears where your ballot was expected.",
    "From your file — Your signed ballot appears at the expected position. This check doesn’t issue a receipt or tell you whether your vote counted.",
    "The source of this file is unconfirmed.",
    "The signed records disagree.",
    "First difference at position 7. Positions start at zero.",
    "Keep your private folder and contact the organizer for help. Do not send your private files.",
    "First voting history " + path,
  ]);
  preserved.set(name, first);
  for (const [kept, bytes] of preserved) assert(readFileSync(join(folder, kept)).equals(bytes));
  assert(readFileSync(observer).equals(exact));
  await checkRetry();
}

try {
  writeFileSync(observer, exact, { mode: 0o600, flag: "wx" });
  await checkRetry(true);
  const encrypted = readFileSync(join(folder, "retry.sqlite"));
  await recover(history("a rival consumed the same revision"), true);
  // A later recovery must write a fresh file without overwriting the first one.
  await recover(history("another voter took the slot"), false);
  assert(readFileSync(join(folder, "retry.sqlite")).equals(encrypted));
} finally {
  rmSync(root, { recursive: true, force: true });
}
console.log(
  "Keyless terminal preserved both sides of two witnessed forks and the exact encrypted retry.",
);
