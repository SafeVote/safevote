// Keep one set of approved election pins from the organizer’s browser
// through guarded intake, an amended close and the two offline receipts.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createTestAuthorities } from "../remote/format2/authorities.ts";
import { verifiedWindowHead } from "../remote/format2/recording.ts";
import { provisionTestElection } from "../remote/format2/setup.ts";
import { approveScheduledRoll } from "./schedule-setup-page.ts";
import { closeScheduledPoll } from "./schedule-setup-close.ts";

const folder = mkdtempSync(join(tmpdir(), "safevote-schedule-setup-"));
try {
  const authorities = createTestAuthorities({ allowScheduleExtension: true });
  const { proposal, roll } = await approveScheduledRoll(folder, authorities);
  try {
    const { schedule } = proposal;
    assert(schedule);
    const election = await provisionTestElection(roll.keys, authorities, proposal);
    const { pins, history } = election;
    assert.deepEqual(pins, {
      definition: roll.keys.scope.definition,
      election: roll.keys.scope.code,
    });
    const initial = await verifiedWindowHead(pins, history);
    assert.equal(initial.size, 7);
    assert.deepEqual(initial.window, { opens: schedule.opens, closes: schedule.closes });
    await roll.bind(pins.election);
    await closeScheduledPoll(folder, election, roll, authorities, schedule);
  } finally {
    await roll.close();
  }
} finally {
  rmSync(folder, { recursive: true, force: true });
}
