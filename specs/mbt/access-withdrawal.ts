// Replay the three durable boundaries of one role change. Only the test
// observes COMMIT, with fresh readers that cannot see an uncommitted mirror.
import assert from "node:assert/strict";
import { copyFileSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { mock } from "node:test";
import { openAccessCheckpoint } from "../../remote/organizer/access-checkpoint.ts";
import { openWithdrawal } from "../../remote/organizer/access-withdrawal.ts";
import {
  openApprovalStore,
  pollValues,
  type PollBinding,
} from "../../remote/organizer/approval-store.ts";
import { pollAccess } from "../../remote/organizer/management.ts";
import { bindPollAccess } from "../../remote/organizer/poll-access.ts";
import { readSuccession, type Role, type Succession } from "../../remote/organizer/succession.ts";
import { fieldsOf, item, textOf } from "../../tests/helpers.ts";
import { trace } from "./trace.ts";

const reference = (actor: string) => Buffer.alloc(32, actor.charCodeAt(0)).toString("base64url");
const poll: PollBinding = {
  id: "access-withdrawal",
  issuer: "https://organizer.example",
  registrar: reference("A"),
  operator: reference("B"),
  scope: { definition: "12".repeat(32), roll: "34".repeat(32), code: "56".repeat(32) },
  body: Buffer.of(1),
  credential: Buffer.of(2),
};

// Project the two role phases to the account fields, including retired successors.
function roles(value: unknown): Succession {
  const phase = (role: Role) => {
    const n = Number(fieldsOf(fieldsOf(value)[role])["#bigint"]);
    assert([0, 1, 2, 3].includes(n));
    return n;
  };
  const r = phase("registrar"),
    o = phase("operator");
  return {
    serial: r + o,
    registrar: r === 0 ? poll.registrar : r === 2 ? reference("C") : null,
    operator: o === 0 ? poll.operator : o === 2 ? reference("D") : null,
    registrarSuccessor: r >= 2 ? reference("C") : null,
    operatorSuccessor: o >= 2 ? reference("D") : null,
  };
}

function local(path: string, table: "access_checkpoint" | "poll_bindings") {
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    return readSuccession(poll, db.prepare("SELECT * FROM " + table).get());
  } finally {
    db.close();
  }
}

function copy(from: string, to: string, all = false) {
  for (const suffix of all ? ["", ".access", ".independent"] : ["", ".access"])
    copyFileSync(from + suffix, to + suffix);
}

function initialize(path: string) {
  const directory = openApprovalStore(path);
  const checkpoint = openAccessCheckpoint(path + ".access", true, { path: path + ".independent" });
  try {
    directory.stage(poll.id, poll.registrar, poll.scope);
    directory.approve(poll.id, poll.registrar, poll.scope);
    directory.bindPoll(poll);
    checkpoint.initialize(poll);
    assert(checkpoint.withdrawalId);
    return checkpoint.withdrawalId;
  } finally {
    checkpoint.close();
    directory.close();
  }
}

