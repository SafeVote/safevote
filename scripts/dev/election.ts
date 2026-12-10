// Local synthetic rehearsal only. A single process models independent
// actors. The public ceremony coefficients give this demo no secrecy.
import { setupTestElection, type TestAccount } from "../../remote/format2/setup.ts";
import { openRecordingStore } from "../../remote/format2/store.ts";
import type { Head, Pins, Recording } from "../../remote/format2/recording.ts";
import { rehearse, type Outcome } from "../../remote/format2/operator.ts";

export interface PublicAccount {
  readonly handle: Buffer;
  readonly credential: Buffer;
}
export interface View extends Head {
  readonly history: Buffer;
}
export interface Rehearsal {
  readonly pins: Pins;
  readonly initial: View;
  readonly voter: PublicAccount;
  /** This port is the synthetic device signer, separate from intake. */
  sign(revision: 1 | 2, message: Uint8Array): Buffer;
  cast(expected: Head, submission: Uint8Array): Promise<Recording>;
  replace(expected: Head): Promise<{ view: View; voter: PublicAccount }>;
  finish(expected: Head): Promise<Outcome>;
  close(): void;
}
function account(v: TestAccount): PublicAccount {
  return { handle: Buffer.from(v.handle), credential: Buffer.from(v.credential) };
}
function same(a: Head, b: Head) {
  return a.root === b.root && a.size === b.size;
}

/** Start a fresh election. The path must be new. All operations use the
 * original independently retained pins, including exact retries. */
export async function openRehearsal(path: string): Promise<Rehearsal> {
  const election = await setupTestElection();
  const { pins, operators } = election;
  const store = await openRecordingStore(path, pins, election.history);
  const witness = async (text: Buffer) => operators.witness(text);
  let first: Head | undefined;
  let replacement: Head | undefined;
  let closing: { head: Head; result: Promise<Outcome> } | undefined;
  let initial: View;
  try {
    initial = await store.head();
  } catch (error) {
    store.close();
    throw error;
  }
  return {
    pins,
    initial,
    voter: account(election.primary),
    sign(revision, message) {
      if (closing) throw Error("recording-frozen");
      if (revision === 1 && !first) return election.primary.sign(message);
      if (revision === 2 && replacement) return election.replacement.sign(message);
      throw Error("unexpected-revision");
    },
    async cast(expected, submission) {
      const receipt = await store.record(expected, submission, witness);
      if (receipt.revision === 1) first = { size: receipt.position + 1, root: receipt.root };
      return receipt;
    },
    async replace(expected) {
      if (!first || !same(first, expected)) throw Error("unexpected-revision");
      const change = await store.reissue(
        first,
        election.reissue,
        election.replacement.credential,
        witness,
      );
      replacement = { size: change.position + 1, root: change.root };
      return {
        view: { ...replacement, history: change.history },
        voter: account(election.replacement),
      };
    },
    async finish(expected) {
      const target = { size: expected.size, root: expected.root };
      const frozen = await store.freeze(target);
      // Repeated requests must not sign a different randomized suffix.
      // Retain failures too. Restarting this demo creates a new election.
      if (!closing) closing = { head: target, result: rehearse(pins, frozen.history, operators) };
      if (!same(closing.head, target)) throw Error("stale-head");
      const result = await closing.result;
      return { closed: Buffer.from(result.closed), tally: Buffer.from(result.tally) };
    },
    close() {
      store.close();
    },
  };
}
