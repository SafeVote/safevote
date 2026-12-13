import assert from "node:assert/strict";
import { setImmediate } from "node:timers/promises";
import { assignedManagement } from "../remote/organizer/assignments.ts";
import { management } from "../remote/organizer/management.ts";

const issuer = "https://organizer.example";
const pins = { definition: "12".repeat(32), election: "34".repeat(32) };
const original = { ...pins };
const first = Buffer.alloc(32, 7).toString("base64url");
const second = Buffer.alloc(32, 8).toString("base64url");
const actor = { issuer, subject: "synthetic" };
async function unavailable(): Promise<never> {
  throw Error("not-invoked");
}
const config = {
  issuer,
  pins,
  registrar: { reference: first, port: { replace: unavailable } },
  operator: { reference: second, port: { finish: unavailable } },
};
for (const invalid of ["http://organizer.example", issuer + "/", "null", ""])
  assert.throws(() => assignedManagement({ ...config, issuer: invalid }), /invalid-issuer/);
assert.throws(
  () => assignedManagement({ ...config, pins: { ...pins, definition: "123" } }),
  /invalid-pin/,
);
for (const reference of ["", first, second.slice(0, -1) + "!", "a".repeat(43)])
  assert.throws(
    () => assignedManagement({ ...config, operator: { reference, port: config.operator.port } }),
    /invalid-assignment/,
  );
const grant = assignedManagement(config);
config.registrar.reference = second;
pins.definition = "56".repeat(32);
assert.equal(
  await grant({ ...actor, issuer: "https://other.example" }, "replace", first),
  undefined,
);
assert.equal(await grant(actor, "replace", second), undefined);
assert.equal(await grant(actor, "finish", first), undefined);
const replacement = await grant(actor, "replace", first);
const close = await grant(actor, "finish", second);
assert(replacement?.role === "registrar" && close?.role === "operator");
assert.deepEqual(replacement.pins, original);
assert.deepEqual(close.pins, original);
assert.deepEqual(Object.keys(replacement.port), ["replace"]);
assert.deepEqual(Object.keys(close.port), ["finish"]);
assert(
  Object.isFrozen(replacement.pins) &&
    Object.isFrozen(replacement.port) &&
    Object.isFrozen(close.port),
);

// Two independent bindings can receive the same immutable grants. Revoking
// one role must leave the other role and the other binding usable.
const head = { size: 7, root: "ab".repeat(32) };
const review = Object.freeze({
  title: "Test",
  question: "Test?",
  target: null,
  replacement: null,
  effect: null,
  head: async () => head,
});
const registrar = Object.freeze({
  ...replacement,
  review: Object.freeze({
    ...review,
    target: "cd".repeat(32),
    replacement: "ef".repeat(32),
    effect: "void-earlier" as const,
  }),
});
const outcome = { closed: Buffer.of(1), tally: Buffer.of(2) };
const operator = Object.freeze({
  ...close,
  review,
  port: Object.freeze({ finish: async () => outcome }),
  report: async () => ({ counted: 0, totals: [0, 0] }),
});
let lookups = 0;
const active = { registrar: true, operator: true };
const binding = management(
  async (_, action) => {
    lookups++;
    return action === "replace" ? registrar : operator;
  },
  (role) => active[role],
);
const other = management(
  async (_, __, reference) => (reference === first ? registrar : operator),
  () => true,
);
const reg = await binding.grant(actor, "replace", first);
const op = await binding.grant(actor, "finish", second);
const independent = await other.grant(actor, "finish", second);
assert(reg?.role === "registrar" && reg.review);
assert(op?.role === "operator" && op.review && op.report);
assert(independent?.role === "operator" && independent.review && independent.report);
assert.equal(reg.review.target, registrar.review.target);
active.registrar = false;
assert.equal(await binding.grant(actor, "replace", first), undefined);
assert.equal(lookups, 2);
await assert.rejects(reg.review.head(), /stale-head/);
await assert.rejects(reg.port.replace(head), /stale-head/);
assert.deepEqual(await op.review.head(), head);
assert.deepEqual(await op.port.finish(head), outcome);
active.operator = false;
assert.equal(await binding.grant(actor, "finish", second), undefined);
assert.equal(lookups, 2);
await assert.rejects(op.review.head(), /stale-head/);
await assert.rejects(op.port.finish(head), /stale-head/);
await assert.rejects(op.report(head, outcome.tally), /stale-head/);
await binding.drain();
assert.deepEqual(await independent.review.head(), head);
assert.deepEqual(await independent.port.finish(head), outcome);
assert.deepEqual(await independent.report(head, outcome.tally), { counted: 0, totals: [0, 0] });
assert.equal(await other.grant(actor, "replace", second), undefined);
assert.equal(await other.grant(actor, "finish", first), undefined);
await other.drain();

async function stillWaiting(drain: Promise<void>) {
  assert.equal(await Promise.race([drain, setImmediate("waiting")]), "waiting");
}

// Withhold authorization until the requested role is revoked or the
// binding retires. Neither resolution may release a usable grant.
for (const retire of [false, true]) {
  const started = Promise.withResolvers<void>();
  const resume = Promise.withResolvers<void>();
  let enabled = true;
  const pending = management(
    async () => {
      started.resolve();
      await resume.promise;
      return registrar;
    },
    () => enabled,
  );
  const lookup = pending.grant(actor, "replace", first);
  await started.promise;
  if (!retire) enabled = false;
  const draining = retire ? pending.drain() : undefined;
  if (draining) await stillWaiting(draining);
  resume.resolve();
  assert.equal(await lookup, undefined);
  await (draining ?? pending.drain());
}

// Drain must wait for all started callbacks, including one that fails.
const finish = Promise.withResolvers<typeof outcome>();
const report = Promise.withResolvers<{ counted: number; totals: number[] }>();
const retained = management(
  async () => ({
    ...operator,
    port: { finish: () => finish.promise },
    report: () => report.promise,
  }),
  () => true,
);
const last = await retained.grant(actor, "finish", second);
assert(last?.role === "operator" && last.review && last.report);
const finishing = assert.rejects(last.port.finish(head), /close-failed/);
const reporting = last.report(head, outcome.tally);
const done = retained.drain();
assert.equal(await retained.grant(actor, "finish", second), undefined);
await assert.rejects(last.review.head(), /stale-head/);
finish.reject(Error("close-failed"));
await finishing;
await stillWaiting(done);
report.resolve({ counted: 0, totals: [0, 0] });
await reporting;
await done;
await assert.rejects(last.port.finish(head), /stale-head/);
await assert.rejects(last.report(head, outcome.tally), /stale-head/);
console.log(
  "Organizer assignments, independent role revocation and draining outstanding requests passed.",
);
