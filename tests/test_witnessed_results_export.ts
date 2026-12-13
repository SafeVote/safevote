// Extend a real witnessed tally and replay its export in both the direct and
// intervening-entry cases. Merkle proofs are constructed by the independent log.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { frame } from "../remote/format2/recording.ts";
import { runPublicVerifier } from "../clients/typescript/public-input.ts";
import { item } from "./helpers.ts";
import { printNote, readNote } from "./reference/log.ts";
import {
  cbor,
  generated,
  runExport,
  sha,
  signedExportFixture,
  tallyLog,
  exportProof,
  witnessedPacket,
} from "./results-export-fixture.ts";
import { fixtureKey } from "./sig/composite.ts";
import { fixedVectors } from "./sig/fixed-vectors.ts";

const flags = process.argv.slice(2);
if (flags.length) assert.deepEqual(flags, ["--fixed-vectors"]);
const fixed = flags.length === 1;
const { pins, svt, row, witness } = await signedExportFixture(fixed);
// Hash each complete request with its four-byte big-endian length. This
// includes the tally, signed row, witnessed checkpoint and both Merkle paths.
const packets = fixed ? createHash("sha256") : undefined;
const file = runExport(pins, svt);
const good = row(sha(file));
const detached = good.attached(good.fields);
const args = ["verify-witnessed-results-export", "test", pins.definition, pins.election, generated];

const { entries, checkpoint } = tallyLog(svt);
function check(packet: Buffer, reason?: string) {
  packets?.update(frame(packet));
  const reply = runPublicVerifier(".lake/build/bin/safevote", args, packet, file.length + 1);
  assert.equal(reply.status, reason ? 1 : 0, reply.stdout.toString() + reply.stderr.toString());
  assert.deepEqual(reply.stdout, reason ? Buffer.from(`refuse ${reason}\n`) : file);
}
const proofs = (prefix: Buffer[], suffix: Buffer[], offset: number) =>
  exportProof(witness, checkpoint, prefix, suffix, offset);
const attach = (proof: Awaited<ReturnType<typeof proofs>>, packet = detached) =>
  witnessedPacket(packet, proof);
const direct = await proofs(entries, [good.entry], 0);
check(attach(direct));
const extra = (tag: number) =>
  cbor(["extension", 1n, 0n, Buffer.alloc(32, tag), Buffer.alloc(32, tag + 1), []]);
const later = await proofs(entries, [extra(4), good.entry, extra(6)], 1);
check(attach(later));
check(detached, "invalid-wire");
check(attach({ ...later, index: BigInt(entries.length - 1) }), "log.consistency");
check(attach({ ...later, index: later.index + 1n }), "log.inclusion");
check(attach({ ...later, inclusion: later.inclusion.slice(1) }), "log.inclusion");
check(attach({ ...later, consistency: later.consistency.slice(1) }), "log.consistency");
const forgedPrefix = entries.with(0, extra(8));
check(attach(await proofs(forgedPrefix, [good.entry], 0)), "log.consistency");
const validNote = readNote(later.note);
const oneSigner = printNote({ ...validNote, lines: [item(validNote.lines, 0)] });
check(attach({ ...later, note: oneSigner }), "log.cosignature");
const line = item(validNote.lines, 0);
const changed = Buffer.from(line.signature);
changed[0] = changed.readUInt8(0) ^ 1;
check(
  attach({
    ...later,
    note: printNote({
      ...validNote,
      lines: validNote.lines.with(0, { ...line, signature: changed }),
    }),
  }),
  "log.signature",
);
const outsider = fixed ? fixedVectors(["--witnessed-export-outsider"]).key(true) : fixtureKey(true);
const wrongRow = row(sha(file), outsider);
const otherReceipt = await proofs(entries, [wrongRow.entry], 0);
check(attach(otherReceipt), "log.inclusion");
check(attach(otherReceipt, wrongRow.attached(wrongRow.fields)), "export.signature");
if (packets)
  assert.equal(
    packets.digest("hex"),
    "871cf02bef0e4970fac3bc1607f7abcc290e754d37b42e8ce32a090e1a367f99",
    "fixed witnessed export packets",
  );
console.log("Verified direct and later witnessed results exports against their tally checkpoint.");
