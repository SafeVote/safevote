// Verify each signed role in an independently witnessed SVO1 opening. The
// ephemeral generator supplies the original election's keys and cosigners.
import assert from "node:assert/strict";
import { runPublicVerifier } from "../clients/typescript/public-input.ts";
import { item } from "./helpers.ts";
import { openingFixture } from "./opening-fixture.ts";
import { decode, encode, type Value } from "./reference/cbor.ts";
import { sha256 } from "./reference/log.ts";
import type { fixtureKey } from "./sig/composite.ts";

const limits = { depth: 16, size: 1 << 20 };
function array(data: Uint8Array): readonly Value[] {
  const r = decode(limits, data);
  assert(r.ok);
  return list(r.value);
}
function list(v: Value): readonly Value[] {
  assert(typeof v === "object" && !(v instanceof Uint8Array));
  return v;
}
function bytes(fields: readonly Value[]) {
  const r = encode(limits, fields);
  assert(r.ok);
  return Buffer.from(r.bytes);
}

type Key = ReturnType<typeof fixtureKey> & { kind: string };
export function verifySignatureControls(
  fields: Buffer[],
  definitionContext: Uint8Array,
  otherKeys: { row: Key; record: Key },
  witness: (entries: Uint8Array[]) => Uint8Array,
): void {
  const good = openingFixture(fields);
  const args = ["verify-opening", "test", good.pin.toString("hex"), good.code.toString("hex")];
  function verify(packet: Buffer, label: string, reason?: string) {
    const r = runPublicVerifier(".lake/build/bin/safevote", args, packet, 4096);
    if (r.error) throw r.error;
    const reply = r.stdout.toString();
    assert.equal(r.status, reason ? 1 : 0, label + ": " + reply + r.stderr.toString());
    if (reason) assert.equal(reply, "refuse " + reason + "\n", label);
  }
  for (const view of ["empty", "partial", "full"] as const) verify(good[view], view);
  // Positions in the witnessed log and in the fixture's ordered body list.
  const rows = [
    ["ceremony-commit", 0, 18, "ceremony.signature"],
    ["ceremony-share", 2, 20, "ceremony.signature"],
    ["ceremony-final", 4, 22, "ceremony.signature"],
    ["lock", 6, 7, "lock.signature"],
    ["readiness", 7, 24, "row.signature"],
    ["zero-report", 8, 25, "row.signature"],
  ] as const;
  for (const [kind, pos, bodyField, reason] of rows) {
    const view = pos < 7 ? "empty" : pos === 7 ? "partial" : "full";
    const size = view === "empty" ? 7 : view === "partial" ? 8 : 10;
    const noteField = view === "empty" ? 27 : view === "partial" ? 28 : 6;
    const entry = array(item(fields, 8 + pos));
    assert.equal(entry[0], kind);
    const body = array(item(fields, bodyField));
    const statement = body.slice(0, -1);
    const sigs = item(body, body.length - 1);
    const context = pos < 7 ? definitionContext : good.code;
    const input = Buffer.concat([Buffer.from("sv2/id\0"), bytes([context, kind, 1n, statement])]);
    const id = item(entry, 3);
    assert(id instanceof Uint8Array);
    assert.deepEqual(Buffer.from(sha256(input)), Buffer.from(id));
    // Both substitute keys are enrolled in this election, for different roles.
    const key = kind === "lock" || kind === "ceremony-final" ? otherKeys.record : otherKeys.row;
    const original =
      kind === "lock"
        ? item(list(sigs), 1)
        : kind === "zero-report"
          ? item(list(item(list(sigs), 0)), 1)
          : sigs;
    assert(original instanceof Uint8Array && original.length > 0);
    const changed = Buffer.from(original);
    changed.writeUInt8(changed.readUInt8(0) ^ 1);
    const other = key.sign(input, Buffer.from("sv2/" + key.kind + "/" + kind)).sig;
    assert.equal(other.length, original.length);
    for (const [name, sig] of [
      ["changed", changed],
      ["wrong-key", other],
    ] as const) {
      const last =
        kind === "lock" ? [item(list(sigs), 0), sig] : kind === "zero-report" ? [[0n, sig]] : sig;
      const raw = bytes([...statement, last]);
      const rewritten = bytes(entry.with(4, sha256(raw)));
      const entries = fields.slice(8, 8 + size).with(pos, rewritten);
      const packet = openingFixture(
        fields
          .with(bodyField, raw)
          .with(8 + pos, rewritten)
          .with(noteField, Buffer.from(witness(entries))),
      )[view];
      verify(packet, kind + " " + name, reason);
    }
  }
}
