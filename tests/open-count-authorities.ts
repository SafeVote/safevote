// Recreate the keys and signed SVU1 for the fixed write-in conformance case.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import type { SignedRow } from "../remote/format2/close.ts";
import {
  frame,
  matchSignedRow,
  operatorBytes,
  setupReport,
  type Pins,
} from "../remote/format2/recording.ts";
import { parseDefinitionLines } from "./definition-fixture.ts";
import { item } from "./helpers.ts";
import { makeComposite } from "./log/checkpoint.ts";
import { printNote, readCheckpoint } from "./reference/log.ts";
import { fixedVectors } from "./sig/fixed-vectors.ts";

interface OpenCountAuthorities {
  pins: Pins;
  original: Buffer;
  canvassKey: Buffer;
  readonly canvass: (message: Buffer) => Buffer;
  readonly witness: (checkpoint: Buffer) => Buffer;
  readonly closeVoting: (statement: Buffer) => Promise<SignedRow>;
  readonly closeCanvass: (statement: Buffer) => Promise<SignedRow>;
}

export function fixedOpenCountAuthorities(): OpenCountAuthorities {
  const options = ["--open-unit-write-in", "good"];
  const fixed = fixedVectors(options);
  const pair = () => ({ row: fixed.key(), record: fixed.key(true) });
  // generate-views allocates issuer, reviewer, witness, canvass, two guardians,
  // and then intake. These signing functions stay inside the test harness.
  pair();
  pair();
  const witness = pair();
  const canvass = pair().record;
  pair();
  pair();
  const intake = fixed.key();

  const fields = parseDefinitionLines(
    execFileSync(process.execPath, ["tests/generate-views.ts", "--fixed-vectors", ...options], {
      maxBuffer: 2 << 20,
    }).toString("ascii"),
  );
  const pins = {
    definition: item(fields, 0).toString("hex"),
    election: item(fields, 1).toString("hex"),
  };
  function close(role: "voting" | "canvass", key: typeof canvass, statement: Buffer) {
    return signRecord(
      pins,
      role,
      statement,
      (message) => key.sign(message, Buffer.from("sv2/mldsa65-p384-slh192s/close-row")).sig,
    );
  }
  return {
    pins,
    original: item(fields, 2),
    canvassKey: Buffer.from(canvass.pk),
    closeVoting: (statement) => close("voting", witness.record, statement),
    closeCanvass: (statement) => close("canvass", canvass, statement),
    canvass(message) {
      return Buffer.from(
        canvass.sign(message, Buffer.from("sv2/mldsa65-p384-slh192s/count-row")).sig,
      );
    },
    witness(checkpoint) {
      const text = Uint8Array.from(checkpoint);
      const { origin, size } = readCheckpoint(text);
      assert.equal(origin, "log.example/lock");
      // Make these two real signatures distinguishable from the archived note,
      // even if the reconstructed count row and resulting head match exactly.
      const time = 1800000100 + size;
      return Buffer.from(
        printNote({
          text,
          lines: [
            makeComposite(text, time, origin, intake.sign).line,
            makeComposite(text, time + 1, "witness.example/review", witness.row.sign).line,
          ],
        }),
      );
    },
  };
}

export async function signOpenCountRow(
  pins: Pins,
  statement: Buffer,
  sign: (message: Buffer) => Uint8Array,
): Promise<SignedRow> {
  return signRecord(pins, "count", statement, sign);
}

async function signRecord(
  pins: Pins,
  role: "voting" | "canvass" | "count",
  statement: Buffer,
  sign: (message: Buffer) => Uint8Array,
): Promise<SignedRow> {
  const request = frame(statement);
  const prepared = await setupReport(pins, "prepare-record", request);
  assert.equal(prepared["role"], role);
  const signature = sign(operatorBytes(prepared["message"], 1 << 20));
  const result = await setupReport(
    pins,
    "attach-record",
    Buffer.concat([request, frame(signature)]),
  );
  const entry = operatorBytes(result["entry"], 65535);
  const body = operatorBytes(result["body"], 1 << 20);
  await matchSignedRow(pins, statement, entry, body);
  return { entry, body };
}
