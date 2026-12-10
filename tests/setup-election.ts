// Tests that never cast need only the public enrollment and operator ports.
// Retire all ephemeral voter devices before returning to those tests.
import { openTestRoll } from "../remote/format2/enrollment.ts";
import { provisionTestElection, type PublicElection } from "../remote/format2/setup.ts";

export async function setupTestElection(): Promise<PublicElection> {
  const roll = await openTestRoll();
  try {
    return await provisionTestElection(roll.keys);
  } finally {
    await roll.close();
  }
}
