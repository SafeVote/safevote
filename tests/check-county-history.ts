// Compare the signed rehearsal's attachments with the Lean replay's ordered mix input.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
  closeSync,
  fstatSync,
  mkdtempSync,
  openSync,
  readSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fieldsOf, item, parse } from "./helpers.ts";
import { decode, type Value } from "./reference/cbor.ts";
import { readCheckpoint, readNote, treeHash } from "./reference/log.ts";
import { cbor, sha } from "./results-export-fixture.ts";
import { arrayHeader } from "./shuffle-transcript-vector.ts";

const mib = 1024 * 1024;
const rowSize = 1 + 5 * (1 + 2 * (3 + 512));

class Reader {
  size: number;
  position = 0;
  fd: number;
  constructor(path: string, maximum: number) {
    this.fd = openSync(path, "r");
    try {
      const stat = fstatSync(this.fd);
      assert(stat.isFile() && stat.size <= maximum, "oversized file");
      this.size = stat.size;
    } catch (error) {
      closeSync(this.fd);
      throw error;
    }
  }

  read(n: number): Buffer {
    assert(n <= this.size - this.position, "short file");
    const result = Buffer.allocUnsafe(n);
    let got = 0;
    while (got < n) {
      const count = readSync(this.fd, result, got, n - got, this.position + got);
      assert(count > 0, "unexpected EOF");
      got += count;
    }
    this.position += n;
    return result;
  }

  word(): number {
    return this.read(4).readUInt32BE();
  }
  frame(maximum: number): Buffer {
    const n = this.word();
    assert(n > 0 && n <= maximum, "invalid frame size");
    return this.read(n);
  }
}

function withReader<T>(path: string, maximum: number, use: (reader: Reader) => T): T {
  const reader = new Reader(path, maximum);
  try {
    return use(reader);
  } finally {
    closeSync(reader.fd);
  }
}

function file(path: string, maximum: number): Buffer {
  return withReader(path, maximum, (r) => r.read(r.size));
}

function list(v: Value | undefined, length?: number): readonly Value[] {
  assert(Array.isArray(v));
  if (length !== undefined) assert.equal(v.length, length);
  return v as readonly Value[];
}

function unpack(raw: Buffer, length?: number): readonly Value[] {
  const parsed = decode({ size: raw.length, depth: 16 }, raw);
  assert(parsed.ok);
  return list(parsed.value, length);
}

function digest(v: Value | undefined): Buffer {
  assert(v instanceof Uint8Array && v.length === 32);
  return Buffer.from(v);
}

function pin(path: string): Buffer {
  const raw = file(path, 65).toString("utf8");
  assert(/^[0-9a-f]{64}\n$/.test(raw));
  return Buffer.from(raw.trim(), "hex");
}

function domainHash(name: string, value: Value): Buffer {
  return createHash("sha256")
    .update("sv2/" + name + "\0")
    .update(cbor(value))
    .digest();
}

