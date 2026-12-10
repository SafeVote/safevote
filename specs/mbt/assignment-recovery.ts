// Replay assignmentRecovery's role changes against SQLite.
// An older approval journal stands in for a lagging host. Replaying its missing writes
// models copyCurrent, not a recovery procedure. The checkpoint stays available.
// Missing signers, independent custody and cold restoration are out of scope.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { openAccessCheckpoint } from "../../remote/organizer/access-checkpoint.ts";
import { openApprovalStore, type PollBinding } from "../../remote/organizer/approval-store.ts";
import { assignedManagement } from "../../remote/organizer/assignments.ts";
import { management, pollAccess } from "../../remote/organizer/management.ts";
import { bindPollAccess } from "../../remote/organizer/poll-access.ts";
import type { Role, Succession } from "../../remote/organizer/succession.ts";
import { fieldsOf, item, itemsOf, parse } from "../../tests/helpers.ts";

function trace(dir: string, scenario: string) {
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
      "assignmentRecovery",
      "--match",
      "^" + scenario + "$",
      "--out-itf",
      path,
    ],
    { cwd: specs, timeout: 30000 },
  );
  return itemsOf(fieldsOf(parse(readFileSync(path, "utf8")))["states"]).map((state) =>
    fieldsOf(fieldsOf(state)["s"]),
  );
}

const accounts = ["A", "B", "C", "D"] as const;
type Account = (typeof accounts)[number];
const reference = (account: Account) =>
  Buffer.alloc(32, account.charCodeAt(0)).toString("base64url");
const poll: PollBinding = {
  id: "assignment-recovery",
  issuer: "https://organizer.example",
  scope: { definition: "01".repeat(32), roll: "02".repeat(32), code: "03".repeat(32) },
  registrar: reference("A"),
  operator: reference("B"),
  body: Buffer.of(4),
  credential: Buffer.of(5),
};
function journal(path: string, backup?: string) {
  const db = openApprovalStore(path);
  try {
    db.stage(poll.id, poll.registrar, poll.scope);
    db.approve(poll.id, poll.registrar, poll.scope);
    db.bindPoll(poll);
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

async function replay(dir: string, scenario: string) {
  const states = trace(dir, scenario);
  const path = join(dir, scenario);
  let disk = journal(path + ".disk", path + ".backup");
  const writer = journal(path + ".journal");
  const checkpoint = openAccessCheckpoint(path + ".access", true);
  checkpoint.initialize(poll);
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
  function check(opened = false, admitted = false) {
    const state = item(states, index++);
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
        disk: model(disk.snapshot(poll)),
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
      return;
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
  for (const scenario of [
    "successionTest",
    "competingUpdatesTest",
    "rollbackTest",
    "retirementTest",
  ])
    await replay(dir, scenario);
} finally {
  rmSync(dir, { recursive: true, force: true });
}
