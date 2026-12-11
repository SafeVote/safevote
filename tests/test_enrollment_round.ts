// The registrar, one-use issuer and all four original devices survive.
// Only the coordinator is killed. It reopens the private journals and checkpoints.
import assert from "node:assert/strict";
import { fork } from "node:child_process";
import { hash } from "node:crypto";
import { copyFileSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { createTestAuthorities } from "../remote/format2/authorities.ts";
import { openCountSignerCheckpoint } from "../remote/format2/count-signer-checkpoint.ts";
import { openTestDevice, type TestDevice } from "../remote/format2/device.ts";
import { prepareEnrollment } from "../remote/format2/enrollment-proof.ts";
import { freshTestProposal } from "../remote/format2/enrollment.ts";
import { verifyHead } from "../remote/format2/recording.ts";
import { parseRoster } from "../remote/format2/roster.ts";
import { enrollmentScope, provisionTestElection } from "../remote/format2/setup.ts";
import { openApprovalStore } from "../remote/organizer/approval-store.ts";
import {
  collectEnrollmentRound,
  startEnrollmentRound,
} from "../remote/organizer/enrollment-round.ts";
import { openRosterGroup } from "../remote/organizer/roster-authority.ts";
import type { RosterStage } from "../remote/organizer/roster-recovery.ts";
import { item } from "./helpers.ts";
import { killAtCommit, unexpected } from "./recorder-crash.ts";
import { account, approve, reference, registrar } from "./roster-enrollment-fixture.ts";

interface Init {
  stage: RosterStage;
  groupId: string;
  keys: Buffer[];
}

function receive<T>(): Promise<T> {
  return new Promise((resolve) => process.once("message", resolve));
}
async function interrupt(path: string, revision: string) {
  const { stage, groupId, keys } = await receive<Init>();
  const plans = [{ original: stage.policy, reviews: [stage] }];
  const group = openRosterGroup(path + ".group", plans, { id: groupId });
  const journal = openApprovalStore(path + ".approvals", false, stage.policy);
  const checkpoint = openCountSignerCheckpoint(path + ".checkpoint");
  killAtCommit(revision, (db) =>
    db.location() === path &&
    db.prepare("SELECT 1 FROM witness WHERE revision=?").get(Number(revision))
      ? "after"
      : undefined,
  );
  await collectEnrollmentRound(
    { path, group, journal, checkpoint, account, stage },
    keys.map((publicKey, index) => ({
      publicKey,
      enroll(scope, message) {
        assert.deepEqual(scope, stage.scope);
        const result = receive<Buffer>();
        assert(typeof process.send === "function");
        process.send([index, Buffer.from(message)]);
        return result;
      },
    })),
  );
  assert.fail("missed enrollment commit");
}

async function crash(
  path: string,
  revision: number,
  init: Init,
  sign: (index: number, message: Buffer) => Promise<Buffer>,
) {
  const child = fork(new URL(import.meta.url), [path, String(revision)], {
    serialization: "advanced",
    stdio: ["ignore", "pipe", "inherit", "ipc"],
    execArgv: [],
    env: {},
    timeout: 30000,
  });
  let marker = "";
  child.stdout?.on("data", (data: Buffer) => {
    marker += data.toString();
  });
  async function dispatch(value: unknown) {
    assert(Array.isArray(value) && value.length === 2);
    const args: readonly unknown[] = value;
    const [index, message] = args;
    assert(typeof index === "number" && Buffer.isBuffer(message));
    child.send(await sign(index, message));
  }
  try {
    const done = new Promise<NodeJS.Signals | null>((resolve, reject) => {
      child.once("error", reject);
      child.once("close", (_, signal) => resolve(signal));
      child.on("message", (value) => void dispatch(value).catch(reject));
    });
    child.send(init);
    assert.equal(await done, "SIGKILL");
    assert.equal(marker, String(revision));
  } finally {
    if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
  }
}

function retained(path: string, replies: Buffer[]) {
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    const row = db.prepare("SELECT revision,signatures FROM witness").get();
    assert.equal(row?.["revision"], 1 + 2 * replies.length);
    assert.deepEqual(row?.["signatures"], new Uint8Array(Buffer.concat(replies)));
  } finally {
    db.close();
  }
}

