// Exercise the assignment-recovery scenarios against two independently opened
// SQLite stores. The synthetic operation ports must never see a stale request.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openAccessCheckpoint } from "../remote/organizer/access-checkpoint.ts";
import { openApprovalStore, type PollBinding } from "../remote/organizer/approval-store.ts";
import { assignedManagement } from "../remote/organizer/assignments.ts";
import { management, pollAccess } from "../remote/organizer/management.ts";
import { bindPollAccess } from "../remote/organizer/poll-access.ts";
import type { Role, Succession } from "../remote/organizer/succession.ts";

const reference = (n: number) => Buffer.alloc(32, n).toString("base64url");
const poll: PollBinding = {
  id: "succession",
  issuer: "http://localhost:9090",
  registrar: reference(1),
  operator: reference(2),
  scope: { definition: "12".repeat(32), roll: "34".repeat(32), code: "56".repeat(32) },
  body: Buffer.of(1, 2),
  credential: Buffer.of(3, 4),
};
const actor = { issuer: poll.issuer, subject: "synthetic" };
const head = { size: 1, root: "78".repeat(32) };
const dir = mkdtempSync(join(tmpdir(), "sv-succession-"));

function open(create = false) {
  const directory = openApprovalStore(join(dir, "approvals.sqlite"), create);
  const authority = openAccessCheckpoint(join(dir, "access.sqlite"), create);
  if (create) {
    directory.stage(poll.id, poll.registrar, poll.scope);
    directory.approve(poll.id, poll.registrar, poll.scope);
    directory.bindPoll(poll);
    authority.initialize(poll);
  }
  const access = pollAccess(authority);
  function snapshot() {
    const state = access.snapshot(directory, poll);
    assert.deepEqual(directory.snapshot(poll), state);
    assert.deepEqual(authority.snapshot(poll), state);
    return state;
  }
  return {
    snapshot,
    bind: () => bind(bindPollAccess(access, directory, poll)),
    assign: (prior: Succession, role: Role, next: string) =>
      access.assign(directory, poll, prior, role, next),
    revoke: (role: Role) => access.revoke(directory, poll, role),
    invalid(prior: Succession, role: Role, next: string) {
      assert.throws(() => this.assign(prior, role, next), /invalid-succession/);
      for (const store of [directory, authority])
        assert.throws(() => store.change(poll, prior, role, next), /invalid-succession/);
      assert.deepEqual(snapshot(), prior);
    },
    stale(prior: Succession) {
      assert.throws(
        () => directory.change(poll, prior, "operator", reference(5)),
        /approval-mismatch/,
      );
      assert.throws(
        () => authority.change(poll, prior, "operator", reference(5)),
        /access-checkpoint-mismatch/,
      );
      assert.throws(() => this.assign(prior, "operator", reference(5)), /stale-succession/);
    },
    close() {
      directory.close();
      authority.close();
    },
  };
}

async function unexpected(): Promise<never> {
  throw Error("unexpected-invocation");
}

function bind(bound: ReturnType<typeof bindPollAccess>) {
  const started = Promise.withResolvers<void>();
  const resume = Promise.withResolvers<void>();
  const resolve = assignedManagement({
    issuer: poll.issuer,
    pins: { definition: poll.scope.definition, election: poll.scope.code },
    registrar: { reference: bound.registrar, port: { replace: unexpected } },
    operator: { reference: bound.operator, port: { finish: unexpected } },
  });
  const review = {
    title: "Test",
    question: "Test?",
    target: null,
    replacement: null,
    effect: null,
    head: async () => head,
  };
  const binding = management(
    async (principal, action, account) => {
      const grant = await resolve(principal, action, account);
      if (!grant) return undefined;
      if (principal.subject === "paused") {
        started.resolve();
        await resume.promise;
      }
      return grant.role === "operator"
        ? { ...grant, review, report: unexpected }
        : { ...grant, review };
    },
    (role) => bound.active(role),
    () => bound.serial(),
  );
  return { ...binding, started, resume };
}

