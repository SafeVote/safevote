// Synthetic service operations let the real release supervisor be interrupted
// at precise boundaries. The journal and both Ed25519 approvals are real.
import assert from "node:assert/strict";
import { generateKeyPairSync, hash, sign } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { approvalBytes } from "../remote/format2/repair-approval.ts";
import { createRepairJournal, openRepairJournal } from "../remote/format2/repair-journal.ts";
import { superviseRelease, type RepairHost } from "../remote/format2/repair.ts";
import type { Head, Pins } from "../remote/format2/recording.ts";
import type { ElectionService } from "../remote/format2/service.ts";

const sha = (bytes: string | Buffer) => hash("sha256", bytes, "hex");
const baseline = sha("original installation");
const forward = sha("approved forward repair");
const rollback = sha("compatible prior installation");
const pins: Pins = { definition: sha("definition"), election: sha("election") };
const authority = generateKeyPairSync("ed25519");
const reviewer = generateKeyPairSync("ed25519");
const keys = { authority: authority.publicKey, reviewer: reviewer.publicKey };

function approve(statement: string) {
  return {
    authority: sign(null, approvalBytes("authority", statement), authority.privateKey).toString(
      "hex",
    ),
    reviewer: sign(null, approvalBytes("reviewer", statement), reviewer.privateKey).toString("hex"),
  };
}

function unexpected(): never {
  throw Error("unexpected test service operation");
}

function syntheticHost() {
  let installed = baseline;
  let online = false;
  let casts = 0;
  let history = Buffer.from("initial admission history");
  let head: Head = { size: 7, root: sha("initial witnessed root") };
  let beforeCast: (() => Promise<void>) | undefined;
  const service: ElectionService = {
    voter: {
      async head() {
        assert(online);
        return { ...head, history: Buffer.from(history) };
      },
      async cast(expected, submission) {
        assert(online);
        assert.deepEqual(expected, head);
        if (beforeCast) await beforeCast();
        assert(online, "service stopped while committing an admission");
        casts++;
        history = Buffer.concat([history, submission]);
        head = { size: head.size + 1, root: sha(history) };
        return {
          position: head.size - 1,
          revision: 1,
          tracker: sha(Buffer.from(submission)),
          root: head.root,
          history: Buffer.from(history),
        };
      },
    },
    registrar: { replace: unexpected },
    operator: { finish: unexpected },
    recovery: { resume: unexpected },
  };
  const host: RepairHost = {
    inspect: () => installed,
    activate(digest) {
      assert(!online);
      installed = digest;
    },
    async open() {
      assert(!online, "second service opened");
      online = true;
      return service;
    },
    async stop() {
      online = false;
    },
    async evidence() {
      assert(!online, "history sampled with a live service");
      return {
        history: sha(history),
        ballots: sha("ballots:" + String(casts)),
        checkpoints: sha("checkpoints:" + head.root),
        size: head.size,
        root: head.root,
        frozen: false,
        high: 150,
        opens: 100,
        closes: 200,
      };
    },
    roles: () => sha("current role and revocation journal"),
    now: () => 150,
  };
  return {
    host,
    head: () => ({ ...head }),
    casts: () => casts,
    online: () => online,
    gate: (gate?: () => Promise<void>) => {
      beforeCast = gate;
    },
  };
}

