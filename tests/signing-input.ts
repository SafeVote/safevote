// Test-only oracle. Pass the expected domain explicitly so the test can
// detect a CLI that selects the wrong domain for an otherwise valid role.
import assert from "node:assert/strict";
import { runPublicVerifier } from "../clients/typescript/public-input.ts";
import { representative, rowAlgorithm } from "./reference/composite.ts";

type Kind = "row" | "record" | "checkpoint";
type Expected =
  | { context: string }
  | "refuse signing.input"
  | "refuse signing.role"
  | "refuse invalid-arguments";

function answer(kind: Kind, input: Uint8Array, context: string) {
  const value = representative(rowAlgorithm, input, Buffer.from(context));
  const ml = Buffer.from(rowAlgorithm.label).toString("hex");
  const slh = kind === "record" ? Buffer.from("mldsa65-p384-slh192s").toString("hex") : "-";
  return `ok ${Buffer.from(value).toString("hex")} ${ml} ${slh}`;
}

export function checkSigningInput(
  kind: Kind,
  role: string,
  scope: string,
  input: Uint8Array,
  expected: Expected,
  mode: "test" | "live" = "test",
): void {
  const child = runPublicVerifier(
    ".lake/build/bin/safevote",
    ["signing-input", mode, kind, role, scope],
    input,
  );
  assert.ifError(child.error);
  assert.equal(child.stderr.length, 0);
  const reply = typeof expected === "string" ? expected : answer(kind, input, expected.context);
  assert.equal(child.stdout.toString(), reply + "\n", kind + " " + role);
  assert.equal(child.status, typeof expected === "string" ? 1 : 0);
}
