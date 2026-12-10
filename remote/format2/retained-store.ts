// The supervisor owns the prefix independently of each primary connection.
// A write can commit before retention fails. A retry must check the durable
// winner against the latest history before acknowledging it.
import type { RecordingStore } from "./coordinator.ts";
import type { PrefixStore } from "./prefix.ts";
import {
  verifyAdmissionPrefix,
  type Head,
  type Pins,
  type Recording,
  type Reissued,
} from "./recording.ts";

type Snapshot = Head & { history: Buffer };
const same = (a: Head, b: Head) => a.size === b.size && a.root === b.root;
const exact = (a: Snapshot, b: Snapshot) => same(a, b) && a.history.equals(b.history);
const headOnly = ({ size, root }: Head): Head => ({ size, root });

function copy(input: Uint8Array, max: number): Buffer {
  if (!(input instanceof Uint8Array) || input.length > max) throw Error("limits.exceeded");
  return Buffer.from(input);
}

export function withRetention(
  store: RecordingStore,
  pins: Pins,
  prefix: PrefixStore,
): RecordingStore {
  const trusted = { ...pins };

  // Both stores authenticate their reads. Only the prefix store may advance
  // the retained tip, after checking the complete extension against its predecessor.
  async function head(): Promise<Snapshot> {
    let latest = await store.head();
    for (;;) {
      const saved = await prefix.read();
      if (exact(saved, latest)) return latest;
      if (saved.size <= latest.size) {
        try {
          const retained = await prefix.retain(latest.history);
          if (!same(retained, latest)) throw Error("damaged-history");
          return latest;
        } catch (error) {
          if (
            !(error instanceof Error) ||
            (error.message !== "stale-prefix" && error.message !== "log.consistency") ||
            (await prefix.read()).size <= latest.size
          )
            throw error;
        }
      }
      // A concurrent writer retained a later commit, or the primary lost
      // history. Retry only when the primary has verifiably advanced.
      const fresh = await store.head();
      if (fresh.size <= latest.size) throw Error("stale-prefix");
      latest = fresh;
    }
  }

  async function requireHead(expected: Head) {
    const latest = await head();
    if (!same(latest, expected)) throw Error("stale-head");
    return latest;
  }

  // Recheck immediately before each external signer, including on a
  // partially completed journal where the first stages are skipped.
  function guard<A, B>(expected: Head, sign: (value: A) => B | Promise<B>) {
    return async (value: A): Promise<B> => {
      await requireHead(expected);
      return sign(value);
    };
  }

  async function acknowledge<T extends Recording | Reissued>(result: T): Promise<T> {
    const latest = await head();
    const receipt = { size: result.position + 1, root: result.root, history: result.history };
    if (!exact(receipt, latest)) {
      // At the current position even the witnessed bytes must match.
      if (receipt.size >= latest.size) throw Error("damaged-history");
      // A historical receipt is never offered to retain(). Its checkpoint
      // authenticates an earlier position, even after a later freeze.
      const link = await verifyAdmissionPrefix(trusted, receipt.history, latest.history);
      if (!same(link.prior, receipt) || !same(link, latest)) throw Error("damaged-history");
    }
    return result;
  }

  return {
    head,
    async freeze(expected) {
      const target = headOnly(expected);
      const before = await requireHead(target);
      const frozen = await store.freeze(target);
      if (!exact(before, frozen)) throw Error("damaged-history");
      return frozen;
    },
    async finalize(expected, ops, guardians) {
      const target = headOnly(expected);
      const { voting, canvass, count, witness } = ops;
      if (![voting, canvass, count, witness].every((f) => typeof f === "function"))
        throw Error("invalid-operators");
      if (guardians !== "rehearsal" && typeof guardians !== "function")
        throw Error("invalid-guardians");
      await requireHead(target);
      return store.finalize(
        target,
        {
          voting: guard(target, voting),
          canvass: guard(target, canvass),
          count: guard(target, count),
          witness: guard(target, witness),
        },
        guardians === "rehearsal" ? guardians : guard(target, guardians),
      );
    },
    async recoverPoll(initial, body, credential, witness, retained) {
      const opening = copy(initial, 16 * 1024 * 1024);
      const change = copy(body, 1048576);
      const key = copy(credential, 1048576);
      const boundary = retained && { ...retained };
      const before = await head();
      // The supervisor's exact drained head and freeze are stricter than a
      // retained prefix. Let the coordinator check both before resuming.
      const state = await store.recoverPoll(opening, change, key, guard(before, witness), boundary);
      if (!exact(state.head, await head())) throw Error("stale-head");
      return state;
    },
    async record(expected, submission, witness) {
      const target = headOnly(expected);
      const bytes = copy(submission, 16 * 1024 * 1024);
      await head();
      return acknowledge(await store.record(target, bytes, guard(target, witness)));
    },
    async reissue(expected, body, credential, witness) {
      const target = headOnly(expected);
      const change = copy(body, 1048576);
      const key = copy(credential, 1048576);
      await head();
      return acknowledge(await store.reissue(target, change, key, guard(target, witness)));
    },
    async resume(witness) {
      const before = await head();
      const result = await store.resume(guard(before, witness));
      return result && acknowledge(result);
    },
    close: () => store.close(),
  };
}
