// Replay assignmentRecovery's role changes against SQLite.
// An older approval journal stands in for a lagging host. Replaying its missing writes
// models copyCurrent, not a recovery procedure. restartTest also closes the
// original binding and withholds each of two required files in turn.
// assignmentSigner instead keeps the role records current across a restart
// with or without the original pending admission signer's file.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  copyFileSync,
  cpSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createTestAuthorities } from "../../remote/format2/authorities.ts";
import { freshTestProposal, openTestRoll } from "../../remote/format2/enrollment.ts";
import { electionService } from "../../remote/format2/service.ts";
import { provisionTestElection } from "../../remote/format2/setup.ts";
import { openSqliteCustody } from "../../remote/format2/sqlite-custody.ts";
import { openAccessCheckpoint } from "../../remote/organizer/access-checkpoint.ts";
import { openApprovalStore, type PollBinding } from "../../remote/organizer/approval-store.ts";
import { assignedManagement } from "../../remote/organizer/assignments.ts";
import type { ManageFormat2 } from "../../remote/organizer/format2.ts";
import { bindLifecycle } from "../../remote/organizer/lifecycle.ts";
import { management, pollAccess } from "../../remote/organizer/management.ts";
import { bindPollAccess } from "../../remote/organizer/poll-access.ts";
import type { Role, Succession } from "../../remote/organizer/succession.ts";
import { openPollRecording } from "../../scripts/dev/poll-recording.ts";
import { sqlitePollBackend } from "../../scripts/dev/sqlite-poll.ts";
import { fieldsOf, item, itemsOf, parse } from "../../tests/helpers.ts";

function trace(dir: string, scenario: string, signer: boolean) {
  const specs = fileURLToPath(new URL("..", import.meta.url));
  const path = join(dir, scenario + ".itf.json");
  execFileSync(
    process.execPath,
    [
      join(specs, "node_modules/@informalsystems/quint/dist/src/cli.js"),
      "test",
      "assignment-recovery.qnt",
      "--backend",
      "typescript",
      "--main",
      signer ? "assignmentSigner" : "assignmentRecovery",
      "--match",
      "^" + scenario + "$",
      "--out-itf",
      path,
    ],
    { cwd: specs, timeout: 30000 },
  );
  return itemsOf(fieldsOf(parse(readFileSync(path, "utf8")))["states"]).map((entry) => {
    const state = fieldsOf(entry);
    return { roles: fieldsOf(state["s"]), saved: state["saved"] };
  });
}

const accounts = ["A", "B", "C", "D"] as const;
type Account = (typeof accounts)[number];
const reference = (account: Account) =>
  Buffer.alloc(32, account.charCodeAt(0)).toString("base64url");
const proposal = freshTestProposal();
async function provision() {
  const authorities = createTestAuthorities();
  const roll = await openTestRoll(proposal, authorities);
  try {
    const election = await provisionTestElection(roll.keys, authorities, proposal);
    return { election, scope: roll.keys.scope };
  } finally {
    await roll.close();
  }
}
const { election, scope } = await provision();
const poll: PollBinding = {
  id: "assignment-recovery",
  issuer: "https://organizer.example",
  scope,
  registrar: reference("A"),
  operator: reference("B"),
  body: election.reissue,
  credential: election.replacement.credential,
};
function journal(path: string, backup?: string, approved = poll) {
  const db = openApprovalStore(path);
  try {
    db.stage(approved.id, approved.registrar, approved.scope);
    db.approve(approved.id, approved.registrar, approved.scope);
    db.bindPoll(approved);
  } finally {
    db.close();
  }
  if (backup) copyFileSync(path, backup);
  return openApprovalStore(path, false);
}

const integer = (value: number) => ({ "#bigint": String(value) });
function holder(value: string | null) {
  if (value === null) return "";
  const account = accounts.find((name) => reference(name) === value);
  assert(account);
  return account;
}
function model(snapshot: Succession) {
  return {
    registrar: holder(snapshot.registrar),
    operator: holder(snapshot.operator),
    registrarSuccessor: holder(snapshot.registrarSuccessor),
    operatorSuccessor: holder(snapshot.operatorSuccessor),
    serial: integer(snapshot.serial),
  };
}
function key(role: Role, account: Account, serial: number, host: number) {
  return { role, account, serial: integer(serial), host: integer(host) };
}
async function forbidden(): Promise<never> {
  assert.fail("a stale grant reached the election");
}