function check(dir: string, n: number, matrixPath: string): void {
  const definition = pin(join(dir, "pin.hex"));
  const code = pin(join(dir, "code.hex"));
  const report = fieldsOf(parse(file(join(dir, "replay.json"), 8192).toString()));
  const trackers = file(join(dir, "trackers.bin"), n * 32);
  assert.equal(trackers.length, n * 32);
  const unit = domainHash("mix-unit", [code, "city-mix", ["city"], 0n]);
  const firstInput = createHash("sha256")
    .update("sv2/mix-input\0")
    .update(arrayHeader(3))
    .update(cbor(code))
    .update(cbor(unit))
    .update(arrayHeader(n));
  const prefix = Buffer.from(arrayHeader(n));
  const matrixBytes = prefix.length + n * rowSize;
  withReader(join(dir, "history.svt"), 800 * mib, (history) =>
    withReader(matrixPath, matrixBytes, (matrix) => {
      assert(matrix.read(prefix.length).equals(prefix));
      const matrixHash = createHash("sha256").update(prefix);
      assert.equal(history.read(4).toString(), "SVT1");
      assert.deepEqual(
        Array.from({ length: 7 }, () => history.word()),
        [n + 9, 6, n, 0, n, 2, 0],
      );
      assert(sha(history.frame(16 * mib)).equals(definition));
      const note = history.frame(mib);
      const lock = history.frame(mib);
      const head = history.frame(16 * mib);
      assert(history.frame(mib).equals(note));
      const lockFields = unpack(lock, 4);
      assert(digest(lockFields[0]).equals(definition));
      assert(digest(lockFields[1]).equals(sha(head)));
      assert(digest(lockFields[2]).equals(code));

      const entries = Array.from({ length: n + 9 }, () => history.frame(65_535));
      const checkedEntry = (pos: number, kind: string, body: Buffer): readonly Value[] => {
        const entry = unpack(item(entries, pos), 6);
        assert.deepEqual(entry.slice(0, 3), [kind, 1n, 1n]);
        assert(digest(entry[4]).equals(sha(body)));
        return entry;
      };
      for (const [i, kind] of ["commit", "commit", "share", "share", "final", "final"].entries()) {
        checkedEntry(i, "ceremony-" + kind, history.frame(mib));
      }
      checkedEntry(6, "lock", lock);
      const leaves: Buffer[] = [];
      const roll = new Map<string, string>();
      const credentialIds = new Set<string>();
      for (let i = 0; i < n; i++) {
        const raw = history.frame(mib);
        const leaf = unpack(raw, 6);
        leaves.push(raw);
        const handle = digest(leaf[0]).toString("hex");
        const id = digest(leaf[1]);
        assert(id.equals(sha(history.frame(mib))));
        assert.deepEqual(leaf.slice(2, 5), ["west", "ward", "voter"]);
        assert(!roll.has(handle) && !credentialIds.has(id.toString("hex")), "reused registration");
        roll.set(handle, id.toString("hex"));
        credentialIds.add(id.toString("hex"));
      }
      const rollHead = unpack(head, 4);
      assert.equal(rollHead[0], BigInt(n));
      assert(digest(rollHead[1]).equals(treeHash(leaves)));

      const seen = new Set<string>();
      for (let i = 0; i < n; i++) {
        const header = history.frame(mib);
        const entry = checkedEntry(7 + i, "ballot-header", header);
        const fields = unpack(header, 7);
        const [tag, subject] = list(fields[0], 2);
        assert.equal(tag, "public");
        const handle = digest(subject);
        const id = digest(fields[1]);
        assert.equal(roll.get(handle.toString("hex")), id.toString("hex"));
        roll.delete(handle.toString("hex")); // Each registered voter casts once.
        assert.deepEqual(fields.slice(2, 5), [0n, 1n, "west"]);
        assert(cbor(list(entry[5])).equals(cbor([handle, id, 0n, 1n])));
        const tracker = digest(entry[3]);
        assert(tracker.equals(domainHash("id", [code, "ballot-header", 1n, fields.slice(0, 6)])));
        assert(tracker.equals(trackers.subarray(i * 32, (i + 1) * 32)));
        assert(!seen.has(tracker.toString("hex")), "repeated tracker");
        seen.add(tracker.toString("hex"));
        firstInput.update(cbor(tracker));
        assert(id.equals(sha(history.frame(mib))));
        assert.equal(history.word(), 1);
        const raw = history.frame(16 * mib);
        const [contest, partDigest] = list(item(list(fields[5], 1), 0), 2);
        assert.equal(contest, "city");
        assert(digest(partDigest).equals(sha(raw)));
        const part = unpack(raw, 5);
        assert.equal(part[0], contest);
        const textChunks = list(item(list(part[4], 1), 0), 1);
        const cells = [...list(part[1], 4), ...textChunks];
        for (const cell of cells) {
          for (const coordinate of list(cell, 2))
            assert(coordinate instanceof Uint8Array && coordinate.length === 512);
        }
        const row = matrix.read(rowSize);
        assert(row.equals(cbor(cells)), "matrix row " + i + " differs from the signed ballot part");
        matrixHash.update(row);
      }
      assert.equal(roll.size, 0);
      const canvassRoot = treeHash(entries.slice(0, -1));
      for (const [offset, phase] of ["voting", "canvass"].entries()) {
        const pos = n + 7 + offset;
        const projection = list(checkedEntry(pos, "close-row", history.frame(mib))[5], 3);
        assert.equal(projection[0], phase);
        assert.equal(projection[1], BigInt(pos));
        assert(
          digest(projection[2]).equals(
            offset === 1 ? canvassRoot : treeHash(entries.slice(0, pos)),
          ),
        );
      }
      assert.equal(history.position, history.size);
      assert.equal(matrix.position, matrix.size);
      const checkpoint = readCheckpoint(readNote(note).text);
      const root = Buffer.from(treeHash(entries));
      assert.equal(checkpoint.size, entries.length);
      assert(root.equals(checkpoint.root));
      const expected = {
        definitionPin: definition.toString("hex"),
        electionCode: code.toString("hex"),
        unit: unit.toString("hex"),
        stageZeroInput: firstInput.digest("hex"),
        historyRoot: root.toString("hex"),
        canvassRoot: Buffer.from(canvassRoot).toString("hex"),
        registered: n,
        cast: n,
        counted: n,
        rows: n,
        columns: 5,
        entries: n + 9,
        votingClosePosition: n + 7,
        canvassClosePosition: n + 8,
        historyBytes: history.size,
        matrixBytes,
        matrixSha256: matrixHash.digest("hex"),
      };
      for (const [key, value] of Object.entries(expected)) assert.equal(report[key], value, key);
    }),
  );
}

const [dir, count] = process.argv.slice(2);
assert(
  dir && count && ["2", "65", "48898"].includes(count) && process.argv.length === 4,
  "usage: node tests/check-county-history.ts DIR 2|65|48898",
);
const n = Number(count);
const path = join(dir, "matrix.cbor");
check(dir, n, path);
if (n === 2) {
  const raw = file(path, 1 + 2 * rowSize);
  const tmp = mkdtempSync(join(tmpdir(), "county-matrix-controls-"));
  try {
    const changed = Buffer.from(raw);
    changed.writeUInt8(changed.readUInt8(6) ^ 1, 6); // First byte of first alpha, after headers.
    const swapped = Buffer.concat([
      raw.subarray(0, 1),
      raw.subarray(1 + rowSize),
      raw.subarray(1, 1 + rowSize),
    ]);
    for (const [name, bytes] of [
      ["changed", changed],
      ["swapped", swapped],
    ] as const) {
      const variant = join(tmp, name);
      writeFileSync(variant, bytes);
      assert.throws(() => check(dir, n, variant), /matrix row 0 differs/);
    }
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}
console.log("Checked " + n + " registered voters, casts, trackers and five-column matrix rows.");
