// Synthetic election and signed canvass export shared by both export verifiers.
import assert from "node:assert/strict";
import { hash } from "node:crypto";
import { runPublicVerifier } from "../clients/typescript/public-input.ts";
import { operate, type Operators } from "../remote/format2/operator.ts";
import { frame, type Pins } from "../remote/format2/recording.ts";
import {
  build,
  consistencyFrom,
  inclusionFrom,
  printCheckpoint,
  readCheckpoint,
  readNote,
  tileSource,
} from "./reference/log.ts";
import { contestFixture, fixedContestFixture } from "./two-contest-fixture.ts";
import { encode, type Value } from "./reference/cbor.ts";
import { fixtureKey } from "./sig/composite.ts";

export const generated = "2026-01-02T12:00:00Z";
export function runExport(
  pins: Pins,
  packet: Buffer,
  refusal?: string,
  signed = false,
  time: string = generated,
): Buffer {
  const args = [
    signed ? "verify-results-export" : "export-results",
    "test",
    pins.definition,
    pins.election,
    time,
  ];
  const result = runPublicVerifier(".lake/build/bin/safevote", args, packet, 1024 * 1024);
  assert.equal(result.status, refusal ? 1 : 0, result.stdout.toString() + result.stderr.toString());
  if (refusal) assert.equal(result.stdout.toString(), "refuse " + refusal + "\n");
  return result.stdout;
}
export function cbor(v: Value): Buffer {
  const result = encode({ size: 1048576, depth: 16 }, v);
  assert(result.ok);
  return Buffer.from(result.bytes);
}
export const sha = (b: Uint8Array): Buffer => Buffer.from(hash("sha256", b, "hex"), "hex");

const domain = (kind: string) => Buffer.from("sv2/mldsa65-p384-slh192s/" + kind);

export type RecordKind = "participation" | "events";
type ExportKind = RecordKind | "results";
type RecordKey = ReturnType<typeof fixtureKey>;
interface ExportSignature {
  index: bigint;
  key: RecordKey;
}
interface ExportRow {
  fields: Value[];
  entry: Buffer;
  attached(publicFields: Value[], critical?: bigint, bodyDigest?: Buffer): Buffer;
}
interface SignedExportFixture {
  pins: Pins;
  svt: Buffer;
  canvass: RecordKey;
  witness: Operators["witness"];
  row: (digest: Buffer, key?: RecordKey, duplicate?: boolean) => ExportRow;
  signRow: (kind: ExportKind, digest: Buffer, signatures?: ExportSignature[]) => ExportRow;
}

async function freshElection() {
  const canvassKey = fixtureKey(true);
  const election = await contestFixture(1, {
    publicKey: canvassKey.pk,
    async sign(kind, message) {
      return canvassKey.sign(message, domain(kind)).sig;
    },
  });
  return { ...election, canvassKey };
}

export async function signedExportFixture(fixed = false): Promise<SignedExportFixture> {
  const {
    pins,
    history,
    operators,
    guardians,
    canvassKey: canvass,
  } = fixed ? await fixedContestFixture("results-export") : await freshElection();
  const { tally: svt } = await operate(pins, history, operators, guardians);
  function signRow(kind: ExportKind, digest: Buffer, signatures = [{ index: 0n, key: canvass }]) {
    const fields = [kind, digest];
    const message = Buffer.concat([
      Buffer.from("sv2/id\0"),
      cbor([Buffer.from(pins.election, "hex"), "export-row", 1n, fields]),
    ]);
    const sigs = signatures.map(({ index, key }) => [
      index,
      key.sign(message, domain("export-row")).sig,
    ]);
    const body = cbor([...fields, sigs]);
    const id = sha(message);
    function attached(publicFields: Value[], critical = 0n, bodyDigest = sha(body)) {
      return Buffer.concat([
        frame(svt),
        frame(cbor(["export-row", 1n, critical, id, bodyDigest, publicFields])),
        frame(body),
      ]);
    }
    return { fields, attached, entry: cbor(["export-row", 1n, 0n, id, sha(body), fields]) };
  }
  function row(digest: Buffer, key = canvass, duplicate = false) {
    const signer = { index: 0n, key };
    return signRow("results", digest, duplicate ? [signer, signer] : [signer]);
  }
  return { pins, svt, canvass, row, signRow, witness: operators.witness };
}

// Recover log leaves directly from SVT1 framing and compare the independent Merkle root.
export function tallyLog(svt: Buffer): {
  entries: Buffer[];
  ballotHeaders: Buffer[];
  lifecycleBodies: Buffer[];
  countBodies: Buffer[];
  noteSigners: string[];
  checkpoint: ReturnType<typeof readCheckpoint>;
} {
  assert.equal(svt.toString("ascii", 0, 4), "SVT1");
  let cursor = 4;
  function word() {
    const n = svt.readUInt32BE(cursor);
    cursor += 4;
    return n;
  }
  function readFrame() {
    const length = word();
    const start = cursor;
    cursor += length;
    assert(cursor <= svt.length);
    return svt.subarray(start, cursor);
  }
  const countEntries = word(),
    ceremony = word(),
    leaves = word(),
    changes = word(),
    ballots = word(),
    lifecycle = word(),
    counts = word();
  for (let i = 0; i < 4; i++) readFrame();
  const note = readFrame();
  const entries = Array.from({ length: countEntries }, readFrame);
  for (let i = 0; i < ceremony + leaves * 2; i++) readFrame();
  for (let i = 0; i < changes; i++) {
    word();
    readFrame();
    readFrame();
  }
  const ballotHeaders: Buffer[] = [];
  for (let i = 0; i < ballots; i++) {
    ballotHeaders.push(readFrame());
    readFrame();
    const parts = word();
    for (let j = 0; j < parts; j++) readFrame();
  }
  const lifecycleBodies = Array.from({ length: lifecycle }, readFrame);
  const countBodies = Array.from({ length: counts }, () => {
    entries.push(readFrame());
    return readFrame();
  });
  assert.equal(cursor, svt.length);
  const signedNote = readNote(note);
  const checkpoint = readCheckpoint(signedNote.text);
  assert.deepEqual(Buffer.from(build(entries).root), Buffer.from(checkpoint.root));
  return {
    entries,
    ballotHeaders,
    lifecycleBodies,
    countBodies,
    noteSigners: signedNote.lines.map((line) => line.name),
    checkpoint,
  };
}

export async function exportProof(
  witness: Operators["witness"],
  checkpoint: ReturnType<typeof readCheckpoint>,
  prefix: Buffer[],
  suffix: Buffer[],
  offset: number,
): Promise<{
  index: bigint;
  note: Uint8Array;
  inclusion: Uint8Array[];
  consistency: Uint8Array[];
}> {
  const tree = build([...prefix, ...suffix]);
  const index = prefix.length + offset;
  const source = tileSource(tree.tiles);
  const note = await witness(
    Buffer.from(printCheckpoint({ ...checkpoint, size: tree.size, root: tree.root })),
  );
  return {
    index: BigInt(index),
    note,
    inclusion: inclusionFrom(source, index, tree.size),
    consistency: consistencyFrom(source, prefix.length, tree.size),
  };
}

export function witnessedPacket(
  packet: Buffer,
  proof: Awaited<ReturnType<typeof exportProof>>,
): Buffer {
  return Buffer.concat([
    packet,
    frame(cbor([proof.index, proof.note, proof.inclusion, proof.consistency])),
  ]);
}
