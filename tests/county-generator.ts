// File-based producer for the signed county rehearsal. Only public ballot
// parts and submission evidence reach the temporary spools.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  closeSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import type { Row as CipherRow } from "../engine/shuffle.ts";
import { frame } from "../remote/format2/recording.ts";
import type { CountyPacketInput } from "./county-packet.ts";
import { item } from "./helpers.ts";
import { decode, type Value } from "./reference/cbor.ts";
import { G, P, pow } from "./reference/group.ts";
import { cbor, sha } from "./results-export-fixture.ts";
import { fromBigEndian } from "./sig/harness.ts";
import { writeCountyHistory } from "./county-writer.ts";

type Bytes = Uint8Array;
interface Row {
  entry: Bytes;
  body: Bytes;
}
interface Build {
  pin: Bytes;
  code: Bytes;
  definition: Bytes;
  head: Bytes;
  lock: Row;
  ceremony: Row[];
  roll: { leaf: Bytes; credential: Bytes }[];
  binding(i: number): Bytes;
  sign(i: number, part: Buffer): Row;
  note(entries: Bytes[]): Bytes;
  close(kind: "voting" | "canvass", entries: Bytes[], fingerprints: Value[]): Row;
}

const isArray = (v: Value): v is readonly Value[] => Array.isArray(v);
const array = (v: Value): readonly Value[] => {
  assert(isArray(v));
  return v;
};
const writtenA = pow(G, 0x4100n);
function checkedRow(part: Buffer, last: boolean): CipherRow<bigint> {
  const reader = decode({ depth: 16, size: part.length }, part);
  assert(reader.ok);
  const fields = array(reader.value);
  assert.equal(fields[0], "city");
  const marks = array(item(fields, 1));
  const slots = array(item(fields, 4));
  assert.equal(marks.length, 4);
  assert.equal(slots.length, 1);
  const textSlot = array(item(slots, 0));
  assert.equal(textSlot.length, 1);
  // K=g^7 for this synthetic election. Check all five ciphertexts, including the empty texts.
  return marks.concat(textSlot).map((ciphertext, j) => {
    const [pad, value] = array(ciphertext);
    assert(
      pad instanceof Uint8Array &&
        value instanceof Uint8Array &&
        pad.length === 512 &&
        value.length === 512,
    );
    const expected = j === 4 ? (last ? writtenA : 1n) : j === (last ? 3 : 0) ? G : 1n;
    const alpha = fromBigEndian(pad),
      beta = fromBigEndian(value);
    assert.equal(beta, (pow(alpha, 7n) * expected) % P);
    return [alpha, beta];
  });
}

function withFile<T>(path: string, flag: string, fn: (fd: number) => T): T {
  const fd = openSync(path, flag);
  try {
    return fn(fd);
  } finally {
    closeSync(fd);
  }
}
function readExactly(fd: number, n: number): Buffer {
  const b = Buffer.allocUnsafe(n);
  let at = 0;
  while (at < n) {
    const read = readSync(fd, b, at, n - at, null);
    assert(read > 0, "truncated county ballot part");
    at += read;
  }
  return b;
}

type PacketEvidence = Pick<
  CountyPacketInput,
  "entries" | "canvassRoot" | "rows" | "trackers" | "fingerprint"
>;
export async function generateCountyHistory(
  dir: string,
  x: Build,
  complete?: (dir: string, evidence: PacketEvidence) => Promise<void>,
): Promise<void> {
  mkdirSync(dir, { recursive: true });
  const work = mkdtempSync(join(dir, ".county-"));
  const n = x.roll.length;
  const partsFile = join(work, "parts.frames"),
    ballotsFile = join(work, "ballots.frames");
  try {
    const hashes = Buffer.alloc(n * 32);
    for (let i = 0; i < n; i++) {
      const binding = x.binding(i);
      assert.equal(binding.length, 32);
      hashes.set(binding, i * 32);
    }
    withFile(partsFile, "wx", (fd) =>
      execFileSync("build/county/CountySeal", [String(n), "8"], {
        input: hashes,
        stdio: ["pipe", fd, "inherit"],
      }),
    );
    const fingerprint = createHash("shake256", { outputLength: 48 });
    fingerprint.update("sv2/fingerprint\0");
    const entries: Bytes[] = [];
    for (const row of x.ceremony.concat(x.lock)) {
      entries.push(row.entry);
      fingerprint.update(row.entry).update(row.body);
    }
    fingerprint.update(x.definition).update(x.head);
    for (const voter of x.roll) fingerprint.update(voter.leaf).update(voter.credential);
    const trackers = Buffer.alloc(n * 32);
    const rows: CipherRow<bigint>[] = [];
    const onePart = Buffer.from([0, 0, 0, 1]);
    withFile(partsFile, "r", (input) =>
      withFile(ballotsFile, "wx", (output) => {
        for (let i = 0; i < n; i++) {
          const length = readExactly(input, 4).readUInt32BE();
          assert(length > 0 && length <= 16 << 20, "unexpected county ballot part length");
          const part = readExactly(input, length);
          const cells = checkedRow(part, i === n - 1);
          if (complete) rows.push(cells);
          const row = x.sign(i, part);
          const signed = decode({ depth: 16, size: row.body.length }, row.body);
          assert(signed.ok);
          const statement = array(signed.value).slice(0, -1);
          const tracker = sha(
            Buffer.concat([
              Buffer.from("sv2/id\0"),
              cbor([x.code, "ballot-header", 1n, statement]),
            ]),
          );
          trackers.set(tracker, i * 32);
          entries.push(row.entry);
          fingerprint.update(row.entry).update(row.body).update(part);
          writeFileSync(
            output,
            Buffer.concat([
              frame(row.body),
              frame(item(x.roll, i).credential),
              onePart,
              frame(part),
            ]),
          );
        }
        assert.equal(
          readSync(input, Buffer.alloc(1), 0, 1, null),
          0,
          "trailing county ballot part",
        );
      }),
    );
    const print = () => [["shake256-48", fingerprint.copy({ outputLength: 48 }).digest()]];
    const voting = x.close("voting", entries, print());
    entries.push(voting.entry);
    fingerprint.update(voting.entry).update(voting.body);
    const canvass = x.close("canvass", entries, print());
    entries.push(canvass.entry);
    await writeCountyHistory(work, {
      definition: x.definition,
      note: x.note(entries),
      lock: x.lock.body,
      head: x.head,
      entries,
      ceremony: x.ceremony.map((row) => row.body),
      roll: x.roll,
      ballotsFile,
      bodies: [voting.body, canvass.body],
    });
    writeFileSync(join(work, "pin.hex"), Buffer.from(x.pin).toString("hex") + "\n");
    writeFileSync(join(work, "code.hex"), Buffer.from(x.code).toString("hex") + "\n");
    writeFileSync(join(work, "trackers.bin"), trackers);
    const outputs = ["pin.hex", "code.hex", "trackers.bin", "history.svt"];
    if (complete) {
      const signed = decode({ depth: 16, size: canvass.body.length }, canvass.body);
      assert(signed.ok);
      const canvassRoot = item(array(signed.value), 2);
      assert(canvassRoot instanceof Uint8Array && canvassRoot.length === 32);
      fingerprint.update(canvass.entry).update(canvass.body);
      const ordered = rows.map((_, i) => trackers.subarray(32 * i, 32 * (i + 1)));
      await complete(work, { rows, entries, canvassRoot, trackers: ordered, fingerprint });
      outputs.push("record.svu2", "events.json");
    }
    for (const name of outputs) renameSync(join(work, name), join(dir, name));
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}
