// A complete SVT1 with the extra ML-DSA-44 cosignature specified in chapter 7.
// Keep the public signature fixed so the same three packets replay offline.
import assert from "node:assert/strict";
import { createPublicKey, verify } from "node:crypto";
import { readFileSync } from "node:fs";
import { runPublicVerifier } from "../clients/typescript/public-input.ts";
import { frame } from "../remote/format2/recording.ts";
import { item } from "./helpers.ts";
import {
  assignedTypes,
  keyId,
  printNote,
  readNote,
  readVerifierKey,
  signedMessage,
  type NoteLine,
} from "./reference/log.ts";
import type { WireCase } from "./wire-case.ts";
import { witnessQuorumsFixture } from "./witness-quorums-fixture.ts";

const fixture = witnessQuorumsFixture();
const args = ["verify-tally", "test", fixture.pin, fixture.election];
const record = fixture.valid;

// The fifth SVT1 frame is the final witnessed checkpoint. All lifecycle rows,
// ballots, and the signed count after that frame are copied byte-for-byte.
let offset = 32;
for (let i = 0; i < 4; i++) offset += 4 + record.readUInt32BE(offset);
const end = offset + 4 + record.readUInt32BE(offset);
const note = readNote(record.subarray(offset + 4, end));
assert.equal(note.lines.length, 3);
const intake = item(note.lines, 0);
const first = item(note.lines, 1);
const second = item(note.lines, 2);
function packet(lines: NoteLine[]) {
  return Buffer.concat([
    record.subarray(0, offset),
    frame(printNote({ ...note, lines })),
    record.subarray(end),
  ]);
}

const policy = readFileSync("tests/log/c2sp/policy.txt", "utf8").split("\n");
const witnessKey = item(policy, 1).split(" ");
assert.deepEqual(witnessKey.slice(0, 2), ["witness", "office"]);
const outside = readVerifierKey(assignedTypes, item(witnessKey, 2));
assert.deepEqual(outside.key.type.id, Uint8Array.of(0x06));
assert.equal(outside.name, "witness.example/test");
assert(note.lines.every((line) => line.name !== outside.name));
const time = 1800000012;
// Captured over this exact checkpoint using the published synthetic seed of
// tests/log/c2sp/oracle_test.go. Replay needs only the C2SP public key.
const signature = Buffer.from(
  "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",
  "base64",
);
const message = signedMessage("subtree/v1", outside.name, time, note.text);
const publicKey = createPublicKey({
  format: "jwk",
  key: {
    kty: "AKP",
    alg: "ML-DSA-44",
    pub: Buffer.from(outside.key.material).toString("base64url"),
  },
});
assert.equal(signature.length, 2420);
assert(verify(null, message, publicKey, signature));
const at = Buffer.alloc(8);
at.writeBigUInt64BE(BigInt(time));
const outsideLine = {
  name: outside.name,
  id: keyId(outside.name, outside.key),
  signature: Buffer.concat([at, signature]),
};

export function witnessLineCases(): WireCase[] {
  return [
    { id: "log-witness-quorum", args, input: record },
    { id: "log-undeclared-mldsa44", args, input: packet([intake, first, second, outsideLine]) },
    {
      id: "log-undeclared-mldsa44-short",
      args,
      input: packet([intake, first, outsideLine]),
      refusal: "log.cosignature",
    },
  ];
}

if (import.meta.main) {
  const [original, accepted, short] = witnessLineCases().map((entry) => {
    const result = runPublicVerifier(".lake/build/bin/safevote", entry.args, entry.input, 1 << 20);
    assert.ifError(result.error);
    assert.equal(result.stderr.length, 0);
    assert.equal(result.status, entry.refusal ? 1 : 0, result.stdout.toString());
    return result.stdout;
  });
  assert.deepEqual(accepted, original);
  assert.equal(short?.toString(), "refuse log.cosignature\n");
  console.log(
    "A valid outsider ML-DSA-44 cosignature leaves the signed tally unchanged and cannot replace a declared witness.",
  );
}