function replay(dir: string, scenario: string) {
  const states = trace(dir, "access-withdrawal", "accessWithdrawal", scenario + "Test");
  const path = join(dir, scenario);
  const id = initialize(path);
  copy(path, path + ".initial", true);
  let index = 0;
  function check(event: string) {
    const state = item(states, index++);
    assert.equal(state["event"], event, scenario + " state " + index);
    assert.deepEqual(local(path, "poll_bindings"), roles(state["journal"]));
    assert.deepEqual(local(path + ".access", "access_checkpoint"), roles(state["checkpoint"]));
    // The independent file only holds a digest. Check it using the real
    // custodian and the expected full assignment at this cut.
    const decision = openWithdrawal(false, { path: path + ".independent", id });
    try {
      decision.check(pollValues(poll), roles(state["authority"]));
    } finally {
      decision.close();
    }
  }
  function open<T>(
    base: string,
    work: (
      access: ReturnType<typeof pollAccess>,
      directory: ReturnType<typeof openApprovalStore>,
    ) => T,
    evidence = "current",
  ) {
    const checkpoint = openAccessCheckpoint(base + ".access", false, {
      path: base + (evidence === "missing" ? ".missing" : ".independent"),
      id: evidence === "wrong-id" ? (id[0] === "0" ? "1" : "0") + id.slice(1) : id,
    });
    const directory = openApprovalStore(base, false);
    try {
      return work(pollAccess(checkpoint), directory);
    } finally {
      directory.close();
      checkpoint.close();
    }
  }
  function change(role: Role) {
    copy(path, path + ".previous");
    const start = index;
    const interrupted = Error("interrupted");
    function observe(this: DatabaseSync, sql: string) {
      // A one-shot hook restores the native method before this call. Install
      // the next hook only after the fresh readers have closed.
      this.exec(sql);
      if (sql === "COMMIT" && this.prepare("SELECT total_changes() n").get()?.["n"] === 1) {
        const file = this.location();
        assert(file === path || file === path + ".access" || file === path + ".independent");
        check(file === path ? "journal" : file === path + ".access" ? "checkpoint" : "seal");
        if (states[index]?.["event"] === "crash") throw interrupted;
      }
      mock.method(DatabaseSync.prototype, "exec", observe, { times: 1 });
    }
    mock.method(DatabaseSync.prototype, "exec", observe, { times: 1 });
    try {
      open(path, (access, directory) => {
        const prior = access.snapshot(directory, poll);
        if (prior[role] === null)
          access.assign(directory, poll, prior, role, reference(role === "registrar" ? "C" : "D"));
        else access.revoke(directory, poll, role);
      });
    } catch (error) {
      if (error !== interrupted) throw error;
      check("crash");
    } finally {
      mock.restoreAll();
    }
    assert(index > start, "missed role commits");
  }
  function restore() {
    if (scenario === "serial" || scenario === "weakSerial") {
      // A second legitimate branch of this disposable fixture, same poll
      // and file identity. Only substitute its two local copies.
      const branch = path + ".sibling";
      copy(path + ".initial", branch, true);
      open(branch, (access, directory) => access.revoke(directory, poll, "operator"));
      copy(branch, path);
    } else if (scenario === "succession" || scenario === "operator") copy(path + ".previous", path);
    else copy(path + ".initial", path, scenario === "rollback");
    check("restore");
  }
  check("start");
  while (index < states.length) {
    const state = item(states, index);
    const role = state["role"];
    if (state["event"] === "restore") {
      restore();
      continue;
    }
    assert(role === "registrar" || role === "operator");
    if (state["event"] === "seal") {
      change(role);
      continue;
    }
    const actor = reference(textOf(state["actor"]));
    const evidence = textOf(state["evidence"]);
    const attempt = () =>
      open(
        path,
        (access, directory) => {
          const binding = bindPollAccess(access, directory, poll);
          return binding[role] === actor && binding.active(role);
        },
        evidence,
      );
    if (scenario === "weakSerial") {
      // A serial-only comparison would admit A. The actual code must stop.
      assert.equal(state["event"], "allow");
      assert.throws(attempt, /access-checkpoint-mismatch/);
    } else if (state["event"] === "allow") assert.equal(attempt(), true);
    else {
      assert.equal(state["event"], "refuse");
      assert.throws(attempt, evidence === "missing" ? /ENOENT/ : /access-checkpoint-mismatch/);
    }
    check(textOf(state["event"]));
  }
  return index;
}

const dir = realpathSync(mkdtempSync(join(tmpdir(), "sv-role-withdrawal-")));
try {
  const scenarios = [
    "active",
    "missing",
    "interrupted",
    "between",
    "restored",
    "serial",
    "succession",
    "operator",
    "weakSerial",
    "rollback",
  ];
  const total = scenarios.reduce((n, scenario) => n + replay(dir, scenario), 0);
  console.log("Replayed " + total + " access states across " + scenarios.length + " traces.");
} finally {
  rmSync(dir, { recursive: true, force: true });
}
