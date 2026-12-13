import assert from "node:assert/strict";
import type { Context } from "./curve-row-context.ts";
import { definitionLines } from "./definition-fixture.ts";
import { item } from "./helpers.ts";
import { decode, type Value } from "./reference/cbor.ts";
import { cbor, sha } from "./results-export-fixture.ts";

export function changes(c: Context): void {
  function signRow(
    kind: "roll-amend" | "definition-amend",
    statement: Value[],
    projection: Value[],
  ): void {
    const record = kind === "definition-amend";
    const keys = record ? [c.issuerRecord, c.reviewerRecord] : [c.issuer, c.reviewer];
    const context = Buffer.from(
      (record ? "sv2/mldsa65-p384-slh192s/" : "sv2/mldsa65-p384/") + kind,
    );
    const message = Buffer.concat([Buffer.from("sv2/id\0"), cbor([c.code, kind, 1n, statement])]);
    c.row(kind, true, statement, projection, [
      ...statement,
      keys.map((k) => k.sign(message, context).sig),
    ]);
  }

  // Keep only the public credential bodies from the existing signed roll replacement.
  const reference = definitionLines("tests/fixtures/amended-audit.txt");
  const [oldKey, newKey] = [item(reference, 31), item(reference, 5)];
  const handle = sha(Buffer.from("synthetic credential replacement handle"));
  const replacement = sha(newKey);
  c.add("replacement", oldKey, newKey);
  signRow(
    "roll-amend",
    [handle, sha(oldKey), replacement, "void-earlier", "lost"],
    [handle, replacement, "void-earlier"],
  );

  const previous = decode({ size: c.definitionBytes.length, depth: 16 }, c.definitionBytes);
  assert(previous.ok && Array.isArray(previous.value), "expected locked definition");
  const successor = cbor(previous.value.with(3, [2n, [c.pin]]));
  const next = sha(successor);
  c.add("successor", successor);
  signRow("definition-amend", [1n, c.pin, next, [], []], [1n, next]);
}