// Interrupt the original supervisor after both replies were saved but before
// the recorder received the note. Reopening must find that signer's file.
async function interrupted(source: string) {
  const { pins, history, votingKeyDigest, canvassKeyDigest, checkpointKeys } = election;
  let calls = 0;
  function unavailable(): never {
    calls++;
    throw Error("unexpected new signature or timestamp");
  }
  function custody(folder: string) {
    const authority = openSqliteCustody(join(folder, "reservation.sqlite"), pins);
    try {
      return authority.snapshot();
    } finally {
      authority.close();
    }
  }
  function open(folder: string, restart: boolean) {
    const keys = restart
      ? {
          ...checkpointKeys,
          now: unavailable,
          intake: { publicKey: checkpointKeys.intake.publicKey, sign: unavailable },
          witness: { publicKey: checkpointKeys.witness.publicKey, sign: unavailable },
        }
      : checkpointKeys;
    return openPollRecording(
      folder,
      pins,
      history,
      sqlitePollBackend(join(folder, "primary.sqlite")),
      restart,
      votingKeyDigest,
      canvassKeyDigest,
      keys,
    );
  }
  const original = await open(source, false);
  try {
    const head = await original.store.head();
    let note: Uint8Array | undefined;
    await assert.rejects(
      original.store.reissue(head, poll.body, poll.credential, async (text) => {
        note = await original.witness(text);
        throw Error("reply-lost");
      }),
      /reply-lost/,
    );
    assert(note);
    const anchor = custody(source);
    assert.equal(anchor.signer?.revision, 5);
    assert.equal(anchor.winner, null);
    assert.deepEqual(anchor.pending, {
      position: head.size,
      payload: poll.body,
      credential: poll.credential,
    });
    // Each scenario receives a private copy after all handles close. Start
    // both controls with exactly the same reservation, signatures and clock.
    return (folder: string) => {
      cpSync(source, folder, { recursive: true, force: false, errorOnExist: true });
      return {
        unchanged() {
          assert.deepEqual(custody(folder), anchor);
          assert.equal(calls, 0);
        },
        calls: () => calls,
        signer: join(folder, "admission-" + head.size + "-signer.sqlite"),
        reopen: () => open(folder, true),
        head,
        note,
      };
    };
  } finally {
    original.close();
  }
}

// Move only stopped files. The host must not initialize a new copy on failure.
async function withhold(path: string, attempt: () => Promise<unknown>, message: RegExp) {
  renameSync(path, path + ".held");
  try {
    await assert.rejects(attempt(), message);
    assert(!existsSync(path));
  } finally {
    renameSync(path + ".held", path);
  }
}

