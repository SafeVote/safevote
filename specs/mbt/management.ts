// Replay Quint's organizer schedules against the real SQLite directory and
// management binding. Only the election operations behind the ports are stubs.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { setImmediate } from "node:timers/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { openAccessCheckpoint } from "../../remote/organizer/access-checkpoint.ts";
import { openApprovalStore, type PollBinding } from "../../remote/organizer/approval-store.ts";
import { assignedManagement } from "../../remote/organizer/assignments.ts";
import type { ManageFormat2 } from "../../remote/organizer/format2.ts";
import { management, pollAccess } from "../../remote/organizer/management.ts";
import { fieldsOf, item, itemsOf, parse } from "../../tests/helpers.ts";

function trace(dir: string, scenario: string) {
  const specs = fileURLToPath(new URL("..", import.meta.url));
  const path = join(dir, scenario + ".itf.json");
  execFileSync(
    process.execPath,
    [
      join(specs, "node_modules/@informalsystems/quint/dist/src/cli.js"),
      "test",
      "management.qnt",
      "--backend",
      "typescript",
      "--main",
      "management",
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

const poll: PollBinding = {
  id: "management",
  issuer: "https://organizer.example",
  scope: { definition: "01".repeat(32), roll: "02".repeat(32), code: "03".repeat(32) },
  registrar: Buffer.alloc(32, 4).toString("base64url"),
  operator: Buffer.alloc(32, 5).toString("base64url"),
  body: Buffer.of(6),
  credential: Buffer.of(7),
};
const actor = { issuer: poll.issuer, subject: "synthetic" };
const head = { size: 7, root: "08".repeat(32) };
const roles = ["registrar", "operator"] as const;
type Role = (typeof roles)[number];
const number = (value: number) => ({ "#bigint": String(value) });
const key = (role: Role, generation: number) => ({ role, binding: number(generation) });
type Key = ReturnType<typeof key>;
const registrar = key("registrar", 0);
const operator = key("operator", 0);
const successor = key("operator", 1);

async function replay(dir: string, scenario: "retainedRevocationTest" | "drainTest") {
  const states = trace(dir, scenario);
  const path = join(dir, scenario + ".sqlite");
  const prior = path + ".prior";
  const initial = openApprovalStore(path);
  try {
    initial.stage(poll.id, poll.registrar, poll.scope);
    initial.approve(poll.id, poll.registrar, poll.scope);
    initial.bindPoll(poll);
  } finally {
    initial.close();
  }
  copyFileSync(path, prior);
  const checkpoint = openAccessCheckpoint(path + ".access", true);
  checkpoint.initialize(poll);
  const access = pollAccess(checkpoint);
  let db = openApprovalStore(path, false);
  // The schedules have at most one suspended lookup and one running
  // operation. Pause inside the real guards so drain must track both.
  let lookupGate = Promise.withResolvers<void>();
  let operationGate = Promise.withResolvers<void>();
  let entered = false;
  const authorize = assignedManagement({
    issuer: poll.issuer,
    pins: { definition: poll.scope.definition, election: poll.scope.code },
    registrar: {
      reference: poll.registrar,
      port: {
        async replace() {
          entered = true;
          await operationGate.promise;
          return {
            position: head.size,
            root: "09".repeat(32),
            handle: "10".repeat(32),
            oldCredential: "11".repeat(32),
            newCredential: "12".repeat(32),
            effect: "void-earlier",
            history: Buffer.of(13),
          };
        },
      },
    },
    operator: {
      reference: poll.operator,
      port: {
        async finish() {
          entered = true;
          await operationGate.promise;
          return { closed: Buffer.of(14), tally: Buffer.of(15) };
        },
      },
    },
  });
  function bind(directory: typeof db) {
    return management(
      async (...args) => {
        entered = true;
        await lookupGate.promise;
        return authorize(...args);
      },
      (role) => access.active(directory, poll, role),
    );
  }
  const bindings = [bind(db)];
  const retained = new Map<Key, () => Promise<unknown>>();
  let looking: { grant: Key; work: ReturnType<ManageFormat2> } | undefined;
  let running: { grant: Key; work: Promise<unknown> } | undefined;
  let draining: Promise<void> | undefined;
  let index = 0;
  function check(started?: Key) {
    const s = item(states, index++);
    const enabled = roles.filter((role) => db.active(poll, role));
    assert.deepEqual(s["binding"], number(bindings.length - 1));
    assert.equal(s["draining"], !!draining);
    function compare(field: string, actual: Iterable<unknown>) {
      const expected = itemsOf(fieldsOf(s[field])["#set"]);
      assert.deepEqual(
        new Set(actual),
        new Set(expected),
        scenario + " state " + index + " " + field,
      );
    }
    compare("enabled", enabled);
    compare(
      "withdrawn",
      roles.filter((role) => !enabled.includes(role)),
    );
    compare("looking", looking ? [looking.grant] : []);
    compare("retained", retained.keys());
    compare("running", running ? [running.grant] : []);
    compare("started", started ? [{ grant: started, requested: started.role }] : []);
  }
  async function lookup(g: Key) {
    assert(!looking);
    lookupGate = Promise.withResolvers<void>();
    entered = false;
    const binding = item(bindings, Number(g.binding["#bigint"]));
    const work = binding.grant(actor, g.role === "registrar" ? "replace" : "finish", poll[g.role]);
    if (entered) looking = { grant: g, work };
    else assert.equal(await work, undefined);
    check(entered ? g : undefined);
  }
  async function resolve() {
    assert(looking);
    const g = looking.grant;
    lookupGate.resolve();
    const result = await looking.work;
    looking = undefined;
    if (result) {
      assert.equal(result.role, g.role);
      retained.set(
        g,
        result.role === "registrar"
          ? () => result.port.replace(head)
          : () => result.port.finish(head),
      );
    }
    check(result ? g : undefined);
  }
  async function invoke(g: Key) {
    const call = retained.get(g);
    assert(call && !running);
    operationGate = Promise.withResolvers<void>();
    entered = false;
    const work = call();
    if (entered) running = { grant: g, work };
    else await assert.rejects(work, /stale-head/);
    check(entered ? g : undefined);
  }
  async function complete() {
    assert(running);
    operationGate.resolve();
    await running.work;
    running = undefined;
    check();
  }
  function drain() {
    draining = item(bindings, 0).drain();
    check();
  }
  async function waitForWork() {
    assert(draining);
    assert.equal(await Promise.race([draining, setImmediate("pending")]), "pending");
    check();
  }
  try {
    check();
    const first = scenario === "drainTest" ? operator : registrar;
    await lookup(first);
    await resolve();
    await invoke(first);
    if (scenario === "retainedRevocationTest") {
      access.revoke(db, poll, "registrar");
      check();
      await complete();
      await invoke(registrar);
      drain();
      await draining;
      const rollback = openApprovalStore(prior, false);
      try {
        assert.throws(() => access.active(rollback, poll, "registrar"), /role-rollback/);
      } finally {
        rollback.close();
      }
      check();
    } else {
      await lookup(registrar);
      drain();
      await waitForWork();
      await complete();
      await waitForWork();
      await invoke(operator);
      await resolve();
    }
    await draining;
    db.close();
    db = openApprovalStore(path, false);
    bindings.push(bind(db));
    draining = undefined;
    check();
    if (scenario === "drainTest") {
      await invoke(operator);
      await lookup(operator);
    } else await lookup(key("registrar", 1));
    await lookup(successor);
    await resolve();
    await invoke(successor);
    assert.equal(index, states.length);
    console.log("Replayed " + index + " management states from " + scenario + ".");
  } finally {
    lookupGate.resolve();
    operationGate.resolve();
    await Promise.allSettled([looking?.work, running?.work]);
    await Promise.all(bindings.map((binding) => binding.drain()));
    db.close();
    checkpoint.close();
  }
}

const dir = mkdtempSync(join(tmpdir(), "sv-management-"));
try {
  await replay(dir, "retainedRevocationTest");
  await replay(dir, "drainTest");
} finally {
  rmSync(dir, { recursive: true, force: true });
}
