// Split a retained SVU1 at its signing boundary. The replay callbacks hold only
// the original public rows and note; neither callback can sign a new statement.
import assert from "node:assert/strict";
import type { SignedRow } from "../remote/format2/close.ts";
import type { Operators } from "../remote/format2/operator.ts";
import { frame } from "../remote/format2/recording.ts";
import { decode, type Value } from "./reference/cbor.ts";
import { readNote } from "./reference/log.ts";
import { cbor } from "./results-export-fixture.ts";
import { word } from "./review-fixture.ts";

interface CountExample {
  statement: Buffer;
  entry: Buffer;
  body: Buffer;
}

interface OpenCountPrefix {
  prefix: Buffer;
  closed: Buffer;
  sums: CountExample[];
  units: Buffer[];
  rows: CountExample[];
  checkpoint: Buffer;
  note: Buffer;
  operators: Pick<Operators, "count" | "witness">;
  draft(rows?: readonly SignedRow[], note?: Uint8Array): Buffer;
}

class Frames {
  position: number;
  readonly bytes: Buffer;
  constructor(bytes: Buffer, position: number) {
    this.bytes = bytes;
    this.position = position;
  }
  word(): number {
    const n = this.bytes.readUInt32BE(this.position);
    this.position += 4;
    return n;
  }
  frame(): Buffer {
    const size = this.word();
    const start = this.position;
    this.position += size;
    assert(this.position <= this.bytes.length, "truncated fixture frame");
    return this.bytes.subarray(start, this.position);
  }
  skipRows(count: number, chunked: boolean): void {
    for (let i = 0; i < count; i++) {
      this.frame();
      this.frame();
      if (chunked) {
        const chunks = this.word();
        for (let j = 0; j < chunks; j++) this.frame();
      }
    }
  }
}

const isArray = (value: Value): value is readonly Value[] => Array.isArray(value);

function array(bytes: Buffer): readonly Value[] {
  const value = decode({ depth: 16, size: bytes.length }, bytes);
  assert(value.ok && isArray(value.value));
  return value.value;
}

function copies(examples: CountExample[]) {
  return examples.map((r) => ({
    entry: Buffer.from(r.entry),
    body: Buffer.from(r.body),
    statement: Buffer.from(r.statement),
  }));
}

export function openCountPrefix(record: Uint8Array): OpenCountPrefix {
  const bytes = Buffer.from(record);
  assert.equal(bytes.toString("ascii", 0, 4), "SVU1");
  const source = new Frames(bytes, 4);
  const sumCount = source.word();
  const unitCount = source.word();
  const openCount = source.word();
  const closed = source.frame();
  const endOfClosed = source.position;
  const note = source.frame();
  const checkpoint = Buffer.from(readNote(note).text);
  const startOfEvidence = source.position;
  function readCount(kind: "sum" | "open"): CountExample {
    const entry = source.frame();
    const body = source.frame();
    const fields = array(body);
    assert.equal(fields[1], kind);
    // prepare-record consumes the unsigned fields and binds the election and row kind.
    return { entry, body, statement: cbor(fields.slice(0, -1)) };
  }
  const sums = Array.from({ length: sumCount }, () => readCount("sum"));
  const units = Array.from({ length: unitCount }, () => {
    const start = source.position;
    const stages = source.word();
    const openings = source.word();
    const ballots = source.word();
    source.skipRows(stages + openings, true);
    source.skipRows(ballots, false);
    return bytes.subarray(start, source.position);
  });
  const endOfEvidence = source.position;
  const rows = Array.from({ length: openCount }, () => readCount("open"));
  assert.equal(source.position, bytes.length);
  function draft(selected: readonly SignedRow[] = [], signedNote: Uint8Array = Buffer.alloc(0)) {
    return Buffer.concat([
      bytes.subarray(0, 12),
      word(selected.length, 4),
      bytes.subarray(16, endOfClosed),
      word(signedNote.length, 4),
      signedNote,
      bytes.subarray(startOfEvidence, endOfEvidence),
      ...selected.flatMap((r) => [frame(r.entry), frame(r.body)]),
    ]);
  }
  assert.deepEqual(draft(rows, note), bytes);
  return {
    prefix: draft(),
    closed: Buffer.from(closed),
    sums: copies(sums),
    units: units.map((unit) => Buffer.from(unit)),
    rows: copies(rows),
    checkpoint: Buffer.from(checkpoint),
    note: Buffer.from(note),
    draft,
    operators: {
      count(statement) {
        const row =
          rows.find((r) => r.statement.equals(statement)) ??
          sums.find((r) => r.statement.equals(statement));
        assert(row, "no archived signature for requested count statement");
        return { entry: Buffer.from(row.entry), body: Buffer.from(row.body) };
      },
      witness(request) {
        assert.deepEqual(request, checkpoint, "no archived signatures for requested checkpoint");
        return Buffer.from(note);
      },
    },
  };
}
