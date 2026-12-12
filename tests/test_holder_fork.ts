// The service and a local observer each have a real witnessed append at
// position seven. Only the observer has the saved ballot. Comparing the two
// must preserve both histories without resending the ballot or issuing a receipt.
import assert from "node:assert/strict";
import { hash } from "node:crypto";
import { lstatSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import fsPromises from "node:fs/promises";
import { syncBuiltinESMExports } from "node:module";
import { mock } from "node:test";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { verifyHead } from "../remote/format2/recording.ts";
import { startVoterServer } from "../remote/format2/voter-server.ts";
import { privateAssignment } from "../scripts/dev/assignment.ts";
import { openHolderAssignment } from "../scripts/dev/holder-retry.ts";
import { runHolderVote } from "../scripts/dev/holder-vote.ts";
import { freshHistory } from "./fresh-recording.ts";
import { item } from "./helpers.ts";
import { observerFixture } from "./observer-fixture.ts";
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
const secondPath = join(root, "second copy.sva");
const observerPath = join(root, "observer.svj");
const signed = observerFixture(pins, exact);

async function checkRetry(create = false) {
  const { retry } = await openHolderAssignment(file, expected, folder, create);
  try {
    if (create) await retry.save(saved);
    assert.deepEqual(await retry.read(), saved);
  } finally {
    retry.close();
  }
}

type Source = "raw" | "observer-file" | "delivery" | "unavailable" | "interrupted";
const preserved = new Map<string, { first: Buffer; secondName: string; second: Buffer }>();
async function recover(first: Buffer, displaced: boolean, source: Source) {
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
  const action = displaced
    ? "Choose compare, observer or stop"
    : "Choose check, retry, compare, observer or stop";
  const prompts: [string, string][] = [
    ["Choose check, retry or stop", "check"],
    [action, source === "raw" ? "compare" : "observer"],
  ];
  if (source === "raw") prompts.push(["Second voting history file", secondPath]);
  else {
    prompts.push(["Observer code from a separate source", signed.code]);
    if (source === "observer-file") prompts.push(["Observer history bundle file", observerPath]);
  }
  if (source === "unavailable") prompts.push([action, "stop"]);
  let deliveries = 0;
  const fetchObserver = async () => {
    deliveries++;
    if (source === "unavailable") throw Error("offline");
    return signed.bundle;
  };
  let index = 0;
  try {
    const vote = runHolderVote({
      signal: AbortSignal.timeout(90000),
      origin: site.origin,
      device: undefined,
      ...(source !== "raw" && source !== "observer-file" ? { fetchObserver } : {}),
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
    if (source === "interrupted") await assert.rejects(vote, /interrupted-publication/);
    else await vote;
  } finally {
    await site.close();
  }
  assert.equal(index, prompts.length);
  assert.deepEqual(requests, ["/api/head"]);
  assert(!lines.some((line) => line.startsWith("Receipt ")));
  assert.equal(deliveries, source === "raw" || source === "observer-file" ? 0 : 1);
  const created = readdirSync(folder).filter(
    (name) => name !== "retry.sqlite" && !preserved.has(name),
  );
  await checkRetry();
  if (source === "unavailable" || source === "interrupted") {
    assert.deepEqual(created, []);
    assert(!lines.some((line) => line.startsWith("First voting history ")));
    return;
  }
  assert.equal(created.length, 1);
  const name = item(created, 0);
  assert.match(name, /^disputed-[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/);
  const directory = join(folder, name);
  const secondName = name + (source === "raw" ? ".second.sva" : ".svj");
  assert.deepEqual(readdirSync(directory).toSorted(), [name + ".sva", secondName].toSorted());
  const path = join(directory, name + ".sva");
  const second = join(directory, secondName);
  assert(lstatSync(directory).isDirectory());
  assert.equal(lstatSync(directory).mode & 0o777, 0o700);
  for (const evidence of [path, second]) {
    const info = lstatSync(evidence);
    assert(info.isFile());
    assert.equal(info.mode & 0o777, 0o600);
  }
  assert(
    lines.includes(
      displaced
        ? "From the voting service — In this record, a different ballot has already used your ballot number. Your saved ballot can never be accepted as this record grows."
        : "From the voting service — A different entry appears where your ballot was expected.",
    ),
  );
  assert(
    lines.includes(
      "From your file — Your signed ballot appears at the expected position. This check doesn’t issue a receipt or tell you whether your vote counted.",
    ),
  );
  if (source === "raw") assert(lines.includes("The source of this file is unconfirmed."));
  assert.deepEqual(lines.slice(-5), [
    "The signed records disagree.",
    "First difference at position 7. Positions start at zero.",
    "Keep your private folder and contact the organizer for help. Do not send your private files.",
    "First voting history " + path,
    (source === "raw" ? "Second voting history " : "Authenticated observer bundle ") + second,
  ]);
  preserved.set(name, { first, secondName, second: source === "raw" ? exact : signed.bundle });
  for (const [stem, kept] of preserved) {
    const dir = join(folder, stem);
    assert(readFileSync(join(dir, stem + ".sva")).equals(kept.first));
    assert(readFileSync(join(dir, kept.secondName)).equals(kept.second));
  }
}

try {
  writeFileSync(secondPath, exact, { mode: 0o600, flag: "wx" });
  writeFileSync(observerPath, signed.bundle, { mode: 0o600, flag: "wx" });
  await checkRetry(true);
  const encrypted = readFileSync(join(folder, "retry.sqlite"));
  const rival = history("a rival consumed the same revision");
  await recover(rival, true, "unavailable");

  // Fail after both private files are flushed, just before the directory becomes visible.
  const interrupted = mock.method(fsPromises, "rename", async () => {
    throw Error("interrupted-publication");
  });
  syncBuiltinESMExports();
  try {
    await recover(rival, true, "interrupted");
  } finally {
    interrupted.mock.restore();
    syncBuiltinESMExports();
  }
  await recover(rival, true, "raw");
  // A later recovery must preserve each previous pair without replacing either member.
  await recover(history("another voter took the slot"), false, "observer-file");
  await recover(rival, true, "delivery");
  assert(readFileSync(join(folder, "retry.sqlite")).equals(encrypted));
  assert(
    readFileSync(secondPath).equals(exact) && readFileSync(observerPath).equals(signed.bundle),
  );
} finally {
  rmSync(root, { recursive: true, force: true });
}
console.log(
  "Keyless recovery retained both histories and the signed packet across raw, signed-file and delivered fork comparisons.",
);
