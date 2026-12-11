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

const isArray = (value: Value): value is readonly Value[] => Array.isArray(value);
const kinds = ["participation", "events"] as const;
const digests = {
  participation: "246a82ecfa6702469b55f7b49e078dc371fe8764ccc8e26d23d0611fdc0377b4",
  events: "6ec97ada74101280dc822899cb03de5e461dfb361123b0ab5ca699333c8c07f3",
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
const fresh = await signedExportFixture();
const freshLog = tallyLog(fresh.svt);
const outsider = fixtureKey(true);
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

  const file = renderExpected(kind, fresh.pins, freshLog, []);
  command(render, fresh.pins, fresh.svt, file);
  const digest = sha(file);
  const good = fresh.signRow(kind, digest);
  const packet = good.attached(good.fields);
  command(detached, fresh.pins, packet, file);
  const changed = fresh.signRow(kind, sha(file.subarray(0, -1)));
  command(detached, fresh.pins, changed.attached(changed.fields), "export.mismatch");
  const wrong = fresh.signRow(kind, digest, [{ index: 0n, key: outsider }]);
  command(detached, fresh.pins, wrong.attached(wrong.fields), "export.signature");
  const missing = fresh.signRow(kind, digest, []);
  command(detached, fresh.pins, missing.attached(missing.fields), "encoding.shape");
  const signer = { index: 0n, key: fresh.canvass };
  const duplicate = fresh.signRow(kind, digest, [signer, signer]);
  command(detached, fresh.pins, duplicate.attached(duplicate.fields), "export.signature");
  const swapped = fresh.signRow(other, digest);
  command(detached, fresh.pins, swapped.attached(swapped.fields), "encoding.shape");
  command(detached, fresh.pins, good.attached([other, digest]), "row.public");
  command(detached, fresh.pins, Buffer.concat([packet, Buffer.from([0])]), "invalid-wire");

  const intervening = cbor(["extension", 1n, 0n, Buffer.alloc(32, 11), Buffer.alloc(32, 12), []]);
  const proof = await exportProof(
    fresh.witness,
    freshLog.checkpoint,
    freshLog.entries,
    [intervening, good.entry],
    1,
  );
  command(witnessed, fresh.pins, witnessedPacket(packet, proof), file);
  command(witnessed, fresh.pins, packet, "invalid-wire");
  command(
    witnessed,
    fresh.pins,
    witnessedPacket(packet, { ...proof, index: proof.index - 1n }),
    "log.inclusion",
  );
  command(
    witnessed,
    fresh.pins,
    witnessedPacket(packet, { ...proof, index: BigInt(freshLog.entries.length - 1) }),
    "log.consistency",
  );
  command(
    witnessed,
    fresh.pins,
    witnessedPacket(packet, { ...proof, consistency: [] }),
    "log.consistency",
  );
}
console.log(
  "Participation and event files match the independent rehearsal bytes and fresh signed and witnessed exports.",
);
