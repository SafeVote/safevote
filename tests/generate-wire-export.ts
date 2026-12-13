// Write definition pin, election code and the verified detached export to stdout.
// --fixed-vectors reproduces the retained case. The default uses fresh keys.
import assert from "node:assert/strict";
import { runExport, sha, signedExportFixture } from "./results-export-fixture.ts";

const args = process.argv.slice(2);
const fixed = args.length === 1 && args[0] === "--fixed-vectors";
assert(fixed || args.length === 0, "usage: node tests/generate-wire-export.ts [--fixed-vectors]");
const { pins, row, svt } = await signedExportFixture(fixed);
const file = runExport(pins, svt);
const signed = row(sha(file));
const packet = signed.attached(signed.fields);
assert.deepEqual(runExport(pins, packet, undefined, true), file);
process.stdout.write(
  Buffer.concat([Buffer.from(pins.definition, "hex"), Buffer.from(pins.election, "hex"), packet]),
);
