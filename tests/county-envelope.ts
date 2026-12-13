// Complete a staged two- or 65-ballot county packet using its signed public rows.
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { witnessedEvents } from "./mix-file-export.ts";
import { frameMixPacket, type MixSuffix } from "./mix-packet.ts";
import type { fixtureKey } from "./sig/composite.ts";

interface ElectionPrefix {
  pin: Uint8Array;
  code: Uint8Array;
  entries: Uint8Array[];
  note: (entries: Uint8Array[]) => Uint8Array;
  canvass: ReturnType<typeof fixtureKey>;
}

export function finishCountyPacket(dir: string, x: ElectionPrefix, suffix: MixSuffix): void {
  const n = x.entries.length - 9;
  assert(n === 2 || n === 65, "bounded county packet requires 2 or 65 ballots");
  const history = readFileSync(join(dir, "history.svt"));
  assert.equal(history.toString("ascii", 0, 4), "SVT1");
  assert.equal(history.readUInt32BE(4), x.entries.length);
  assert.equal(history.readUInt32BE(20), n);
  const entries = x.entries.concat(
    [suffix.sum, ...suffix.stages, ...suffix.openings, ...suffix.ballots, suffix.count].map(
      (r) => r.entry,
    ),
  );
  const note = x.note(entries);
  const exchange = witnessedEvents(x.pin, x.code, entries, x.note, x.canvass);
  const packet = frameMixPacket(history, note, suffix, exchange);
  writeFileSync(join(dir, "events.json"), exchange[0]);
  writeFileSync(join(dir, "record.svu2"), packet);
}
