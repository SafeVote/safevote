// Compare the roster authenticated by the native verifier with the keys
// issued independently by the test-election provisioning harness.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { runPublicVerifier } from "../clients/typescript/public-input.ts";
import { frame, verifyHead, type Pins } from "../remote/format2/recording.ts";
import { parseDefinitionLines } from "./definition-fixture.ts";
import { item } from "./helpers.ts";
import { scheduledElection } from "./recording-window.ts";

function check(pins: Pins, packet: Buffer, expected: string, mode = "test") {
  const result = runPublicVerifier(
    ".lake/build/bin/safevote",
    ["checkpoint-roster", mode, pins.definition, pins.election],
    packet,
    8192,
  );
  assert.ifError(result.error);
  assert.equal(result.signal, null);
  assert.equal(result.stderr.length, 0);
  assert.equal(result.status, expected.startsWith("refuse ") ? 1 : 0);
  assert.equal(result.stdout.toString(), expected + "\n");
}

const { pins, history, checkpointKeys } = await scheduledElection();
const { origin, intake, name, witness } = checkpointKeys;
const roster = Buffer.concat([
  frame(Buffer.from(origin)),
  frame(intake.publicKey),
  frame(Buffer.from(name)),
  frame(witness.publicKey),
]);
const packet = frame(history);
check(pins, packet, JSON.stringify({ roster: roster.toString("base64") }));
check({ ...pins, definition: pins.election }, packet, "refuse row.body-digest");
check({ ...pins, election: pins.definition }, packet, "refuse lock.code");
check(pins, Buffer.concat([packet, Buffer.of(0)]), "refuse invalid-wire");
check(pins, packet.subarray(0, -1), "refuse invalid-wire");
check(pins, packet, "refuse invalid-arguments", "live");

// Even a valid history with a threshold of one cannot be reduced to a
// single preferred witness when the signed roster names two.
const fields = parseDefinitionLines(
  execFileSync(process.execPath, ["tests/generate-views.ts", "--voting-key-roster", "1"], {
    encoding: "utf8",
  }),
);
const multi = {
  definition: item(fields, 0).toString("hex"),
  election: item(fields, 1).toString("hex"),
};
const signed = item(fields, 2);
await verifyHead(multi, signed);
check(multi, frame(signed), "refuse log.definition");
console.log("checkpoint roster: exact enrolled keys, pins, framing and witness count");
