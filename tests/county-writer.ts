// Stream the single-cast county rehearsal into the SVT1 accepted by TallyWire.readClosedCounty.
import assert from "node:assert/strict";
import { createWriteStream } from "node:fs";
import { mkdtemp, open, rename, rm } from "node:fs/promises";
import { join } from "node:path";
import { pipeline } from "node:stream/promises";

const mib = 1024 * 1024;
const maxVoters = 48_898;

interface CountyHistory {
  definition: Uint8Array;
  note: Uint8Array;
  lock: Uint8Array;
  head: Uint8Array;
  entries: Uint8Array[];
  ceremony: Uint8Array[];
  roll: { leaf: Uint8Array; credential: Uint8Array }[];
  ballotsFile: string;
  bodies: [Uint8Array, Uint8Array];
}

function word(value: number): Buffer {
  const bytes = Buffer.alloc(4);
  bytes.writeUInt32BE(value);
  return bytes;
}

function* frame(bytes: Uint8Array): Generator<Uint8Array> {
  yield word(bytes.length);
  if (bytes.length) yield bytes;
}

// Four words per ballot: header length, credential length, part count, part length.
// A word or a payload may cross a stream chunk boundary.
async function* checkedBallots(
  chunks: AsyncIterable<Buffer>,
  expectedSize: number,
  voters: number,
): AsyncGenerator<Buffer> {
  let size = 0;
  let words = 0;
  let wordBytes = 0;
  let value = 0;
  let remaining = 0;
  for await (const chunk of chunks) {
    size += chunk.length;
    assert(size <= expectedSize, "ballot spool grew");
    let pos = 0;
    while (pos < chunk.length) {
      if (remaining) {
        const take = Math.min(remaining, chunk.length - pos);
        remaining -= take;
        pos += take;
        continue;
      }
      assert(words < 4 * voters, "trailing ballot bytes");
      value = value * 256 + chunk.readUInt8(pos++);
      if (++wordBytes === 4) {
        const field = words++ % 4;
        if (field === 2) assert.equal(value, 1, "county ballot needs one part");
        else {
          assert(value <= (field === 3 ? 16 * mib : mib), "oversized ballot frame");
          remaining = value;
        }
        value = 0;
        wordBytes = 0;
      }
    }
    yield chunk;
  }
  assert(
    size === expectedSize && words === 4 * voters && wordBytes === 0 && remaining === 0,
    "short ballot spool",
  );
}

export async function writeCountyHistory(dir: string, x: CountyHistory): Promise<void> {
  const voters = x.roll.length;
  assert(voters >= 1 && voters <= maxVoters, "county voter count");
  assert.equal(x.entries.length, voters + 9, "county entry count");
  assert.equal(x.ceremony.length, 6, "county ceremony count");
  const counts = [x.entries.length, x.ceremony.length, voters, 0, voters, 2, 0];

  // TallyWire charges payload bytes except the definition and repeated checkpoint.
  let charged = 0;
  function charge(bytes: Uint8Array, limit: number): void {
    assert(bytes.length <= limit, "oversized history frame");
    charged += bytes.length;
  }
  assert(x.definition.length <= 16 * mib, "oversized definition");
  charge(x.note, mib);
  charge(x.lock, mib);
  charge(x.head, 16 * mib);
  for (const entry of x.entries) charge(entry, 65_535);
  for (const body of x.ceremony) charge(body, mib);
  for (const { leaf, credential } of x.roll) {
    charge(leaf, mib);
    charge(credential, mib);
  }
  for (const body of x.bodies) charge(body, mib);

  const spool = await open(x.ballotsFile, "r");
  try {
    const stat = await spool.stat();
    assert(stat.isFile() && stat.size >= 16 * voters, "invalid ballot spool");
    const payload = charged + stat.size - 16 * voters;
    assert(payload <= 768 * mib, "county payload budget exceeded");
    const frames = 5 + x.entries.length + x.ceremony.length + 2 * voters + 2;
    const size = 32 + 4 * frames + charged + x.definition.length + x.note.length + stat.size;
    assert(size <= 800 * mib, "county packet budget exceeded");

    async function* packet(): AsyncGenerator<Uint8Array> {
      yield Buffer.from("SVT1");
      for (const count of counts) yield word(count);
      for (const bytes of [x.definition, x.note, x.lock, x.head, x.note]) yield* frame(bytes);
      for (const entry of x.entries) yield* frame(entry);
      for (const body of x.ceremony) yield* frame(body);
      for (const { leaf, credential } of x.roll) {
        yield* frame(leaf);
        yield* frame(credential);
      }
      yield* checkedBallots(spool.createReadStream({ autoClose: false }), stat.size, voters);
      for (const body of x.bodies) yield* frame(body);
    }

    const staging = await mkdtemp(join(dir, ".county-history-"));
    try {
      const path = join(staging, "history.svt");
      await pipeline(packet(), createWriteStream(path, { flags: "wx", mode: 0o600 }));
      await rename(path, join(dir, "history.svt"));
    } finally {
      await rm(staging, { recursive: true, force: true });
    }
  } finally {
    await spool.close();
  }
}