async function takeover() {
  const host = open(true);
  const rival = open();
  const binding = host.bind();
  try {
    const initial = host.snapshot();
    assert.deepEqual(initial, {
      serial: 0,
      registrar: poll.registrar,
      operator: poll.operator,
      registrarSuccessor: null,
      operatorSuccessor: null,
    });
    host.invalid(initial, "registrar", reference(3));
    const reg = await binding.grant(actor, "replace", poll.registrar);
    const op = await binding.grant(actor, "finish", poll.operator);
    assert(reg?.role === "registrar" && reg.review);
    assert(op?.role === "operator" && op.review && op.report);
    assert.deepEqual(await op.review.head(), head);
    const pending = binding.grant({ ...actor, subject: "paused" }, "finish", poll.operator);
    await binding.started.promise;
    host.revoke("registrar");
    const withdrawn = { ...initial, serial: 1, registrar: null };
    assert.deepEqual(host.snapshot(), withdrawn);
    const competing = rival.snapshot();
    for (const account of [poll.registrar, poll.operator, "", "a".repeat(43)])
      host.invalid(withdrawn, "registrar", account);
    host.assign(withdrawn, "registrar", reference(3));
    assert.throws(() => rival.assign(competing, "registrar", reference(4)), /stale-succession/);
    const assigned = {
      ...withdrawn,
      serial: 2,
      registrar: reference(3),
      registrarSuccessor: reference(3),
    };
    assert.deepEqual(rival.snapshot(), assigned);

    // The operator never lost its role. Only the serial distinguishes these
    // callbacks and the suspended lookup from a new request by the same account.
    binding.resume.resolve();
    assert.equal(await pending, undefined);
    await assert.rejects(reg.review.head(), /stale-head/);
    await assert.rejects(reg.port.replace(head), /stale-head/);
    await assert.rejects(op.review.head(), /stale-head/);
    await assert.rejects(op.port.finish(head), /stale-head/);
    await assert.rejects(op.report(head, Buffer.of(1)), /stale-head/);
    assert.equal(await binding.grant(actor, "replace", poll.registrar), undefined);
    const fresh = await binding.grant(actor, "finish", poll.operator);
    assert(fresh?.role === "operator" && fresh.review);
    assert.deepEqual(await fresh.review.head(), head);
    await binding.drain();
    await assert.rejects(fresh.review.head(), /stale-head/);
    return assigned;
  } finally {
    binding.resume.resolve();
    await binding.drain();
    rival.close();
    host.close();
  }
}

async function retire(assigned: Succession) {
  const host = open();
  const binding = host.bind();
  try {
    assert.deepEqual(host.snapshot(), assigned);
    assert.equal(await binding.grant(actor, "replace", poll.registrar), undefined);
    assert.equal(await binding.grant(actor, "finish", reference(3)), undefined);
    const reg = await binding.grant(actor, "replace", reference(3));
    assert(reg?.role === "registrar" && reg.review);
    assert.deepEqual(await reg.review.head(), head);
    host.revoke("operator");
    await assert.rejects(reg.review.head(), /stale-head/);
    await assert.rejects(reg.port.replace(head), /stale-head/);
    const prior = { ...assigned, serial: 3, operator: null };
    assert.deepEqual(host.snapshot(), prior);
    // A plausible fork with the same serial must fail both store comparisons.
    host.stale({ ...prior, registrar: reference(4), registrarSuccessor: reference(4) });
    host.invalid(prior, "operator", reference(3));
    host.revoke("registrar");
    host.revoke("registrar");
    // The operator vacancy still exists, but the registrar changed meanwhile.
    host.stale(prior);
    const retired = { ...prior, serial: 4, registrar: null };
    assert.deepEqual(host.snapshot(), retired);
    for (const former of [poll.registrar, poll.operator, reference(3)])
      host.invalid(retired, "operator", former);
    host.invalid(retired, "registrar", reference(5));
    host.assign(retired, "operator", reference(4));
    const successor = {
      ...retired,
      serial: 5,
      operator: reference(4),
      operatorSuccessor: reference(4),
    };
    assert.deepEqual(host.snapshot(), successor);
    const rebound = host.bind();
    try {
      assert.equal(await rebound.grant(actor, "replace", poll.registrar), undefined);
      assert.equal(await rebound.grant(actor, "finish", poll.operator), undefined);
      const op = await rebound.grant(actor, "finish", reference(4));
      assert(op?.role === "operator" && op.review);
      assert.deepEqual(await op.review.head(), head);
      host.revoke("operator");
      await assert.rejects(op.port.finish(head), /stale-head/);
    } finally {
      await rebound.drain();
    }
    return { ...successor, serial: 6, operator: null };
  } finally {
    await binding.drain();
    host.close();
  }
}

try {
  const retired = await retire(await takeover());
  const host = open();
  try {
    assert.deepEqual(host.snapshot(), retired);
    for (const role of ["registrar", "operator"] as const)
      host.invalid(retired, role, reference(5));
    assert.deepEqual(host.snapshot(), retired);
  } finally {
    host.close();
  }
} finally {
  rmSync(dir, { recursive: true, force: true });
}
console.log(
  "Organizer succession, competing assignments, retired accounts and stale callbacks passed.",
);
