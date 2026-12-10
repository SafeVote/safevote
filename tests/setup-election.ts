// Tests that never cast need only the public enrollment and operator ports.
// Retire all ephemeral voter devices before returning to those tests.
import { createTestAuthorities } from "../remote/format2/authorities.ts";
import { freshTestProposal, openTestRoll } from "../remote/format2/enrollment.ts";
import { provisionTestElection, type PublicElection } from "../remote/format2/setup.ts";

export async function setupTestElection(): Promise<PublicElection> {
  const proposal = freshTestProposal();
  const authorities = createTestAuthorities();
  const roll = await openTestRoll(proposal, authorities);
  try {
    return await provisionTestElection(roll.keys, authorities, proposal);
  } finally {
    await roll.close();
  }
}