async function exercise(directory: string) {
  const fixture = syntheticHost();
  const path = join(directory, "release");
  let journal = createRepairJournal(path);
  let control = await superviseRelease(journal, pins, keys, fixture.host);
  const restart = async () => {
    const head = journal.head();
    await fixture.host.stop();
    journal.close();
    journal = openRepairJournal(path, head);
    control = await superviseRelease(journal, pins, keys, fixture.host);
  };
  const cast = async (value: number) =>
    control.service().voter.cast(fixture.head(), Buffer.of(value));
  try {
    assert.throws(() => control.promote(forward));
    const old = control.service();
    const entered = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    fixture.gate(async () => {
      entered.resolve();
      await release.promise;
    });
    const pending = cast(1);
    await entered.promise;
    const suspension = control.suspend();
    // Do not wait indefinitely on a broken late cast. Release the first one,
    // then check both results and the exact number of service commits.
    const late = assert.rejects(async () => old.voter.cast(fixture.head(), Buffer.of(2)));
    release.resolve();
    await Promise.all([pending, suspension, late]);
    fixture.gate();
    assert.equal(fixture.casts(), 1);
    assert(!fixture.online());
    await assert.rejects(() => cast(3));

    const pausedHead = journal.head();
    await restart();
    assert.equal(journal.head(), pausedHead);
    await assert.rejects(() => cast(3));
    const first = control.propose("forward", forward);
    const approvals = approve(first);
    const other = syntheticHost();
    const otherJournal = createRepairJournal(join(directory, "other-election"));
    try {
      const another = await superviseRelease(
        otherJournal,
        { ...pins, election: sha("other election") },
        keys,
        other.host,
      );
      await another.suspend();
      const foreign = another.propose("forward", forward);
      assert.notEqual(foreign, first);
      await assert.rejects(() => control.install(first, approve(foreign)));
      await assert.rejects(() => control.install(foreign, approve(foreign)));
      assert.equal(fixture.host.inspect(), baseline);
    } finally {
      await other.host.stop();
      otherJournal.close();
    }
    await assert.rejects(() =>
      control.install(first, { authority: approvals.reviewer, reviewer: approvals.authority }),
    );
    const altered = control.propose("rollback", rollback);
    await assert.rejects(() => control.install(altered, approvals));
    await control.install(altered, approve(altered));
    assert.equal(fixture.host.inspect(), rollback);
    const installedHead = journal.head();
    await restart();
    assert.equal(journal.head(), installedHead);
    const prior = await control.reconcile();
    const restoring = Promise.withResolvers<void>();
    const interrupt = Promise.withResolvers<void>();
    const failedRestore = assert.rejects(() =>
      control.restore(async () => {
        restoring.resolve();
        await interrupt.promise;
        throw Error("interrupted restore");
      }),
    );
    await restoring.promise;
    const competingResume = assert.rejects(() => control.resume(prior, approve(prior)));
    interrupt.resolve();
    await Promise.all([failedRestore, competingResume]);
    await assert.rejects(() => control.resume(prior, approve(prior)));
    await assert.rejects(() => cast(4));
    await control.restore(() => Promise.resolve());
    const beforeRestart = await control.reconcile();
    await restart();
    await assert.rejects(() => control.resume(beforeRestart, approve(beforeRestart)));
    const compared = await control.reconcile();
    assert.notEqual(compared, prior);
    await assert.rejects(() => control.resume(compared, approve(prior)));
    const decisions = approve(compared);
    const resumes = await Promise.allSettled([
      control.resume(compared, decisions),
      control.resume(compared, decisions),
    ]);
    assert.deepEqual(resumes.map((result) => result.status).toSorted(), ["fulfilled", "rejected"]);
    await assert.rejects(async () => old.voter.cast(fixture.head(), Buffer.of(5)));
    await cast(5);
    assert.equal(fixture.casts(), 2);

    await restart();
    await assert.rejects(() => cast(6));
    await assert.rejects(() => control.resume(compared, approve(compared)));
    const second = control.propose("forward", forward);
    await assert.rejects(() => control.install(second, approvals));
    await control.install(second, approve(second));
    const recovery = await control.reconcile();
    await control.resume(recovery, approve(recovery));
    await cast(7);
    assert.equal(fixture.casts(), 3);
    await control.suspend();
    await assert.rejects(() => control.resume(recovery, approve(recovery)));
    await assert.rejects(() => cast(8));
    assert.equal(fixture.casts(), 3);

    const expected = journal.head();
    journal.close();
    journal = openRepairJournal(path, expected);
    await assert.rejects(() =>
      superviseRelease(journal, { ...pins, election: sha("other election") }, keys, fixture.host),
    );
    assert(!fixture.online());
    assert.deepEqual(journal.head(), expected);
  } finally {
    await fixture.host.stop();
    journal.close();
  }
}

const directory = mkdtempSync(join(tmpdir(), "safevote-repair-lifecycle-"));
try {
  await exercise(directory);
} finally {
  rmSync(directory, { recursive: true, force: true });
}
console.log(
  "Release repair lifecycle passed across suspension, failed restore and durable restart.",
);