async function exercise(path: string, devices: TestDevice[]) {
  const proposal = freshTestProposal();
  const authorities = createTestAuthorities();
  const keys = devices.map((d) => d.publicKey);
  const scope = await enrollmentScope(proposal, authorities, keys);
  const raw = Buffer.from(
    "safevote-test-roster-v1\n" +
      proposal.registrations
        .map(({ handle, style }) => Buffer.from(handle).toString("hex") + " " + style + "\n")
        .join(""),
  );
  const roster = parseRoster(raw, hash("sha256", raw));
  const registrarKey = registrar();
  const policy = { issuer: registrarKey.issuer, reference, roster: roster.code, revision: 1 };
  const stage = { id: "town", policy, scope };
  const { grant } = await registrarKey.approve(stage);
  const plans = [{ original: policy, reviews: [stage] }];
  const group = openRosterGroup(path + ".group", plans, "create");
  approve(path + ".approvals", stage).close();
  copyFileSync(path + ".approvals", path + ".old");
  const journal = openApprovalStore(path + ".approvals", false, policy);
  const checkpoint = openCountSignerCheckpoint(path + ".checkpoint", true);
  const context = { path, checkpoint, journal, group, account, stage };
  const init = { stage, groupId: group.id, keys };
  const noCalls = keys.map((publicKey) => ({ publicKey, enroll: unexpected }));
  try {
    await assert.rejects(
      startEnrollmentRound(
        context,
        grant,
        roster,
        { ...proposal, title: "Another vote" },
        authorities,
        keys,
      ),
      /enrollment-unavailable/,
    );
    assert.equal(group.authority(reference).latest().log.length, 0);
    const issuer = await startEnrollmentRound(context, grant, roster, proposal, authorities, keys);
    const head = group.authority(reference).latest();
    const claim = item(head.log, 0);
    assert.deepEqual(claim.scope, scope);
    const messages = await prepareEnrollment(scope, Buffer.from(claim.challenge, "hex"), keys);
    const replies: Buffer[] = [];
    async function sign(index: number, message: Buffer) {
      assert.equal(index, replies.length);
      assert.deepEqual(message, item(messages, index));
      const reply = await item(devices, index).enroll(scope, message);
      replies.push(reply);
      return reply;
    }
    copyFileSync(path, path + ".initial");
    await crash(path, 5, init, sign);
    assert.equal(replies.length, 2);
    retained(path, replies);
    await assert.rejects(issuer.complete(), /enrollment-unavailable/);

    // An older journal says "approved and unused". It may neither continue
    // this round nor create a fresh signer using the same approval.
    const journalBefore = openApprovalStore(path + ".old", false, policy);
    const fresh = openCountSignerCheckpoint(path + ".other-anchor", true);
    try {
      const restored = { ...context, journal: journalBefore };
      await assert.rejects(collectEnrollmentRound(restored, noCalls), /roster.unavailable/);
      await assert.rejects(
        startEnrollmentRound(
          { ...restored, path: path + ".other", checkpoint: fresh },
          grant,
          roster,
          proposal,
          authorities,
          keys,
        ),
        /roster.unavailable/,
      );
      assert.equal(fresh.snapshot(), null);
    } finally {
      journalBefore.close();
      fresh.close();
    }
    await assert.rejects(
      collectEnrollmentRound({ ...context, path: path + ".initial" }, noCalls),
      /witness-signer-mismatch/,
    );
    await assert.rejects(
      collectEnrollmentRound(
        { ...context, account: Buffer.alloc(32, 9).toString("base64url") },
        noCalls,
      ),
      /roster.unavailable/,
    );
    await assert.rejects(
      collectEnrollmentRound(context, noCalls.toReversed()),
      /enrollment-unavailable/,
    );

    for (const field of ["definition", "roll", "code"] as const) {
      const other = { ...stage, scope: { ...scope, [field]: "00".repeat(32) } };
      await assert.rejects(
        collectEnrollmentRound({ ...context, stage: other }, noCalls),
        /enrollment-unavailable/,
      );
    }
    const changed = { ...stage, policy: { ...policy, revision: 2 } };
    await assert.rejects(
      collectEnrollmentRound({ ...context, stage: changed }, noCalls),
      /enrollment-unavailable/,
    );

    // A separate interrupted copy stopped inside a grant. It cannot adopt
    // the call, even with all original public keys and matching evidence.
    const pending = path + ".pending";
    for (const suffix of ["", ".checkpoint", ".approvals", ".group"])
      copyFileSync(path + suffix, pending + suffix);
    await crash(pending, 6, init, unexpected);
    const stuck = openCountSignerCheckpoint(pending + ".checkpoint");
    try {
      await assert.rejects(
        collectEnrollmentRound({ ...context, path: pending, checkpoint: stuck }, noCalls),
        /witness-signer-unresolved/,
      );
    } finally {
      stuck.close();
    }

    // A real proof from a different slot cannot advance the saved prefix.
    const wrong = path + ".wrong";
    copyFileSync(path, wrong);
    copyFileSync(path + ".checkpoint", wrong + ".checkpoint");
    const anchor = openCountSignerCheckpoint(wrong + ".checkpoint");
    try {
      const branch = { ...context, path: wrong, checkpoint: anchor };
      const ports = keys.map((publicKey, i) => ({
        publicKey,
        async enroll() {
          assert.equal(i, 2);
          return item(replies, 0);
        },
      }));
      await assert.rejects(collectEnrollmentRound(branch, ports), /enrollment.signature/);
      assert.equal(anchor.snapshot()?.revision, 6);
      await assert.rejects(collectEnrollmentRound(branch, noCalls), /witness-signer-unresolved/);
    } finally {
      anchor.close();
    }

    // The original branch loses the last coordinator reply too. Read back
    // every signature without a signing callback, then issue exactly once.
    await crash(path, 9, init, sign);
    assert.equal(replies.length, 4);
    retained(path, replies);
    await collectEnrollmentRound(context, noCalls);
    assert.deepEqual(group.authority(reference).latest(), head);
    const receipt = await issuer.complete();
    await assert.rejects(issuer.complete(), /enrollment-used/);
    const election = await provisionTestElection(receipt, authorities, proposal);
    assert.deepEqual(election.pins, { definition: scope.definition, election: scope.code });
    await verifyHead(election.pins, election.history);
    await assert.rejects(
      provisionTestElection(receipt, authorities, proposal),
      /unverified-enrollment/,
    );
    const authority = group.authority(reference);
    authority.change(head, null);
    await assert.rejects(collectEnrollmentRound(context, noCalls), /enrollment-unavailable/);
  } finally {
    checkpoint.close();
    journal.close();
    group.close();
  }
}

const [, , path, revision] = process.argv;
if (path && revision) await interrupt(path, revision);
else {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "sv-enrollment-round-")));
  const devices: TestDevice[] = [];
  try {
    for (let i = 0; i < 4; i++) devices.push(await openTestDevice());
    await exercise(join(dir, "round"), devices);
    console.log(
      "Enrollment resumed the approved challenge once. Stale approvals and unresolved grants stayed spent.",
    );
  } finally {
    await Promise.all(devices.map((device) => device.close()));
    rmSync(dir, { recursive: true, force: true });
  }
}
