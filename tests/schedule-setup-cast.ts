// Draft against the current signed history so the second ballot carries
// the new definition state. Each key stays with its enrolled device.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import type { TestRoll } from "../remote/format2/enrollment.ts";
import { propose } from "../remote/format2/recording.ts";
import type { PublicElection } from "../remote/format2/setup.ts";
import { holderDraft } from "../scripts/dev/holder-draft.ts";

export async function castScheduledBallot(
  election: PublicElection,
  roll: TestRoll,
  seat: "primary" | "second",
  history: Buffer,
): Promise<Buffer> {
  const { pins } = election;
  const client = holderDraft(readFileSync("build/wasm/draft.wasm"));
  const draft = await client.prepare(
    {
      ...election[seat],
      evidence: history,
      pin: Buffer.from(pins.definition, "hex"),
      code: Buffer.from(pins.election, "hex"),
    },
    "yes",
    (message) => roll[seat].sign(message),
  );
  const packet = Buffer.from(draft.submission);
  const candidate = await propose(pins, history, packet);
  assert.equal(candidate.tracker, Buffer.from(draft.tracker).toString("hex"));
  return packet;
}
