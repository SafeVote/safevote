// Detached public evidence for the file-backed county replay.
import assert from "node:assert/strict";
import { closeSync, openSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { MixSuffix } from "./mix-packet.ts";

function writeFrame(fd: number, data: Uint8Array): void {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.byteLength);
  writeFileSync(fd, length);
  writeFileSync(fd, data);
}

export function countyRows(suffix: MixSuffix): MixSuffix["sum"][] {
  return [suffix.sum, ...suffix.stages, ...suffix.openings, ...suffix.ballots, suffix.count];
}

export function writeCountyFiles(
  dir: string,
  note: Uint8Array,
  suffix: MixSuffix,
  exchange: readonly [entry: Uint8Array, body: Uint8Array, placement: Uint8Array],
  wrongSum?: { note: Uint8Array; sum: MixSuffix["sum"] },
): string[] {
  assert.equal(suffix.stages.length, 2, "expected both county shuffle stages");
  assert.equal(suffix.openings.length, 2, "expected both county guardian openings");
  const created: string[] = [];
  function create(name: string, write: (fd: number) => void): void {
    const path = join(dir, name);
    const fd = openSync(path, "wx", 0o600);
    created.push(name);
    try {
      write(fd);
    } finally {
      closeSync(fd);
    }
  }

  try {
    for (const [i, stage] of suffix.stages.entries()) {
      create(`stage-${i}.outputs`, (fd) => {
        for (const chunk of stage.chunks) writeFrame(fd, chunk);
      });
      create(`stage-${i}.proof`, (fd) => {
        for (const chunk of stage.proofs) writeFileSync(fd, chunk);
      });
    }
    for (const [i, opening] of suffix.openings.entries()) {
      create(`guardian-${i}.factors`, (fd) => {
        for (const chunk of opening.chunks) writeFrame(fd, chunk);
      });
    }
    create("export.bin", (fd) => {
      for (const field of exchange) writeFrame(fd, field);
    });
    function writeRows(name: string, checkpoint: Uint8Array, rows: MixSuffix["sum"][]): void {
      create(name, (fd) => {
        writeFrame(fd, checkpoint);
        for (const row of rows) {
          writeFrame(fd, row.entry);
          writeFrame(fd, row.body);
        }
      });
    }
    const rows = countyRows(suffix);
    writeRows("rows.bin", note, rows);
    if (wrongSum) writeRows("wrong-sum.bin", wrongSum.note, rows.with(0, wrongSum.sum));
  } catch (error) {
    for (const name of created) unlinkSync(join(dir, name));
    throw error;
  }
  return created;
}
