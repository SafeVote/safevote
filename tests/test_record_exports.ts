// Independent event fields and record root come from the SVT1 bytes. The
// rehearsed revote and the newly generated zero-turnout election fix the two
// expected participation lists independently of the production exporter.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runPublicVerifier } from "../clients/typescript/public-input.ts";
import type { Pins } from "../remote/format2/recording.ts";
import { decode, type Value } from "./reference/cbor.ts";
import {
  cbor,
  exportProof,
  sha,
  signedExportFixture,
  tallyLog,
  witnessedPacket,
  type RecordKind,
} from "./results-export-fixture.ts";
import { fixtureKey } from "./sig/composite.ts";
import { fixedVectors } from "./sig/fixed-vectors.ts";

const isArray = (value: Value): value is readonly Value[] => Array.isArray(value);
const kinds = ["participation", "events"] as const;
const digests = {
  participation: "246a82ecfa6702469b55f7b49e078dc371fe8764ccc8e26d23d0611fdc0377b4",
  events: "6ec97ada74101280dc822899cb03de5e461dfb361123b0ab5ca699333c8c07f3",
};
const signedDigests = {
  participation: {
    file: "74512da434c42fd0cb0b8612be68b284b28141c04d22cd82018e004fa3809a0a",
    detached: "65f8a5dd752bd5b28094afc3d73f9bd9eb0a9ad8f1cea3f5e662520b046d2b60",
    witnessed: "151ab7843c7c37e15a09b8de5578382b1cd0d6f632209d57d93d7d9519cfe491",
    trials: "45c58084c59168da46304c966101ea7de5e45786c785427b8004ea9525e017ef",
  },
  events: {
    file: "d27d8727b004069640527878c8525c94b7e2d272cf861662b1038a665f5af59a",
    detached: "5dc89ffc39e5ef4d3df21063ec30754bc136de23373270b7106320364de480e1",
    witnessed: "761253d679668c92ba59f14e06af84bf48c4aada8b60b1f08f5b89a08062f9e1",
    trials: "9cdb2f97c8da348db457d0049274e5d37d2339c51ea47a9abece8a3d229c9030",
  },
};
function renderExpected(
  kind: RecordKind,
  pins: Pins,
  log: ReturnType<typeof tallyLog>,
  handles: string[],
) {
  const header = {
    checkpoint: {
      root: Buffer.from(log.checkpoint.root).toString("hex"),
      size: log.entries.length,
    },
    definition: pins.definition,
    election: pins.election,
  };
  const events = log.entries.map((entry, position) => {
    const row = decode({ depth: 16, size: 65535 }, entry);
    assert(row.ok && isArray(row.value));
    const [rowType, version, critical] = row.value;
    assert(typeof rowType === "string" && typeof version === "bigint");
    assert(critical === 0n || critical === 1n);
    return { critical: critical === 1n, position, rowType, version: version.toString() };
  });
  const fields = kind === "participation" ? { handles } : { events };
  return Buffer.from(
    JSON.stringify({ ...header, ...fields, profile: "safevote-" + kind + "-v1" }) + "\n",
  );
}
function command(name: string, pins: Pins, input: Buffer, expected: Buffer | string) {
  const args = [name, "test", pins.definition, pins.election];
  const reply = runPublicVerifier(
    ".lake/build/bin/safevote",
    args,
    input,
    typeof expected === "string" ? 1024 : expected.length + 1,
  );
  assert.ifError(reply.error);
  assert.equal(reply.signal, null);
  assert.equal(reply.stderr.length, 0, reply.stderr.toString());
  assert.equal(reply.status, typeof expected === "string" ? 1 : 0, reply.stdout.toString());
  assert.deepEqual(
    reply.stdout,
    typeof expected === "string" ? Buffer.from("refuse " + expected + "\n") : expected,
  );
}