async function replay(
  dir: string,
  scenario: string,
  snapshot: Awaited<ReturnType<typeof interrupted>>,
) {
  const signer = scenario.startsWith("signer");
  const states = trace(dir, scenario, signer);
  const path = join(dir, scenario);
  const pending = signer ? snapshot(path + ".recording") : undefined;
  let disk = journal(path + ".disk", path + ".backup");
  let writer = journal(path + ".journal");
  const separate = path + ".withdrawal";
  let checkpoint = openAccessCheckpoint(
    path + ".access",
    true,
    signer ? { path: separate } : undefined,
  );
  checkpoint.initialize(poll);
  const id = checkpoint.withdrawalId;
  assert(!signer || id);
  const protection = id ? { path: separate, id } : undefined;
  const initial = disk.snapshot(poll);
  const updates = pollAccess(checkpoint);
  const writes: { prior: Succession; role: Role; next: string | null }[] = [];
  let access = pollAccess(checkpoint);
  const bindings: ReturnType<typeof management>[] = [];
  function bind() {
    const live = bindPollAccess(access, disk, poll);
    const authorize = assignedManagement({
      issuer: poll.issuer,
      pins: { definition: poll.scope.definition, election: poll.scope.code },
      registrar: { reference: live.registrar, port: { replace: forbidden } },
      operator: { reference: live.operator, port: { finish: forbidden } },
    });
    return protect(live, authorize);
  }
  function protect(live: ReturnType<typeof bindPollAccess>, authorize: ManageFormat2) {
    const result = management(
      authorize,
      (role) => live.active(role),
      () => live.serial(),
    );
    bindings.push(result);
    return result;
  }

  let host = 0;
  let binding: ReturnType<typeof management> | undefined;
  let retained: ReturnType<typeof key> | undefined;
  let invoke: (() => Promise<unknown>) | undefined;
  let index = 0;
  // Observe the local copy under its own original accounts. The supervisor
  // must still use the separately retained poll when deciding whether to open.
  function localCopy(original: PollBinding | null) {
    if (original) return model(disk.snapshot(original));
    assert(!existsSync(path + ".disk"));
    return {
      serial: integer(-1),
      registrar: "",
      operator: "",
      registrarSuccessor: "",
      operatorSuccessor: "",
    };
  }
  function check(opened = false, admitted = false, original: PollBinding | null = poll) {
    const { roles: state, saved } = item(states, index++);
    if (pending) assert.equal(existsSync(pending.signer), saved);
    const authority = checkpoint.snapshot(poll);
    assert.deepEqual(writer.snapshot(poll), authority);
    const roles = ["registrar", "operator"] as const;
    const withdrawn = roles.filter((role) => authority[role] !== poll[role]);
    const retired = new Set<Account>();
    for (const role of roles) {
      const successor = holder(
        authority[role === "registrar" ? "registrarSuccessor" : "operatorSuccessor"],
      );
      if (successor && authority[role] === null) retired.add(successor);
    }
    const members = (name: string) => new Set(itemsOf(fieldsOf(state[name])["#set"]));
    const grants = retained ? [retained] : [];
    assert.deepEqual(
      {
        authority: model(authority),
        disk: localCopy(original),
        host: integer(host),
        ready: !!binding,
        retained: { "#set": grants },
        writes: integer(writes.length),
        withdrawn: new Set(withdrawn),
        retired,
        opened,
        admitted: { "#set": admitted ? grants : [] },
      },
      { ...state, withdrawn: members("withdrawn"), retired: members("retired") },
      scenario + " state " + index,
    );
  }

  function copyCurrent() {
    // Keep the binding that issued the old grant alive. Its callback must
    // reject the new serial even when the role has become active again.
    for (const { prior, role, next } of writes.slice(disk.snapshot(poll).serial))
      disk.change(poll, prior, role, next);
    binding = undefined;
    check();
  }
  function recover() {
    try {
      binding = bind();
    } catch (error) {
      assert(error instanceof Error && error.message === "role-rollback");
      binding = undefined;
    }
    check(!!binding);
  }
  async function issue(role: Role, account: Account) {
    if (!binding) {
      assert.throws(bind, /role-rollback/);
      check();
      return undefined;
    }
    const grant = await binding.grant(
      { issuer: poll.issuer, subject: account },
      role === "registrar" ? "replace" : "finish",
      reference(account),
    );
    if (grant) {
      assert.equal(grant.role, role);
      retained = key(grant.role, account, disk.snapshot(poll).serial, host);
      const head = { size: 1, root: "06".repeat(32) };
      invoke =
        grant.role === "registrar" ? () => grant.port.replace(head) : () => grant.port.finish(head);
    }
    check(false, !!grant);
    return grant;
  }
  function revoke(role: Role) {
    const prior = writer.snapshot(poll);
    updates.revoke(writer, poll, role);
    writes.push({ prior, role, next: null });
    check();
  }
  function assign(role: Role, account: Account, refused = false) {
    const prior = writer.snapshot(poll);
    const run = () => updates.assign(writer, poll, prior, role, reference(account));
    if (refused) assert.throws(run, /invalid-succession/);
    else {
      run();
      writes.push({ prior, role, next: reference(account) });
    }
    check();
  }
  async function restartDirectory() {
    assert(binding);
    await binding.drain();
    binding = undefined;
    host++;
    disk.close();
    checkpoint.close();
    checkpoint = openAccessCheckpoint(path + ".access", false, protection);
    access = pollAccess(checkpoint);
  }
  async function swapped() {
    // A complete, internally consistent approval for the same election
    // and serial, with the two original account references exchanged.
    const other = { ...poll, registrar: poll.operator, operator: poll.registrar };
    journal(path + ".swapped", undefined, other).close();
    await restartDirectory();
    renameSync(path + ".swapped", path + ".disk");
    disk = openApprovalStore(path + ".disk", false);
    check(false, false, other);
    assert.throws(bind, /approval-mismatch/);
    // Even trusting the swapped file for both roles cannot pass the checkpoint.
    assert.throws(() => bindPollAccess(access, disk, other), /access-checkpoint-mismatch/);
    check(false, false, other);
  }
  async function lostCopy() {
    revoke("operator");
    // Retain a complete post-withdrawal copy before losing the local journal.
    // Never reconstruct an approval or its signed request from role fields.
    writer.close();
    copyFileSync(path + ".journal", path + ".retained");
    writer = openApprovalStore(path + ".journal", false);
    await restartDirectory();
    rmSync(path + ".disk");
    check(false, false, null);
    assert.throws(() => openApprovalStore(path + ".disk", false), { code: "ENOENT" });
    check(false, false, null);
    copyFileSync(path + ".retained", path + ".disk");
    disk = openApprovalStore(path + ".disk", false);
    check();
    recover();
    await issue("operator", "B");
    await issue("registrar", "A");
  }
  async function restart() {
    assert(binding);
    const original = binding;
    const grant = await issue("registrar", "A");
    assert(grant?.role === "registrar");
    const saved = pending ?? snapshot(path + ".recording");
    if (pending) {
      revoke("registrar");
      assign("registrar", "C");
    } else {
      // A retained registrar grant cannot invoke the operator's method.
      assert(!("finish" in grant.port));
      check();
    }
    await restartDirectory();
    if (pending) {
      // The supervisor restarts with the complete current journal. A role
      // mismatch must not be the reason that the recording fails to open.
      writer.close();
      copyFileSync(path + ".journal", path + ".disk");
      writer = openApprovalStore(path + ".journal", false);
      if (scenario !== "signerRetainedTest") rmSync(saved.signer);
    }
    disk = openApprovalStore(path + ".disk", false);
    check();

    // Reconnect in supervisor order: access, recording, recovery, lifecycle.
    // An unavailable checkpoint must stop even with unchanged assignments.
    const accessPath = path + ".access";
    async function reconnect() {
      const held = openAccessCheckpoint(accessPath, false, protection);
      let recording: Awaited<ReturnType<typeof saved.reopen>> | undefined;
      try {
        const live = bindPollAccess(pollAccess(held), disk, poll);
        recording = await saved.reopen();
        const { store, witness } = recording;
        let replayed = 0;
        const recovered = await store.recoverPoll(
          election.history,
          poll.body,
          poll.credential,
          async (text) => {
            replayed++;
            const note = await witness(text);
            assert.deepEqual(note, saved.note);
            return note;
          },
        );
        assert.equal(replayed, 1);
        assert(recovered.replacement);
        assert.deepEqual(recovered.replacement.before, saved.head);
        const service = electionService(store, witness);
        const authorize = await bindLifecycle({
          issuer: poll.issuer,
          pins: election.pins,
          title: proposal.title,
          question: proposal.question,
          head: service.voter.head,
          registrar: {
            reference: live.registrar,
            body: poll.body,
            credential: poll.credential,
            completed: recovered.replacement,
            replace: service.registrar.replace,
          },
          operator: { reference: live.operator, finish: forbidden },
        });
        return {
          held,
          recording,
          ready: protect(live, authorize),
          expected: recovered.replacement.result,
        };
      } catch (error) {
        recording?.close();
        held.close();
        throw error;
      }
    }
    const before = { size: saved.head.size, root: saved.head.root };
    if (!pending) {
      checkpoint.close();
      try {
        await withhold(accessPath, reconnect, /ENOENT/);
      } finally {
        checkpoint = openAccessCheckpoint(accessPath, false, protection);
      }
      check();
      await withhold(saved.signer, reconnect, /witness-signer-mismatch/);
      check();
    } else if (!existsSync(saved.signer)) {
      async function stopped() {
        const live = bindPollAccess(access, disk, poll);
        assert.equal(live.registrar, reference("C"));
        assert(live.active("registrar"));
        await assert.rejects(reconnect(), /witness-signer-mismatch/);
        assert(!existsSync(saved.signer));
        saved.unchanged();
      }
      await stopped();
      if (scenario === "signerRolesOnlyTest") {
        // The production path just refused. Only the weaker, role-only
        // binding can grant C the port. Its election callback is forbidden.
        binding = bind();
        check(true);
        assert(await issue("registrar", "C"));
      } else {
        check();
        await assert.rejects(grant.port.replace(before), /stale-head/);
        check();
        await stopped();
        check();
        assert.equal(binding, undefined);
        assert.equal(
          await original.grant({ issuer: poll.issuer, subject: "C" }, "replace", reference("C")),
          undefined,
        );
        check();
      }
      saved.unchanged();
      return;
    }
    const resumed = await reconnect();
    try {
      checkpoint.close();
      checkpoint = resumed.held;
      binding = resumed.ready;
      check(true);
      await assert.rejects(grant.port.replace(before), /stale-head/);
      check();
      const fresh = await issue("registrar", pending ? "C" : "A");
      assert(fresh?.role === "registrar" && fresh.review);
      assert.deepEqual(await fresh.review.head(), before);
      assert.deepEqual(await fresh.port.replace(before), resumed.expected);
      assert.equal(saved.calls(), 0);
    } finally {
      await resumed.ready.drain();
      resumed.recording.close();
    }
  }
  try {
    binding = bind();
    check(true);
    if (scenario === "successionTest") {
      await issue("registrar", "A");
      assign("registrar", "C", true);
      revoke("registrar");
      assert(invoke);
      await assert.rejects(invoke(), /role-rollback/);
      check();
      assign("registrar", "C");
      copyCurrent();
      recover();
      await assert.rejects(invoke(), /stale-head/);
      check();
      await issue("registrar", "A");
      await issue("registrar", "C");
    } else if (scenario === "restartTest" || signer) {
      await restart();
    } else if (scenario === "sameSerialTest") {
      await swapped();
    } else if (scenario === "lostCopyTest") {
      await lostCopy();
    } else if (scenario === "retirementTest") {
      revoke("registrar");
      assign("registrar", "C");
      copyCurrent();
      recover();
      await issue("registrar", "C");
      revoke("registrar");
      copyCurrent();
      recover();
      assert(invoke);
      await assert.rejects(invoke(), /stale-head/);
      check();
      assign("registrar", "D", true);
      revoke("operator");
      assign("operator", "C", true);
      assign("operator", "D");
    } else if (scenario === "competingUpdatesTest") {
      revoke("operator");
      // The competing registrar withdrawal saw the original operator.
      assert.throws(
        () => checkpoint.change(poll, initial, "registrar", null),
        /access-checkpoint-mismatch/,
      );
      assert.throws(() => writer.change(poll, initial, "registrar", null), /approval-mismatch/);
      check();
      assign("operator", "C");
      revoke("registrar");
      assign("registrar", "C", true);
      assign("registrar", "D");
    } else {
      assert.equal(scenario, "rollbackTest");
      revoke("operator");
      copyCurrent();
      host++;
      disk.close();
      disk = openApprovalStore(path + ".backup", false);
      access = pollAccess(checkpoint);
      check();
      recover();
      await issue("operator", "B");
      copyCurrent();
      recover();
      await issue("operator", "B");
      await issue("registrar", "A");
    }
    assert.equal(index, states.length);
    console.log("Replayed " + index + " assignment states from " + scenario + ".");
  } finally {
    await Promise.all(bindings.map((live) => live.drain()));
    checkpoint.close();
    writer.close();
    disk.close();
  }
}

const dir = mkdtempSync(join(tmpdir(), "sv-assignment-"));
try {
  const snapshot = await interrupted(mkdtempSync(join(dir, "original-")));
  for (const scenario of [
    "successionTest",
    "competingUpdatesTest",
    "restartTest",
    "sameSerialTest",
    "lostCopyTest",
    "rollbackTest",
    "retirementTest",
    "signerLostTest",
    "signerRetainedTest",
    "signerRolesOnlyTest",
  ])
    await replay(dir, scenario, snapshot);
} finally {
  rmSync(dir, { recursive: true, force: true });
}
