// Synthetic election and signed canvass export shared by both export verifiers.
import assert from "node:assert/strict";
import { hash } from "node:crypto";
import { runPublicVerifier } from "../clients/typescript/public-input.ts";
import { operate, type Operators } from "../remote/format2/operator.ts";
import { frame, type Pins } from "../remote/format2/recording.ts";
import { contestFixture } from "./two-contest-fixture.ts";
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
  const result = runPublicVerifier(".lake/build/bin/safevote", args, packet);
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

interface SignedExportFixture {
  pins: Pins;
  svt: Buffer;
  canvass: ReturnType<typeof fixtureKey>;
  witness: Operators["witness"];
  row: (
    digest: Buffer,
    key?: ReturnType<typeof fixtureKey>,
    duplicate?: boolean,
  ) => {
    fields: Value[];
    entry: Buffer;
    attached(publicFields: Value[], critical?: bigint, bodyDigest?: Buffer): Buffer;
  };
}

export async function signedExportFixture(): Promise<SignedExportFixture> {
  const canvass = fixtureKey(true);
  const election = await contestFixture(1, {
    publicKey: canvass.pk,
    async sign(kind, message) {
      return canvass.sign(message, domain(kind)).sig;
    },
  });
  const { pins, history, operators, guardians } = election;
  const { tally: svt } = await operate(pins, history, operators, guardians);
  function row(digest: Buffer, key = canvass, duplicate = false) {
    const fields = ["results", digest];
    const message = Buffer.concat([
      Buffer.from("sv2/id\0"),
      cbor([Buffer.from(pins.election, "hex"), "export-row", 1n, fields]),
    ]);
    const sig = [0n, key.sign(message, domain("export-row")).sig];
    const body = cbor([...fields, duplicate ? [sig, sig] : [sig]]);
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
  return { pins, svt, canvass, row, witness: operators.witness };
}
