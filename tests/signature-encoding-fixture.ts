// Public negative vectors at the observer-history API. Its first check verifies
// the witnessed definition and its official P-384 keys, then it verifies SSHSIG.
import assert from "node:assert/strict";
import { hash } from "node:crypto";
import { definitionLines } from "./definition-fixture.ts";
import { fieldsOf, item, itemsOf, parse, textOf } from "./helpers.ts";
import type { observerRotation } from "./observer-fixture.ts";
import { decode } from "./reference/cbor.ts";
import { vectorFile } from "./sig/harness.ts";

interface Case {
  name: string;
  definition: string;
  input: Buffer;
  refusal: string;
}

export function signatureEncodingCases(rotation: ReturnType<typeof observerRotation>): Case[] {
  const { original, first, definition } = rotation;
  const result: Case[] = [];
  // Both issuer keys in the independently signed public definition have
  // genuine uncompressed points. Change only the point-format byte (never
  // X or Y), and supply the new definition pin so the key parser is reached.
  const locked = item(definitionLines("tests/fixtures/amended-audit.txt"), 0);
  const start = original.indexOf(locked);
  assert(start >= 0 && original.lastIndexOf(locked) === start);
  assert.equal(hash("sha256", locked), definition);
  const decoded = decode({ depth: 16, size: 1 << 20 }, locked);
  assert(decoded.ok);
  const authorities = itemsOf(item(itemsOf(decoded.value), 10));
  const issuer = itemsOf(item(authorities, 0));
  assert.equal(issuer.length, 2);
  for (const [role, signer] of issuer.entries()) {
    const key = item(itemsOf(signer), 1);
    assert(key instanceof Uint8Array && key.length === (role === 0 ? 2049 : 2097));
    const pos = locked.indexOf(key) + 1952;
    assert(pos >= 1952 && locked[pos] === 4);
    // The issuer row key has even Y, the record key odd Y. Both hybrid
    // tags are tried on each, including the parity-correct representation.
    assert.equal(locked.readUInt8(pos + 96) & 1, role);
    for (const tag of [6, 7]) {
      const input = Buffer.from(original);
      input[start + pos] = tag;
      result.push({
        name: "ec-" + (role === 0 ? "row" : "record") + "-0" + tag,
        definition: hash("sha256", input.subarray(start, start + locked.length)),
        input,
        refusal: "definition.registry",
      });
    }
  }

  // Use all eight canonical small-order encodings from the pinned independent
  // Wycheproof cases. Move one at a time into A or R, maintaining the original
  // SSHSIG lengths and armor. The actual signed history stays byte-identical.
  const small = new Set(
    vectorFile("ed25519.txt.gz")
      .filter((row) => row.source.includes("SmallOrderPublicKey"))
      .map((row) => item(row.words, 2)),
  );
  assert.equal(small.size, 8);
  const att = fieldsOf(parse(first.attestation.toString()));
  const lines = textOf(att["signature"]).trimEnd().split("\n");
  const blob = Buffer.from(lines.slice(1, -1).join(""), "base64");
  const pub = Buffer.from(item(first.publicKey.toString().split(" "), 1), "base64").subarray(-32);
  const at = blob.indexOf(pub);
  assert(at >= 0 && blob.lastIndexOf(pub) === at && blob.length === 198);
  for (const [index, hex] of [...small].entries()) {
    for (const field of ["A", "R"]) {
      const changed = Buffer.from(blob);
      const point = Buffer.from(hex, "hex");
      assert.equal(point.length, 32);
      changed.set(point, field === "A" ? at : changed.length - 64);
      const chunks = changed.toString("base64").match(/.{1,70}/g);
      assert(chunks);
      const signature = [item(lines, 0), ...chunks, item(lines, -1), ""].join("\n");
      const envelope = Buffer.from(
        JSON.stringify({ ...att, signature }, Object.keys(att).toSorted()) + "\n",
      );
      assert.equal(envelope.length, first.attestation.length);
      const input = Buffer.from(original);
      envelope.copy(input, 40);
      if (field === "A") {
        // Independently pin the substituted key as well, so a trust-code
        // mismatch cannot stand in for point validation.
        const domain = Buffer.from(
          ["safevote-observer-history-v1", first.identity, first.source, ""].join("\0"),
        );
        input.set(Buffer.from(hash("sha256", Buffer.concat([domain, point])), "hex"));
      }
      result.push({
        name: "ed-" + field + "-" + index,
        definition,
        input,
        refusal: "observer.signature",
      });
    }
  }
  return result;
}