const dir = "examples/sv2/rehearsal/";
const pins = {
  definition: readFileSync(dir + "definition.txt", "utf8").trim(),
  election: readFileSync(dir + "election.txt", "utf8").trim(),
};
const svt = readFileSync(dir + "record.svt");
const log = tallyLog(svt);
const args = process.argv.slice(2);
const fixed = args.length === 1 && args[0] === "--fixed-vectors";
assert(fixed || args.length === 0, "usage: node tests/test_record_exports.ts [--fixed-vectors]");
const fresh = await signedExportFixture(fixed);
const freshLog = tallyLog(fresh.svt);
const outsider = fixed ? fixedVectors(["--record-export-outsider"]).key(true) : fixtureKey(true);
for (const kind of kinds) {
  const other = kind === "events" ? "participation" : "events";
  const render = "export-" + kind;
  const detached = "verify-" + kind + "-export";
  const witnessed = "verify-witnessed-" + kind + "-export";

  // Reissue changes the vote while preserving this participant's roll handle.
  const golden = renderExpected(kind, pins, log, ["4d2".padStart(64, "0")]);
  assert.equal(sha(golden).toString("hex"), digests[kind]);
  assert.deepEqual(readFileSync("examples/sv2/exchange/" + kind + ".json"), golden);
  command(render, pins, svt, golden);
  command(render, { ...pins, election: "00".repeat(32) }, svt, "lock.code");
  command(render, pins, svt.subarray(0, -1), "invalid-wire");

  const trials: string[][] = [];
  function verify(name: string, input: Buffer, expected: Buffer | string) {
    command(name, fresh.pins, input, expected);
    if (fixed)
      trials.push([
        name,
        sha(input).toString("hex"),
        typeof expected === "string" ? "refuse " + expected : sha(expected).toString("hex"),
      ]);
  }
  const file = renderExpected(kind, fresh.pins, freshLog, []);
  verify(render, fresh.svt, file);
  const digest = sha(file);
  const good = fresh.signRow(kind, digest);
  const packet = good.attached(good.fields);
  verify(detached, packet, file);
  const changed = fresh.signRow(kind, sha(file.subarray(0, -1)));
  verify(detached, changed.attached(changed.fields), "export.mismatch");
  const wrong = fresh.signRow(kind, digest, [{ index: 0n, key: outsider }]);
  verify(detached, wrong.attached(wrong.fields), "export.signature");
  const missing = fresh.signRow(kind, digest, []);
  verify(detached, missing.attached(missing.fields), "encoding.shape");
  const signer = { index: 0n, key: fresh.canvass };
  const duplicate = fresh.signRow(kind, digest, [signer, signer]);
  verify(detached, duplicate.attached(duplicate.fields), "export.signature");
  const swapped = fresh.signRow(other, digest);
  verify(detached, swapped.attached(swapped.fields), "encoding.shape");
  verify(detached, good.attached([other, digest]), "row.public");
  verify(detached, Buffer.concat([packet, Buffer.from([0])]), "invalid-wire");

  const intervening = cbor(["extension", 1n, 0n, Buffer.alloc(32, 11), Buffer.alloc(32, 12), []]);
  const proof = await exportProof(
    fresh.witness,
    freshLog.checkpoint,
    freshLog.entries,
    [intervening, good.entry],
    1,
  );
  const placed = witnessedPacket(packet, proof);
  verify(witnessed, placed, file);
  verify(witnessed, packet, "invalid-wire");
  verify(
    witnessed,
    witnessedPacket(packet, { ...proof, index: proof.index - 1n }),
    "log.inclusion",
  );
  verify(
    witnessed,
    witnessedPacket(packet, { ...proof, index: BigInt(freshLog.entries.length - 1) }),
    "log.consistency",
  );
  verify(witnessed, witnessedPacket(packet, { ...proof, consistency: [] }), "log.consistency");
  if (fixed) {
    const checked = {
      file: digest.toString("hex"),
      detached: sha(packet).toString("hex"),
      witnessed: sha(placed).toString("hex"),
      // Includes complete inputs of all malformed and re-signed cases, in test order.
      trials: sha(Buffer.from(JSON.stringify(trials))).toString("hex"),
    };
    assert.deepEqual(checked, signedDigests[kind], kind + " seeded capture");
    console.log(kind, trials.length, "generated commands checked", checked.trials);
  }
}
console.log(
  "Participation and event files match the independent rehearsal bytes and signed and witnessed exports.",
);
