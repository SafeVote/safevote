// Local synthetic rehearsal. Each voter key lives in a separate child.
// The public ceremony coefficients still give this demo no secrecy.
import type { TestSchedule } from "../../remote/format2/schedule.ts";
import { createTestAuthorities } from "../../remote/format2/authorities.ts";
import {
  provisionTestElection,
  type PublicAccount,
  type PublicElection,
} from "../../remote/format2/setup.ts";
import { freshTestProposal, openTestRoll, type TestRoll } from "../../remote/format2/enrollment.ts";
export type { PublicAccount } from "../../remote/format2/setup.ts";
import { electionService } from "../../remote/format2/service.ts";
import type { RecordingStore } from "../../remote/format2/coordinator.ts";
import { openRecordingStore } from "../../remote/format2/store.ts";
import type { Head, Pins, Recording } from "../../remote/format2/recording.ts";
import type { Outcome } from "../../remote/format2/operator.ts";

export interface View extends Head {
  readonly history: Buffer;
}
export interface Rehearsal {
  readonly pins: Pins;
  readonly initial: View;
  readonly voter: PublicAccount;
  /** This port is the synthetic device signer, separate from intake. */
  sign(revision: 1 | 2, message: Uint8Array): Promise<Buffer>;
  cast(expected: Head, submission: Uint8Array): Promise<Recording>;
  replace(expected: Head): Promise<{ view: View; voter: PublicAccount }>;
  finish(expected: Head): Promise<Outcome>;
  close(): Promise<void>;
}
function account(v: PublicAccount): PublicAccount {
  return { handle: Buffer.from(v.handle), credential: Buffer.from(v.credential) };
}
function same(a: Head, b: Head) {
  return a.root === b.root && a.size === b.size;
}

export type CreateStore = (pins: Pins, initial: Buffer) => Promise<RecordingStore>;

/** Start a fresh election. The path or store must be new. All operations use the
 * original independently retained pins, including exact retries. */
export async function openRehearsal(
  storage: string | CreateStore,
  schedule?: TestSchedule,
): Promise<Rehearsal> {
  const proposal = { ...freshTestProposal(), ...(schedule !== undefined && { schedule }) };
  const authorities = createTestAuthorities();
  const roll = await openTestRoll(proposal, authorities);
  try {
    const election = await provisionTestElection(roll.keys, authorities, proposal);
    await roll.bind(election.pins.election);
    return await session(storage, roll, election);
  } catch (error) {
    await roll.close();
    throw error;
  }
}

async function session(
  storage: string | CreateStore,
  roll: TestRoll,
  election: PublicElection,
): Promise<Rehearsal> {
  const { pins, operators } = election;
  const store =
    typeof storage === "string"
      ? await openRecordingStore(storage, pins, election.history)
      : await storage(pins, election.history);
  const { voter, registrar, operator } = electionService(store, async (text) =>
    operators.witness(text),
  );
  let first: Head | undefined;
  let replacement: Head | undefined;
  let closing = false;
  let initial: View;
  try {
    initial = await voter.head();
  } catch (error) {
    store.close();
    throw error;
  }
  return {
    pins,
    initial,
    voter: account(election.primary),
    async sign(revision, message) {
      if (closing) throw Error("recording-frozen");
      if (revision === 1 && !first) return roll.primary.sign(message);
      if (revision === 2 && replacement) return roll.replacement.sign(message);
      throw Error("unexpected-revision");
    },
    async cast(expected, submission) {
      const receipt = await voter.cast(expected, submission);
      if (receipt.revision === 1) first = { size: receipt.position + 1, root: receipt.root };
      return receipt;
    },
    async replace(expected) {
      if (!first || !same(first, expected)) throw Error("unexpected-revision");
      const change = await registrar.replace(
        first,
        election.reissue,
        election.replacement.credential,
      );
      replacement = { size: change.position + 1, root: change.root };
      return {
        view: { ...replacement, history: change.history },
        voter: account(election.replacement),
      };
    },
    async finish(expected) {
      const target = { size: expected.size, root: expected.root };
      await store.freeze(target);
      closing = true;
      return operator.finish(target, operators, "rehearsal");
    },
    async close() {
      try {
        store.close();
      } finally {
        await roll.close();
      }
    },
  };
}
