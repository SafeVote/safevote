// The supervisor and role journals outlive both disposable recorder copies.
// All signatures here use local test identities. Only public decisions leave the fixture.
import assert from "node:assert/strict";
import { generateKeyPairSync, sign } from "node:crypto";
import { copyFileSync, cpSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { propose, type Head } from "../remote/format2/recording.ts";
import { promoteBeforeLock, superviseRelease } from "../remote/format2/repair.ts";
import { approvalBytes, verifyApprovals } from "../remote/format2/repair-approval.ts";
import { createRepairJournal, openRepairJournal } from "../remote/format2/repair-journal.ts";
import { startVoterServer, type VoterServer } from "../remote/format2/voter-server.ts";
import { repairHost } from "../scripts/dev/repair-supervisor.ts";
import { fieldsOf, item, parse } from "./helpers.ts";
import { repairInstallation, removeRepairInstallations } from "./repair-installation.ts";
import { repairPoll } from "./repair-poll.ts";
import { repairRoles } from "./repair-roles.ts";

function change(path: string, sql: string) {
  const db = new DatabaseSync(path);
  try {
    db.exec(sql);
  } finally {
    db.close();
  }
}

async function trial(folder: string, direction: "rollback" | "forward", expire: boolean) {
  const poll = await repairPoll(folder);
  const { pins, primaryPath, retainedPath } = poll;
  const roles = await repairRoles(folder, pins, poll.roles);
  const selector = await repairInstallation(folder, pins);
  const host = repairHost({
    paths: poll,
    selector,
    roles: roles.read,
    now: () => poll.now(),
    open: () => poll.open(),
    stop: () => poll.stop(),
  });
  const authority = generateKeyPairSync("ed25519");
  const reviewer = generateKeyPairSync("ed25519");
  const keys = { authority: authority.publicKey, reviewer: reviewer.publicKey };
  function approve(statement: string) {
    return {
      authority: sign(null, approvalBytes("authority", statement), authority.privateKey).toString(
        "hex",
      ),
      reviewer: sign(null, approvalBytes("reviewer", statement), reviewer.privateKey).toString(
        "hex",
      ),
    };
  }
  const journalPath = join(folder, "supervisor.sqlite");
  let journal = createRepairJournal(journalPath);
  const servers: VoterServer[] = [];
  try {
    assert.equal(poll.now(), 99);
    promoteBeforeLock(journal, host, selector.rollback);
    promoteBeforeLock(journal, host, selector.baseline);
    let control = await superviseRelease(journal, pins, keys, host);
    assert.throws(() => control.promote(selector.forward), /release-locked/);
    assert.equal(selector.inspect(), selector.baseline);
    async function listen(limit: number) {
      const installed = selector.selected();
      assert.equal(installed.maxActive, limit);
      const server = await startVoterServer({
        pins: installed.pins,
        maxActive: installed.maxActive,
        voter: control.service().voter,
      });
      servers.push(server);
      return server.origin;
    }
    async function cast(origin: string, { size, root }: Head, ballot: Buffer, status: number) {
      const response = await fetch(origin + "/api/cast", {
        method: "POST",
        headers: { Origin: origin, "Content-Type": "application/json" },
        body: JSON.stringify({
          ...pins,
          head: { size, root },
          submission: ballot.toString("base64"),
        }),
      });
      const reply = fieldsOf(parse(await response.text()));
      assert.equal(response.status, status, JSON.stringify(reply["error"]));
      if (status === 503) assert.deepEqual(reply, { error: "release-suspended" });
      if (status === 200)
        assert.deepEqual(reply, {
          history: (await control.service().voter.head()).history.toString("base64"),
        });
    }
    const original = await listen(8);
    const initial = await control.service().voter.head();
    poll.advance(150);
    await cast(original, initial, poll.first, 200);
    const before = await control.service().voter.head();
    assert.equal(before.size, initial.size + 1);
    const live = join(folder, "roles"),
      prior = join(folder, "prior"),
      current = join(folder, "current");
    cpSync(live, prior, { recursive: true });
    roles.revoke();
    cpSync(live, current, { recursive: true });
    await control.suspend();
    async function suspended() {
      assert.throws(() => control.service(), /release-suspended/);
      await cast(original, before, poll.second, 503);
      assert.equal(poll.signed(), 1);
    }
    await suspended();
    const install = control.propose(direction, selector[direction]);
    await control.install(install, approve(install));
    assert.equal(selector.inspect(), selector[direction]);
    const saved = journal.head();
    journal.close();
    journal = openRepairJournal(journalPath, saved);
    control = await superviseRelease(journal, pins, keys, host);
    await suspended();
    if (expire) {
      const ready = await control.reconcile();
      poll.advance(200);
      await assert.rejects(control.resume(ready, approve(ready)), /release-closed/);
      control = await superviseRelease(journal, pins, keys, { ...host, now: () => 151 });
      await assert.rejects(control.reconcile(), /release-suspended/);
      await suspended();
      return;
    }
    const primary = join(folder, "saved-primary"),
      retained = join(folder, "saved-retained");
    copyFileSync(primaryPath, primary);
    copyFileSync(retainedPath, retained);
    function restore() {
      copyFileSync(primary, primaryPath);
      copyFileSync(retained, retainedPath);
      cpSync(current, live, { recursive: true });
      return Promise.resolve();
    }
    for (const [alter, reason] of [
      [() => change(primaryPath, "UPDATE slots SET payload=X'00'"), /invalid-wire/],
      [() => change(primaryPath, "UPDATE slots SET note=X'00'"), /log\.checkpoint/],
      [() => cpSync(prior, live, { recursive: true }), /role-rollback/],
      [
        () => {
          change(
            primaryPath,
            "UPDATE election SET high=200; INSERT INTO frozen SELECT 1,size,root FROM history ORDER BY size DESC LIMIT 1",
          );
          change(retainedPath, "UPDATE clock SET high=200");
        },
        /repair-discrepancy/,
      ],
    ] as const) {
      await control.restore(restore);
      alter();
      await assert.rejects(control.reconcile(), reason);
      await suspended();
    }
    await control.restore(restore);
    const stale = await control.reconcile();
    await control.restore(restore);
    await assert.rejects(control.resume(stale, approve(stale)), /release-suspended/);
    const decision = await control.reconcile();
    assert.notEqual(stale, decision);
    const signatures = approve(decision);
    await control.resume(decision, signatures);
    const entries = journal.entries();
    const retainedDecision = fieldsOf(parse(item(entries, -2)));
    assert.equal(retainedDecision["event"], "check-resumption");
    assert.equal(retainedDecision["statement"], decision);
    assert.deepEqual(retainedDecision["approvals"], signatures);
    verifyApprovals(keys, decision, signatures);
    assert.equal(fieldsOf(parse(item(entries, -1)))["event"], "resume");
    assert.deepEqual(await control.service().voter.head(), before);
    const repaired = await listen(direction === "rollback" ? 4 : 12);
    poll.advance(151);
    await cast(original, before, poll.second, 503);
    await cast(repaired, before, poll.second, 200);
    const after = await control.service().voter.head();
    assert.equal(after.size, before.size + 1);
    assert.equal(poll.signed(), 2);
    const first = await propose(pins, initial.history, poll.first);
    const second = await propose(pins, before.history, poll.second);
    assert.notEqual(first.tracker, second.tracker);
    poll.advance(200);
    await poll.finish(control.service());
    const closed = await control.service().voter.head();
    const signed = poll.signed();
    await assert.rejects(control.service().voter.cast(closed, Buffer.of(0)), /recording-frozen/);
    assert.deepEqual(await control.service().voter.head(), closed);
    await assert.rejects(control.suspend(), /repair-unfinished/);
    await assert.rejects(superviseRelease(journal, pins, keys, host), /repair-unfinished/);
    await cast(repaired, after, poll.second, 503);
    assert.equal(poll.signed(), signed);
    const output = process.env["REPAIR_REPORT"];
    if (output)
      writeFileSync(
        join(output, direction + ".json"),
        JSON.stringify(
          {
            direction,
            authority: keys.authority.export({ format: "pem", type: "spki" }),
            reviewer: keys.reviewer.export({ format: "pem", type: "spki" }),
            decision,
            signatures,
            before: { size: before.size, root: before.root },
            after: { size: after.size, root: after.root },
          },
          null,
          2,
        ) + "\n",
        { flag: "wx" },
      );
  } finally {
    await Promise.all(servers.map((server) => server.close()));
    await poll.stop();
    journal.close();
  }
}
for (const [direction, expire] of [
  ["rollback", false],
  ["forward", false],
  ["forward", true],
] as const) {
  const folder = mkdtempSync(join(tmpdir(), "safevote-release-"));
  try {
    await trial(folder, direction, expire);
    console.log(
      direction,
      expire
        ? "closed during repair and stayed closed"
        : "resumed intake and checked both receipts at close",
    );
  } finally {
    removeRepairInstallations(folder);
    rmSync(folder, { recursive: true, force: true });
  }
}
