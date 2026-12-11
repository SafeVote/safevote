// Exercise the actual clocked poll, then give its completed record and
// separately retained approval to the host without any signing authority.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { recoverPollArchive, reviewPollRetention } from "../remote/format2/poll-archive.ts";
import { openPrefix } from "../remote/format2/prefix.ts";
import { openRecordingStore } from "../remote/format2/store.ts";
import { scheduledElection } from "./recording-window.ts";
import { tallyFixture } from "./tally-fixture.ts";

const host = mkdtempSync(join(tmpdir(), "sv-retention-host-"));
const reviewer = mkdtempSync(join(tmpdir(), "sv-retention-review-"));
try {
  const { pins, history, operators } = await scheduledElection();
  const prefixPath = join(reviewer, "prefix.sqlite");
  const prefix = await openPrefix(prefixPath, pins, history);
  let time = 199;
  const store = await openRecordingStore(join(host, "primary.sqlite"), pins, history, () => time);
  const head = await store.head();
  const tally = await (async () => {
    try {
      await assert.rejects(store.freeze(head), /still-open/);
      time = 200;
      await store.freeze(head);
      const result = await store.finalize(head, operators, "rehearsal");
      await prefix.freeze({ ...head, history });
      return result.tally;
    } finally {
      store.close();
      prefix.close();
    }
  })();

  const command = join(import.meta.dirname, "../scripts/poll-archive.ts");
  const packet = join(host, "election.svt");
  writeFileSync(packet, tally, { flag: "wx" });
  const args = (action: string, path: string) => [
    command,
    action,
    pins.definition,
    pins.election,
    path,
    packet,
  ];
  const retained = execFileSync(process.execPath, args("summarize", prefixPath), { cwd: reviewer });
  const separate = join(reviewer, "summary.txt");
  writeFileSync(separate, retained, { flag: "wx" });
  const read = (now: number) =>
    reviewPollRetention(pins, readFileSync(separate), readFileSync(packet), () => now);

  for (const [second, phase] of [
    [200, "public"],
    [299, "public"],
    [300, "public"],
    [301, "archive"],
    [399, "archive"],
    [400, "archive"],
    [401, "review"],
  ] as const) {
    const result = await read(second);
    assert.deepEqual(result.status, {
      observed: second,
      phase,
      publicUntil: 300,
      archiveUntil: 400,
    });
    assert.deepEqual(result.publicCopy, phase === "public" ? tally : undefined);
  }
  for (const now of [-1, NaN, 0.5, 2 ** 53]) await assert.rejects(read(now), /invalid-arguments/);
  await assert.rejects(read(199), /still-open/);

  // These historical deadlines have elapsed on the real clock. The public
  // command emits no bytes. The archive and reviewer copies remain intact.
  const status = execFileSync(process.execPath, args("retention", separate), { cwd: host });
  assert.match(status.toString(), /"phase":"review"/);
  const refused = spawnSync(process.execPath, args("serve", separate), { cwd: host });
  assert.equal(refused.status, 1);
  assert.equal(refused.stdout.length, 0);
  assert.deepEqual(readFileSync(separate), retained);
  assert.deepEqual(await recoverPollArchive(pins, retained, readFileSync(packet)), tally);

  const altered = Buffer.from(tally);
  altered[altered.length - 1] = altered.readUInt8(altered.length - 1) ^ 1;
  await assert.rejects(
    reviewPollRetention(pins, retained, altered, () => 299),
    /archive-mismatch/,
  );
  const summary = (bytes: Buffer, root: string, p = pins) =>
    Buffer.from(
      JSON.stringify([
        "safevote-poll-1",
        p.definition,
        p.election,
        head.size,
        root,
        createHash("sha256").update(bytes).digest("hex"),
      ]) + "\n",
    );
  await assert.rejects(
    reviewPollRetention(pins, summary(altered, head.root), altered, () => 299),
    /row.body-digest/,
  );
  await assert.rejects(
    reviewPollRetention(pins, summary(tally, "00".repeat(32)), tally, () => 299),
    /stale-head/,
  );
  const manual = tallyFixture();
  const other = { definition: manual.pin, election: manual.election };
  await assert.rejects(
    reviewPollRetention(other, summary(manual.valid, head.root, other), manual.valid, () => 299),
    /class.unsupported/,
  );
  console.log(
    "The signed record remained public through 300 and in custody through 400. Review preserved both copies.",
  );
} finally {
  rmSync(host, { recursive: true, force: true });
  rmSync(reviewer, { recursive: true, force: true });
}
