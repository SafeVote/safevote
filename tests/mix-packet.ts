// Build one synthetic SVU2 from the fresh 46-field signed mix-reports election.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { frame } from "../remote/format2/recording.ts";
import { parseDefinitionLines } from "./definition-fixture.ts";
import { item } from "./helpers.ts";
import { decode, type Value } from "./reference/cbor.ts";
import { cbor, sha } from "./results-export-fixture.ts";

function word(n: number): Buffer {
  const b = Buffer.alloc(4);
  b.writeUInt32BE(n);
  return b;
}

const isArray = (v: Value): v is readonly Value[] => Array.isArray(v);
function array(raw: Uint8Array): readonly Value[] {
  const decoded = decode({ depth: 16, size: raw.length }, raw);
  assert(decoded.ok && isArray(decoded.value));
  return decoded.value;
}
function hashInput(tag: string, ...fields: Value[]): Buffer {
  return sha(Buffer.concat([Buffer.from("sv2/" + tag + "\0"), cbor(fields)]));
}

/** Recompute both anchors from the locked definition, roll head and six signed ceremony rows. */
function pinsFromHistory(history: Buffer) {
  assert.equal(history.toString("ascii", 0, 4), "SVT1");
  const nEntries = history.readUInt32BE(4);
  const nCeremony = history.readUInt32BE(8);
  assert.equal(nEntries, 13);
  assert.equal(nCeremony, 6);
  let at = 32; // SVT1 magic and seven counts.
  function take() {
    const length = history.readUInt32BE(at);
    at += 4;
    const start = at;
    at += length;
    assert(at <= history.length);
    return history.subarray(start, at);
  }
  const pin = sha(take());
  take(); // Canvass checkpoint.
  const lock = array(take());
  const rollDigest = sha(take());
  take(); // Closed history repeats the canvass checkpoint.
  const entries = Array.from({ length: nEntries }, take);
  const bodies = Array.from({ length: nCeremony }, take);
  const ids = bodies.map((body, i) => {
    const entry = array(item(entries, i));
    const kind = i < 2 ? "ceremony-commit" : i < 4 ? "ceremony-share" : "ceremony-final";
    assert.equal(entry[0], kind);
    const id = entry[3],
      bodyDigest = entry[4];
    assert(id instanceof Uint8Array && id.length === 32 && bodyDigest instanceof Uint8Array);
    assert.equal(Buffer.compare(bodyDigest, sha(body)), 0);
    return id;
  });
  const suite = Buffer.from(
    "78293530609732cecdf5c3e2af41b187ed3a7482fa40541eb860dffd1d20ad13",
    "hex",
  );
  const definition = hashInput("definition", suite, pin);
  const ceremony = hashInput(
    "ceremony",
    definition,
    ids.slice(0, 2),
    ids.slice(2, 4),
    ids.slice(4),
  );
  const finals = bodies.slice(4).map(array);
  const joint = item(item(finals, 0), 3);
  const shares = finals.map((body, i) => {
    assert.equal(body[0], BigInt(i + 1));
    assert.deepEqual(body[3], joint);
    return item(body, 2);
  });
  const code = hashInput(
    "keys",
    hashInput("roll", definition, rollDigest),
    ceremony,
    joint,
    shares,
  );
  assert.equal(Buffer.compare(cbor(lock.slice(0, 3)), cbor([pin, rollDigest, code])), 0);
  return { pin, code };
}

interface SignedRow {
  entry: Uint8Array;
  body: Uint8Array;
}

export interface MixSuffix {
  sum: SignedRow;
  stages: (SignedRow & { chunks: Uint8Array[]; proofs: Uint8Array[] })[];
  openings: (SignedRow & { chunks: Uint8Array[] })[];
  ballots: SignedRow[];
  count: SignedRow;
}

const rowFrames = (r: SignedRow) => [frame(r.entry), frame(r.body)];
const chunkFrames = (xs: Uint8Array[]) => [word(xs.length), ...xs.map((x) => frame(x))];

export function frameMixPacket(
  history: Uint8Array,
  note: Uint8Array,
  suffix: MixSuffix,
  exchange: readonly [Uint8Array, Uint8Array, Uint8Array, Uint8Array],
): Buffer {
  return Buffer.concat([
    Buffer.from("SVU2"),
    ...[1, suffix.stages.length, suffix.openings.length, suffix.ballots.length, 1].map(word),
    frame(history),
    frame(note),
    ...rowFrames(suffix.sum),
    ...suffix.stages.flatMap((r) => [
      ...rowFrames(r),
      ...chunkFrames(r.chunks),
      ...chunkFrames(r.proofs),
    ]),
    ...suffix.openings.flatMap((r) => [...rowFrames(r), ...chunkFrames(r.chunks)]),
    ...suffix.ballots.flatMap(rowFrames),
    ...rowFrames(suffix.count),
    ...exchange.map((x) => frame(x)),
  ]);
}

export function mixPacket(fields: readonly Uint8Array[]): Buffer {
  assert.equal(fields.length, 46);
  const at = (i: number) => item(fields, i);
  const row = (i: number) => ({ entry: at(i), body: at(i + 1) });
  const chunked = (i: number) => ({ ...row(i), chunks: [at(i + 2), at(i + 3)] });
  return frameMixPacket(
    at(2),
    at(3),
    {
      sum: row(23),
      stages: [5, 10].map((i) => ({
        entry: at(i),
        body: at(i + 1),
        chunks: [at(i + 2), at(i + 3)],
        proofs: [at(i + 4)],
      })),
      openings: [15, 19].map(chunked),
      ballots: [25, 27].map(row),
      count: row(29),
    },
    [at(37), at(38), at(39), at(40)],
  );
}

if (import.meta.main) {
  const [dir] = process.argv.slice(2);
  assert(dir && process.argv.length === 3, "usage: node tests/mix-packet.ts DIR");
  const output = execFileSync(
    process.execPath,
    ["tests/generate-views.ts", "--open-unit-write-in", "mix-reports"],
    {
      encoding: "utf8",
      maxBuffer: 4 << 20,
    },
  );
  const fields = parseDefinitionLines(output);
  const packet = mixPacket(fields);
  const { pin, code } = pinsFromHistory(item(fields, 2));
  assert.deepEqual(pin, item(fields, 0));
  assert.deepEqual(code, item(fields, 1));
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "pin.hex"), pin.toString("hex") + "\n");
  writeFileSync(join(dir, "code.hex"), code.toString("hex") + "\n");
  writeFileSync(join(dir, "record.svu2"), packet);
  writeFileSync(join(dir, "events.json"), item(fields, 37));
}
