// Exercise the actual office handout, including the signed link across an
// observer key change. The browser verifier uses these same native cases.
import assert from "node:assert/strict";
import { hash } from "node:crypto";
import { approvalFileLimit } from "../clients/typescript/observer-input.ts";
import { runPublicVerifier } from "../clients/typescript/public-input.ts";
import { verifyObserverApproval } from "../clients/typescript/safevote.ts";
import { fieldsOf, item, parse, textOf } from "./helpers.ts";
import { observerFixture, observerHandout, observerRotation } from "./observer-fixture.ts";

const executable = ".lake/build/bin/safevote";
const limit = 32 + 8192;
interface ApprovalCase {
  label: string;
  mode: "test" | "live";
  definition: string;
  election: string;
  input: Buffer;
  reply: string;
}

function packet(file: Buffer, digest = hash("sha256", file)) {
  return Buffer.concat([Buffer.from(digest, "hex"), file]);
}

export function observerApprovalCases(
  rotation: ReturnType<typeof observerRotation> = observerRotation(),
): ApprovalCase[] {
  const { definition, election, first, prefixes } = rotation;
  const second = observerFixture(rotation, item(prefixes, 0), first.collectedAt);
  assert.notEqual(first.code, second.code);
  const successor = observerHandout(rotation, second, first);
  const initial = successor.previous;
  assert(initial);
  const original = fieldsOf(parse(initial.handout.toString()));
  const officeKey = textOf(original["officeKey"]);
  const signed = fieldsOf(parse(successor.handout.toString()));
  const cases: ApprovalCase[] = [];
  function check(
    label: string,
    input: Buffer,
    reply: string,
    override: Partial<Pick<ApprovalCase, "definition" | "election" | "mode">> = {},
  ) {
    const scope = { mode: "test" as const, definition, election, ...override };
    const command = ["verify-observer-approval", scope.mode, scope.definition, scope.election];
    const result = runPublicVerifier(executable, command, input);
    assert.ifError(result.error);
    assert.equal(result.stderr.length, 0, label);
    assert.equal(result.stdout.toString(), reply + "\n", label);
    assert.equal(result.status, reply.startsWith("refuse ") ? 1 : 0, label);
    cases.push({ label, ...scope, input, reply });
  }
  for (const [copy, observer, previous] of [
    [initial, first, ""],
    [successor, second, initial.digest],
  ] as const) {
    assert.equal(copy.digest, hash("sha256", copy.handout));
    check(
      "signed office revision " + copy.revision,
      packet(copy.handout, copy.digest),
      JSON.stringify({
        check: "observer-approval",
        fingerprint: copy.digest,
        identity: observer.identity,
        observerCode: observer.code,
        officeKey,
        previous,
        revision: copy.revision,
        source: observer.source,
      }),
    );
  }
  const current = packet(successor.handout, successor.digest);
  check("stale handout", packet(initial.handout, successor.digest), "refuse observer.identity");
  check("stale fingerprint", packet(successor.handout, initial.digest), "refuse observer.identity");
  const malformed = "refuse observer.attestation";
  const unsigned = "refuse observer.signature";
  // Re-pin each mutation. A digest failure would mask the signature,
  // canonicalization, key separation or revision check under test.
  const changed = (edit: Record<string, unknown>) =>
    packet(Buffer.from(JSON.stringify({ ...signed, ...edit }) + "\n"));
  check("changed notice", changed({ notice: original["notice"] }), malformed);
  check("changed signature", changed({ signature: original["signature"] }), unsigned);
  check("changed office key", changed({ officeKey: original["observerKey"] }), unsigned);
  check("same office and observer", changed({ officeKey: signed["observerKey"] }), malformed);
  check("changed observer key", changed({ observerKey: original["observerKey"] }), malformed);
  check(
    "changed observer and notice",
    changed({
      observerKey: original["observerKey"],
      notice: original["notice"],
    }),
    unsigned,
  );
  check("changed previous approval", changed({ previousSha256: successor.digest }), unsigned);
  check("missing predecessor", changed({ previousSha256: undefined }), malformed);
  check("revision one with predecessor", changed({ revision: 1 }), malformed);
  check("revision zero", changed({ revision: 0 }), malformed);
  check(
    "last valid revision needs signature",
    changed({ revision: Number.MAX_SAFE_INTEGER }),
    unsigned,
  );
  check("unsafe revision", changed({ revision: Number.MAX_SAFE_INTEGER + 1 }), malformed);
  check("missing final LF", packet(successor.handout.subarray(0, -1)), malformed);
  check("extra final LF", packet(Buffer.concat([successor.handout, Buffer.of(10)])), malformed);
  check("changed definition pin", current, malformed, { definition: election });
  check("changed election code", current, malformed, { election: definition });
  check("test approval in live mode", current, "refuse invalid-arguments", { mode: "live" });
  check("empty", Buffer.alloc(0), "refuse invalid-wire");
  check("short fingerprint", current.subarray(0, 31), "refuse invalid-wire");
  check("missing approval", current.subarray(0, 32), "refuse invalid-wire");
  check("exact file cap", packet(Buffer.alloc(8192)), malformed);
  return cases;
}

if (import.meta.main) {
  const cases = observerApprovalCases();
  for (const c of cases) {
    const pin = Buffer.from(c.definition, "hex");
    const code = Buffer.from(c.election, "hex");
    const view = Buffer.concat([Buffer.of(0), c.input, Buffer.of(0)]).subarray(1, -1);
    const pending = verifyObserverApproval(executable, c.mode, pin, code, view);
    pin.fill(0);
    code.fill(0);
    view.fill(0);
    assert.equal(Buffer.from(await pending).toString(), c.reply, c.label);
  }
  assert.equal(32 + approvalFileLimit, limit);
  const valid = item(cases, 0);
  const pin = Buffer.from(valid.definition, "hex");
  const code = Buffer.from(valid.election, "hex");
  const over = Buffer.alloc(limit + 1);
  const result = runPublicVerifier(
    executable,
    ["verify-observer-approval", "test", valid.definition, valid.election],
    over,
  );
  assert.ifError(result.error);
  assert.equal(result.status, 1);
  assert.equal(result.stdout.toString(), "refuse limits.exceeded\n");
  for (const [definition, election, input] of [
    [pin.subarray(1), code, valid.input],
    [pin, Buffer.alloc(33), valid.input],
    [pin, code, over],
  ] as const)
    await assert.rejects(
      verifyObserverApproval(executable, "test", definition, election, input),
      RangeError,
    );
  console.log("Native and Node office handout checks passed:", cases.length);
}
