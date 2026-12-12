// Retain only the public pins and verified detached packet of a fresh election.
// The verifier vectors consume this capture unchanged on every replay.
import assert from "node:assert/strict";
import { runExport, sha, signedExportFixture } from "./results-export-fixture.ts";

const { pins, row, svt } = await signedExportFixture();
const file = runExport(pins, svt);
const signed = row(sha(file));
const packet = signed.attached(signed.fields);
assert.deepEqual(runExport(pins, packet, undefined, true), file);
process.stdout.write(
  Buffer.concat([Buffer.from(pins.definition, "hex"), Buffer.from(pins.election, "hex"), packet]),
);
