import assert from "node:assert/strict";
import { hash } from "node:crypto";
import { definitionFixture, frameDefinition } from "./definition-fixture.ts";
import { item } from "./helpers.ts";
import { decode, encode, type Value } from "./reference/cbor.ts";
import type { WireCase } from "./wire-case.ts";

export function policyCases(): WireCase[] {
  const { view, pin, election, raw } = definitionFixture();
  // The signed checkpoint just before the ballot covers both amendments.
  const prefix = { ...view, note: raw(55), entries: view.entries.slice(0, -1) };
  const args = ["verify-definition", "test", pin, election];
  const cases: WireCase[] = [
    { id: "policy-amended-prefix", args, input: frameDefinition(prefix) },
    {
      id: "policy-history-before-first",
      args,
      input: frameDefinition({ ...prefix, prior: [prefix.locked] }),
      refusal: "definition.history",
    },
  ];

  const limits = { depth: 16, size: 16 << 20 };
  const decoded = decode(limits, prefix.locked);
  assert(decoded.ok && Array.isArray(decoded.value));
  const fields: readonly Value[] = decoded.value;
  const policy = item(fields, 11);
  assert(Array.isArray(policy));
  // The four declaration changes follow test_rule_registry.ts. Each input
  // keeps the signed log intact and repins the changed definition to reach
  // its policy reader. The altered definitions have no issuer endorsement.
  const declarations: [string, readonly Value[], string][] = [
    ["policy-live-declaration", fields.with(2, "live"), "definition.invalid"],
    ["policy-unsupported-curve", fields.with(1, "sv2-p384-sha512"), "class.unsupported"],
    ["policy-unknown-suite", fields.with(1, "unregistered"), "suite.unknown"],
    [
      "policy-platform-only",
      fields.with(11, policy.with(8, ["webauthn-es256"])),
      "definition.registry",
    ],
  ];
  for (const [id, declaration, refusal] of declarations) {
    const encoded = encode(limits, declaration);
    assert(encoded.ok);
    const locked = Buffer.from(encoded.bytes);
    cases.push({
      id,
      args: ["verify-definition", "test", hash("sha256", locked), election],
      input: frameDefinition({ ...prefix, locked }),
      refusal,
    });
  }
  return cases;
}
