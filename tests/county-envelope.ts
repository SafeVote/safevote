// Complete a staged two- or 65-ballot county packet using its signed public rows.
import assert from "node:assert/strict";
import { readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { writeCountyFiles } from "./county-files.ts";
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

export function finishCountyPacket(
  dir: string,
  x: ElectionPrefix,
  suffix: MixSuffix,
  detached: boolean,
): string[] {
  const n = x.entries.length - 9;
  assert(n === 2 || n === 65, "bounded county packet requires 2 or 65 ballots");
  // This producer uses the same row ranges for both shuffles, guardians and ballot reports.
  const ranges = suffix.ballots.length;
  assert(ranges > 0 && ranges <= 64, "county ballot report range count");
  for (const row of [...suffix.stages, ...suffix.openings])
    assert.equal(row.chunks.length, ranges, "county output ranges must align");
  for (const stage of suffix.stages)
    assert(stage.proofs.length > 0 && stage.proofs.length <= 53, "county proof chunk count");
  const path = join(dir, "history.svt");
  assert(statSync(path).size <= 16 * 1024 * 1024, "SVU2 history exceeds reader limit");
  const history = readFileSync(path);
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
  const [events, ...exportFields] = exchange;
  const files = detached ? writeCountyFiles(dir, note, suffix, exportFields) : [];
  const packet = frameMixPacket(history, note, suffix, exchange);
  writeFileSync(join(dir, "events.json"), events);
  writeFileSync(join(dir, "record.svu2"), packet);
  return [...files, "record.svu2", "events.json"];
}
