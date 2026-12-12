// Research session for reviewing synthetic P-384 selections on one verifier.
export interface CurveContest {
  readonly id: string;
  readonly width: number;
  readonly limit: number;
}

export interface CurveRequest extends CurveContest {
  readonly index: number;
  readonly revision: number;
  readonly marks: readonly number[];
}

export interface CurveReviewPort {
  /** Use fresh randomness and verify the requested marks in Lean. Transfer the verified SHA-256 digest. */
  sealAndVerify(request: CurveRequest, signal: AbortSignal): Promise<Uint8Array>;
}

export type CurveReviewMode = "on-leave" | "on-review";
type Status = "idle" | "queued" | "working" | "verified" | "failed";

export interface CurveContestState extends CurveRequest {
  readonly status: Status;
}
export interface CurveReviewState {
  readonly reviewing: boolean;
  readonly disposed: boolean;
  readonly verified: number;
  readonly total: number;
  readonly contests: readonly CurveContestState[];
}
export interface CurveSelection extends CurveRequest {
  readonly digest: Uint8Array;
}
export type CurveReviewResult =
  | { readonly status: "verified"; readonly selections: readonly CurveSelection[] }
  | { readonly status: "cancelled" | "failed" | "disposed" };

export interface CurveReviewSession {
  edit(index: number, marks: readonly number[]): void;
  leave(index: number): void;
  review(): Promise<CurveReviewResult>;
  cancelReview(): void;
  dispose(): void;
  state(): CurveReviewState;
  subscribe(listener: (state: CurveReviewState) => void): () => void;
}

interface Entry {
  contest: CurveContest;
  index: number;
  revision: number;
  marks: number[];
  status: Status;
  digest?: Uint8Array;
}

export function createCurveReviewSession(
  contests: readonly CurveContest[],
  mode: CurveReviewMode,
  port: CurveReviewPort,
): CurveReviewSession {
  const entries: Entry[] = contests.map(({ id, width, limit }, index) => ({
    contest: { id, width, limit },
    index,
    revision: 0,
    marks: Array<number>(width).fill(0),
    status: "idle",
  }));
  const listeners = new Set<(state: CurveReviewState) => void>();
  const queue: { entry: Entry; revision: number }[] = [];
  let active: { entry: Entry; abort: AbortController } | undefined;
  let pending: PromiseWithResolvers<CurveReviewResult> | undefined;
  let disposed = false;
  let draining = false;

  function request(e: Entry): CurveRequest {
    return { ...e.contest, index: e.index, revision: e.revision, marks: [...e.marks] };
  }
  function state(): CurveReviewState {
    return {
      reviewing: pending !== undefined,
      disposed,
      total: entries.length,
      verified: entries.filter((e) => e.status === "verified").length,
      contests: entries.map((e) => ({ ...request(e), status: e.status })),
    };
  }
  function emit() {
    for (const listener of listeners) listener(state());
  }
  function finish(result: CurveReviewResult) {
    const done = pending;
    pending = undefined;
    done?.resolve(result);
  }
  function invalidate(e: Entry) {
    e.revision++;
    e.status = "idle";
    e.digest?.fill(0);
    delete e.digest;
    if (active?.entry === e) active.abort.abort();
  }
  function enqueue(e: Entry) {
    if (e.status !== "idle" && e.status !== "failed") return;
    if (e.status === "failed") e.revision++;
    e.status = "queued";
    queue.push({ entry: e, revision: e.revision });
  }
  function cancelOutstanding() {
    queue.length = 0;
    for (const e of entries) if (e.status === "queued" || e.status === "working") invalidate(e);
  }
  async function drain() {
    if (draining || disposed) return;
    draining = true;
    try {
      let job;
      while ((job = queue.shift()) !== undefined) {
        const { entry, revision } = job;
        if (entry.revision !== revision || entry.status !== "queued") continue;
        const abort = new AbortController();
        active = { entry, abort };
        entry.status = "working";
        emit();
        if (!abort.signal.aborted) {
          try {
            const digest = await port.sealAndVerify(request(entry), abort.signal);
            if (disposed || revision !== entry.revision || abort.signal.aborted) digest.fill(0);
            else if (digest.byteLength !== 32) {
              digest.fill(0);
              throw Error("curve.digest");
            } else {
              entry.digest = digest;
              entry.status = "verified";
            }
          } catch {
            if (!disposed && revision === entry.revision && !abort.signal.aborted) {
              entry.status = "failed";
              if (pending) {
                finish({ status: "failed" });
                cancelOutstanding();
              }
            }
          }
        }
        active = undefined;
        emit();
      }
      // An edit or cancel in the same turn as a cached review wins.
      if (pending) await Promise.resolve();
      if (pending && entries.every((e) => e.digest !== undefined)) {
        const selections = entries.map((e) => {
          if (!e.digest) throw Error("curve.digest");
          return { ...request(e), digest: Uint8Array.from(e.digest) };
        });
        finish({ status: "verified", selections });
        emit();
      }
    } finally {
      draining = false;
      // A subscriber may edit or leave another contest during the final notification.
      if (queue.length || pending) void drain();
    }
  }
  function at(index: number): Entry {
    const entry = entries[index];
    if (!entry) throw Error("curve.index");
    return entry;
  }
  return {
    state,
    subscribe(listener) {
      if (!disposed) listeners.add(listener);
      listener(state());
      return () => {
        listeners.delete(listener);
      };
    },
    edit(index, marks) {
      if (disposed) return;
      const e = at(index);
      if (marks.length !== e.contest.width) throw Error("curve.width");
      if (marks.every((m, i) => m === e.marks[i])) return;
      // In on-review mode, work on other unfinished contests belongs to the
      // cancelled review. On-leave mode can keep preparing unchanged contests.
      const stopBatch = pending !== undefined && mode === "on-review";
      finish({ status: "cancelled" });
      invalidate(e);
      if (stopBatch) cancelOutstanding();
      e.marks.fill(0);
      e.marks = [...marks];
      emit();
    },
    leave(index) {
      if (disposed || mode === "on-review") return;
      enqueue(at(index));
      if (draining) emit();
      void drain();
    },
    review() {
      if (disposed) return Promise.resolve({ status: "disposed" });
      if (pending) return pending.promise;
      const result = Promise.withResolvers<CurveReviewResult>();
      pending = result;
      for (const e of entries) enqueue(e);
      emit();
      void drain();
      return result.promise;
    },
    cancelReview() {
      if (!pending) return;
      finish({ status: "cancelled" });
      cancelOutstanding();
      emit();
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      finish({ status: "disposed" });
      queue.length = 0;
      for (const e of entries) {
        invalidate(e);
        e.marks.fill(0);
      }
      emit();
      listeners.clear();
    },
  };
}
