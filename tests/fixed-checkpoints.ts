// Deterministic intake and witness signatures for the public wire fixtures.
import assert from "node:assert/strict";
import type { freshCheckpoints } from "./fresh-recording.ts";
import { makeComposite } from "./log/checkpoint.ts";
import { printNote, readCheckpoint } from "./reference/log.ts";
import type { fixedVectors } from "./sig/fixed-vectors.ts";

export function fixedCheckpoints(
  source: ReturnType<typeof fixedVectors>,
): ReturnType<typeof freshCheckpoints> {
  const origin = "log.example/lock";
  const name = "witness.example/review";
  const intake = source.key();
  const witness = source.key();
  return {
    intakeKey: intake.pk,
    witnessKey: witness.pk,
    async witness(input) {
      const text = new Uint8Array(input);
      const checkpoint = readCheckpoint(text);
      assert.equal(checkpoint.origin, origin);
      const time = 1800000000 + checkpoint.size;
      return printNote({
        text,
        lines: [
          makeComposite(text, time, origin, intake.sign).line,
          makeComposite(text, time + 1, name, witness.sign).line,
        ],
      });
    },
  };
}
