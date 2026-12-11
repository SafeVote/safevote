// The supervisor owns the prefix independently of each primary connection.
// A write can commit before retention fails. A retry must check the durable
// winner against the latest history before acknowledging it.
import type { RecordingStore } from "./coordinator.ts";
import type { RetainClock } from "./persistence.ts";
import type { PrefixStore } from "./prefix.ts";
import {
  recordingRetainer,
  verifyAdmissionPrefix,
  type Head,
  type Pins,
  type Recording,
  type Reissued,
} from "./recording.ts";

// A retained clock callback alone cannot authorize a guarded freeze.
const attachCustodyRetention: unique symbol = Symbol("attachCustodyRetention");
type Attach = (
  prefix: PrefixStore,
  retain: RetainClock,
  check: (expected: Head) => Promise<Snapshot>,
) => RecordingStore;
export interface CustodyRetention {
  [attachCustodyRetention]?: Attach;
}
export function custodyRetention(attach: Attach): CustodyRetention {
  return { [attachCustodyRetention]: attach };
}

type Snapshot = Head & { history: Buffer };
const same = (a: Head, b: Head) => a.size === b.size && a.root === b.root;
const exact = (a: Snapshot, b: Snapshot) => same(a, b) && a.history.equals(b.history);
const headOnly = ({ size, root }: Head): Head => ({ size, root });

function copy(input: Uint8Array, max: number): Buffer {
  if (!(input instanceof Uint8Array) || input.length > max) throw Error("limits.exceeded");
  return Buffer.from(input);
}

export function withRetention(
  primary: RecordingStore,
  pins: Pins,
  prefix: PrefixStore,
): RecordingStore {
  const trusted = { ...pins };
  // Keep the prefix transaction short and always acquire it second. A
  // scheduled store must refuse before signing if its clock copy is missing.
  const retainClock = prefix.retainClock?.bind(prefix);
  const clock: RetainClock = async (prior, next) => {
    if (!retainClock) throw Error("stale-prefix");
    await retainClock(prior, next);
  };
  const attach = primary[attachCustodyRetention];
  const store = attach ? attach(prefix, clock, requireHead) : primary.withClock(clock);

  // Both stores authenticate their reads. Only the prefix store may advance
  // the retained tip, after checking the complete extension against its predecessor.
  const write = (bytes: Buffer) => prefix.retain(bytes);
  async function checkedState(mode: "inspect" | "retain", retain = write) {
    let latest = await store.state();
    for (;;) {
      const saved = await prefix.state();
      if (saved.frozen) {
        // A concurrent freeze may have committed between the two reads.
        // Never repair the primary from the retained flag or sign on rollback.
        if (!latest.frozen || !exact(saved, latest)) latest = await store.state();
        if (!latest.frozen || !exact(saved, latest)) throw Error("stale-prefix");
        return latest;
      }
      if (exact(saved, latest)) {
        // A crash after the primary commit can leave only this write missing.
        if (!attach && mode === "retain" && latest.frozen) await prefix.freeze(latest);
        return latest;
      }
      if (attach && latest.frozen) throw Error("stale-prefix");
      if (saved.size <= latest.size) {
        try {
          // During restart the supervisor must validate the opening, approved
          // replacement and drained boundary before we persist this extension.
          if (mode === "inspect") {
            if (saved.size === latest.size) throw Error("stale-prefix");
            const link = await verifyAdmissionPrefix(trusted, saved.history, latest.history);
            if (!same(link.prior, saved) || !same(link, latest)) throw Error("damaged-history");
            return latest;
          }
          const retained = await retain(latest.history);
          if (!same(retained, latest)) throw Error("damaged-history");
          if (latest.frozen) await prefix.freeze(latest);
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
      const fresh = await store.state();
      if (fresh.size <= latest.size) throw Error("stale-prefix");
      latest = fresh;
    }
  }

  function state() {
    return checkedState("retain");
  }

  async function head(): Promise<Snapshot> {
    const { size, root, history } = await state();
    return { size, root, history };
  }

  async function requireHead(expected: Head) {
    const latest = await head();
    if (!same(latest, expected)) throw Error("stale-head");
    return latest;
  }

  // Recheck immediately before each external signer, including on a
  // partially completed journal where the first stages are skipped.
  function guard<A, B>(expected: Head, sign: (value: A) => B | Promise<B>) {
    // Guarded intake performs this await before its final synchronous
    // authority check, which may now find a retained witness response.
    return async (value: A): Promise<B> => {
      if (!attach) await requireHead(expected);
      return sign(value);
    };
  }

  async function acknowledge<T extends Recording | Reissued>(result: T): Promise<T> {
    const retain = "tracker" in result ? recordingRetainer(result, write) : write;
    const latest = await checkedState("retain", retain);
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

  async function freeze(expected: Head) {
    const target = headOnly(expected);
    if (attach) return store.freeze(target);
    const before = await requireHead(target);
    const frozen = await store.freeze(target);
    if (!exact(before, frozen)) throw Error("damaged-history");
    await prefix.freeze(frozen);
    return frozen;
  }

  return {
    withClock() {
      throw Error("already-retained");
    },
    head,
    state,
    ...(attach && store.installSchedule && { installSchedule: store.installSchedule }),
    freeze,
    ...(attach &&
      store.bindClose &&
      store.prepareCanvass &&
      store.prepareClosed &&
      store.prepareTally && {
        bindClose: store.bindClose,
        prepareCanvass: store.prepareCanvass,
        prepareClosed: store.prepareClosed,
        prepareTally: store.prepareTally,
      }),
    async finalize(expected, ops, guardians) {
      if (attach) throw Error("custody-unsupported");
      const target = headOnly(expected);
      const { voting, canvass, count, witness } = ops;
      if (![voting, canvass, count, witness].every((f) => typeof f === "function"))
        throw Error("invalid-operators");
      if (guardians !== "rehearsal" && typeof guardians !== "function")
        throw Error("invalid-guardians");
      const frozen = await freeze(target);
      const outcome = await store.finalize(
        target,
        {
          voting: guard(target, voting),
          canvass: guard(target, canvass),
          count: guard(target, count),
          witness: guard(target, witness),
        },
        guardians === "rehearsal" ? guardians : guard(target, guardians),
      );
      const current = await state();
      if (!current.frozen || !exact(current, frozen)) throw Error("stale-prefix");
      return outcome;
    },
    async recoverPoll(initial, body, credential, witness, retained) {
      const opening = copy(initial, 16 * 1024 * 1024);
      const change = copy(body, 1048576);
      const key = copy(credential, 1048576);
      const boundary = retained && { ...retained };
      const before = await checkedState("inspect");
      // The supervisor's exact drained head and freeze are stricter than a
      // retained prefix. Let the coordinator check both before resuming.
      const recovered = await store.recoverPoll(
        opening,
        change,
        key,
        guard(before, witness),
        boundary ? { ...boundary, frozen: boundary.frozen || before.frozen } : before,
      );
      const current = await state();
      if (!exact(recovered.head, current) || recovered.frozen !== current.frozen)
        throw Error("stale-head");
      return recovered;
    },
    async record(expected, submission, witness) {
      const target = headOnly(expected);
      const bytes = copy(submission, 16 * 1024 * 1024);
      await head();
      // Guarded intake already checks retention before dispatch. Preserve
      // the original signer's per-attempt prefix preparation capability.
      return acknowledge(
        await store.record(target, bytes, attach ? witness : guard(target, witness)),
      );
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
