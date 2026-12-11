// Compare two stopped copies. Keep raw histories, requests and replies out
// of the report. Even identical snapshots cannot authorize a successor.
import { primaryStages as order } from "./primary-snapshot.ts";
import { verifiedWindowHead, verifyAdmissionPrefix, type Head, type Pins } from "./recording.ts";

export interface RetainedSnapshot extends Head {
  history: Buffer;
  high: number | null;
  frozen: boolean;
}
export interface PrimarySnapshot extends RetainedSnapshot {
  pending: boolean;
  stages: string[];
}

type Ahead = "primary-ahead" | "retained-ahead";
export interface RecoveryComparison {
  history: "identical" | "different" | Ahead;
  clock: "manual" | "equal" | Ahead;
  freeze: "equal" | "primary-only" | "retained-only";
  pending: boolean;
  stages: string[];
  authority: "unknown";
}

function copy(value: RetainedSnapshot): RetainedSnapshot {
  const { history, high, size, root, frozen } = value;
  if (
    !Buffer.isBuffer(history) ||
    !history.length ||
    history.length > 16 * 1024 * 1024 ||
    typeof frozen !== "boolean" ||
    (high !== null && (!Number.isSafeInteger(high) || high < 0))
  )
    throw Error("damaged-history");
  return { history: Buffer.from(history), high, size, root, frozen };
}

async function authenticate(pins: Pins, snapshot: RetainedSnapshot) {
  const { size, root, window } = await verifiedWindowHead(pins, snapshot.history);
  if (
    snapshot.size !== size ||
    snapshot.root !== root ||
    (snapshot.high === null) !== (window === null) ||
    (window && snapshot.frozen && (snapshot.high ?? 0) < window.closes)
  )
    throw Error("damaged-history");
}

async function compareHistories(
  pins: Pins,
  a: RetainedSnapshot,
  b: RetainedSnapshot,
): Promise<RecoveryComparison["history"]> {
  if (a.history.equals(b.history)) return "identical";
  if (a.size === b.size) return "different";
  const [first, last] = a.size < b.size ? [a, b] : [b, a];
  try {
    const link = await verifyAdmissionPrefix(pins, first.history, last.history);
    if (
      link.prior.size !== first.size ||
      link.prior.root !== first.root ||
      link.size !== last.size ||
      link.root !== last.root
    )
      throw Error("damaged-history");
  } catch (error) {
    if (error instanceof Error && error.message === "log.consistency") return "different";
    throw error;
  }
  return first === a ? "retained-ahead" : "primary-ahead";
}

export async function compareRecovery(
  pins: Pins,
  primary: PrimarySnapshot,
  retained: RetainedSnapshot,
): Promise<RecoveryComparison> {
  const trusted = { ...pins };
  const a = copy(primary);
  const b = copy(retained);
  const { pending } = primary;
  if (!Array.isArray(primary.stages) || primary.stages.length > order.length)
    throw Error("damaged-history");
  const stages = [...primary.stages];
  if (
    typeof pending !== "boolean" ||
    (pending && a.frozen) ||
    (!a.frozen && stages.length) ||
    stages.length > order.length ||
    stages.some((stage, i) => stage !== order[i])
  )
    throw Error("damaged-history");
  await Promise.all([authenticate(trusted, a), authenticate(trusted, b)]);
  if ((a.high === null) !== (b.high === null)) throw Error("damaged-history");
  return {
    history: await compareHistories(trusted, a, b),
    clock:
      a.high === null || b.high === null
        ? "manual"
        : a.high === b.high
          ? "equal"
          : a.high > b.high
            ? "primary-ahead"
            : "retained-ahead",
    freeze: a.frozen === b.frozen ? "equal" : a.frozen ? "primary-only" : "retained-only",
    pending,
    stages,
    authority: "unknown",
  };
}
