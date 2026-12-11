// The journey owns verification and the signed retry. The view receives
// display fields, including the current mark, but no signed bytes or link.
import type { Session } from "../../ui/session.ts";
import type { Election, Evidence, Receipt } from "./journey.ts";

export type Progress = "election" | "cast" | "replace" | "retry" | "close";
export interface Failure {
  kind: "cancelled" | "check" | "silent" | "refused" | "crashed" | "bug";
  code: string | null;
  status: number | null;
}
type Place = "stage" | "failure" | "choice";
interface Common {
  linked: boolean;
  busy: boolean;
  underWay: boolean;
  progress: Progress | null;
  failure: Failure | null;
  attention: { place: Place; turn: number } | null;
  visit: number;
  unmarked: boolean;
  selection: number | null;
  pending: number | null;
  receipts: Receipt[];
}
export type State = Common &
  (
    | { step: 0; election: null; result: null }
    | { step: 1 | 2 | 3; election: Election; result: null }
    | { step: 4; election: Election; result: Pick<Evidence, "totals" | "rejection"> }
  );
export type Intent =
  | { type: "begin" | "cast" | "close" | "original" | "changed" }
  | { type: "select"; mark: number }
  | { type: "receipt"; index: number };
export interface Ports {
  linked: boolean;
  journey: {
    start(): Promise<Election>;
    cast(mark: number): Promise<Receipt>;
    pending(): number | undefined;
    finish(): Promise<Evidence>;
  };
  painted(): Promise<void>;
  download(name: string, data: string | Uint8Array<ArrayBuffer>): void;
  failure(error: unknown): Failure;
}

export function createSession(ports: Ports): Session<State, Intent> {
  let state: State = {
    step: 0,
    linked: ports.linked,
    underWay: false,
    busy: false,
    progress: null,
    failure: null,
    attention: null,
    visit: 0,
    unmarked: false,
    pending: null,
    selection: null,
    election: null,
    receipts: [],
    result: null,
  };
  let evidence: Evidence | undefined;
  const listeners = new Set<(next: State) => void>();
  function publish(next: State) {
    state = next;
    for (const notify of listeners) notify(next);
    return next;
  }
  function attention(place: Place) {
    return { place, turn: (state.attention?.turn ?? 0) + 1 };
  }
  function arrived(next: State) {
    return publish({
      ...next,
      visit: state.visit + 1,
      underWay: next.step > 0 && next.step < 4,
      busy: false,
      progress: null,
      failure: null,
      unmarked: false,
      pending: null,
      selection: null,
      attention: attention("stage"),
    });
  }
  async function work(progress: Progress) {
    publish({ ...state, busy: true, progress, failure: null, unmarked: false });
    // Give the host a chance to paint progress before starting a worker.
    await ports.painted();
  }
  async function send(intent: Intent): Promise<State> {
    const before = state;
    if (!before.linked || before.busy) return before;
    try {
      switch (intent.type) {
        case "begin": {
          if (before.step !== 0 && before.step !== 4 && !before.failure) return before;
          await work("election");
          const election = await ports.journey.start();
          evidence = undefined;
          return arrived({ ...before, step: 1, election, receipts: [], result: null });
        }
        case "select": {
          if (
            (before.step !== 1 && before.step !== 2) ||
            !before.election.rules.known ||
            before.pending !== null ||
            !Number.isInteger(intent.mark) ||
            intent.mark < 0 ||
            intent.mark > before.election.contests[0][1].length
          )
            return before;
          return publish({ ...before, selection: intent.mark, unmarked: false });
        }
        case "cast": {
          if ((before.step !== 1 && before.step !== 2) || !before.election.rules.known)
            return before;
          // Zero is the first displayed mark. A pending return freezes it too.
          const mark = before.pending ?? before.selection;
          if (mark === null)
            return publish({
              ...before,
              failure: null,
              unmarked: true,
              attention: attention("choice"),
            });
          await work(before.pending !== null ? "retry" : before.step === 1 ? "cast" : "replace");
          const receipt = await ports.journey.cast(mark);
          return arrived({
            ...before,
            step: receipt.revision === 1 ? 2 : 3,
            receipts: [...before.receipts, receipt],
          });
        }
        case "close": {
          if (before.step !== 3) return before;
          await work("close");
          evidence = await ports.journey.finish();
          const { totals, rejection } = evidence;
          return arrived({ ...before, step: 4, result: { totals, rejection } });
        }
        case "receipt": {
          const receipt = before.receipts[intent.index];
          if (receipt && before.election) {
            const { pin, code } = before.election;
            const { tracker, revision } = receipt;
            ports.download(
              "receipt-" + revision + ".json",
              JSON.stringify({ pin, code, tracker, revision }),
            );
          }
          return before;
        }
        case "original":
        case "changed":
          if (before.step === 4 && evidence)
            ports.download(
              intent.type + ".svt",
              intent.type === "original" ? evidence.record : evidence.changed,
            );
          return before;
      }
      return before;
    } catch (error) {
      return publish({
        ...before,
        busy: false,
        progress: null,
        unmarked: false,
        pending: intent.type === "cast" ? (ports.journey.pending() ?? null) : before.pending,
        failure: ports.failure(error),
        attention: attention("failure"),
      });
    }
  }
  return {
    state: () => state,
    send,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}
