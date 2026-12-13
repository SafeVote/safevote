// Complete a staged county election from its signed public rows.
import assert from "node:assert/strict";
import { closeSync, fstatSync, openSync, readFileSync, readSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { countyRows, writeCountyFiles } from "./county-files.ts";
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

type Output = "packet" | "packet-and-files" | "files";

function readHistory(path: string, filesOnly: boolean): Buffer {
  const fd = openSync(path, "r");
  try {
    const stat = fstatSync(fd);
    const limit = (filesOnly ? 800 : 16) * 1024 * 1024;
    assert(
      stat.isFile() && stat.size >= 32 && stat.size <= limit,
      "unexpected county history size",
    );
    if (!filesOnly) return readFileSync(fd);
    // The detached writer needs only the magic and the counts through nBallots.
    const prefix = Buffer.alloc(24);
    let at = 0;
    while (at < prefix.length) {
      const n = readSync(fd, prefix, at, prefix.length - at, null);
      assert(n > 0, "truncated county history prefix");
      at += n;
    }
    return prefix;
  } finally {
    closeSync(fd);
  }
}

export function finishCountyPacket(
  dir: string,
  x: ElectionPrefix,
  suffix: MixSuffix,
  output: Output,
  wrongSum?: MixSuffix["sum"],
): string[] {
  const n = x.entries.length - 9;
  const filesOnly = output === "files";
  assert(filesOnly ? n === 65 || n === 48_898 : n === 2 || n === 65, "county workload");
  // This producer uses the same row ranges for both shuffles, guardians and ballot reports.
  const ranges = suffix.ballots.length;
  assert(ranges > 0 && ranges <= 64, "county ballot report range count");
  if (filesOnly) assert.equal(ranges, n === 65 ? 5 : 24, "detached county ranges");
  for (const row of [...suffix.stages, ...suffix.openings])
    assert.equal(row.chunks.length, ranges, "county output ranges must align");
  for (const stage of suffix.stages)
    assert(stage.proofs.length > 0 && stage.proofs.length <= 53, "county proof chunk count");
  const history = readHistory(join(dir, "history.svt"), filesOnly);
  assert.equal(history.toString("ascii", 0, 4), "SVT1");
  assert.equal(history.readUInt32BE(4), x.entries.length);
  assert.equal(history.readUInt32BE(8), 6);
  assert.equal(history.readUInt32BE(12), n);
  assert.equal(history.readUInt32BE(16), 0);
  assert.equal(history.readUInt32BE(20), n);
  const entries = x.entries.concat(countyRows(suffix).map((r) => r.entry));
  const note = x.note(entries);
  const exchange = witnessedEvents(x.pin, x.code, entries, x.note, x.canvass);
  const [events, ...exportFields] = exchange;
  const negative = wrongSum && {
    note: x.note(entries.with(x.entries.length, wrongSum.entry)),
    sum: wrongSum,
  };
  const files =
    output === "packet" ? [] : writeCountyFiles(dir, note, suffix, exportFields, negative);
  if (!filesOnly) {
    writeFileSync(join(dir, "record.svu2"), frameMixPacket(history, note, suffix, exchange));
    files.push("record.svu2");
  }
  writeFileSync(join(dir, "events.json"), events);
  return [...files, "events.json"];
}
