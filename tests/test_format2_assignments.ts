import assert from "node:assert/strict";
import { assignedManagement } from "../remote/organizer/assignments.ts";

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
console.log(
  "Organizer assignments bind distinct references to a single issuer, operation and pinned election.",
);
