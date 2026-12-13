// Only the explicit confirmation can send the scope the organizer reviewed.
import { isFields } from "../../fields.ts";
import {
  isOpenCountReport,
  isOpenCountScope,
  type OpenCountReport,
  type OpenCountScope,
} from "../open-count-port.ts";

export type OpenCountState =
  | { phase: "done"; report: OpenCountReport }
  | { phase: "review" | "confirm" | "working" | "stale" | "uncertain"; scope: OpenCountScope };

export interface OpenCountPorts {
  reference(): Promise<string>;
  load(): Promise<unknown>;
  finish(scope: OpenCountScope): Promise<unknown>;
}
export interface OpenCountSession {
  refresh(): Promise<void>;
  review(): void;
  cancel(): void;
  confirm(): Promise<void>;
  suspend(): void;
  dispose(): void;
}

function field(value: unknown, key: string): unknown {
  return isFields(value) && Object.keys(value).length === 1 && Object.hasOwn(value, key)
    ? value[key]
    : undefined;
}

export function createOpenCountSession(
  ports: OpenCountPorts,
  show: (state: OpenCountState | null) => void,
): OpenCountSession {
  let state: OpenCountState | null = null;
  let owner: string | undefined;
  let generation = 0;
  let disposed = false;
  let writing = false;

  function display(next: OpenCountState | null) {
    state = next;
    show(structuredClone(next));
  }
  function suspend() {
    if (disposed) return;
    generation++;
    display(null);
  }
  async function reference() {
    const value = await ports.reference();
    if (typeof value !== "string" || !value || (owner !== undefined && value !== owner))
      throw Error("forbidden");
    return value;
  }
  async function refresh() {
    if (disposed) return;
    suspend();
    const mine = generation;
    try {
      const before = await reference();
      if (mine !== generation) return;
      const reply = structuredClone(await ports.load());
      if (mine !== generation) return;
      if (before !== (await reference())) throw Error("forbidden");
      if (mine !== generation) return;
      owner = before;
      const report = field(reply, "report");
      if (report === null) return;
      if (isOpenCountReport(report)) return display({ phase: "done", report });
      const scope = field(reply, "pending");
      if (!isOpenCountScope(scope)) throw Error("invalid-response");
      display({ phase: "review", scope });
    } catch (error) {
      if (mine === generation) throw error;
    }
  }

  async function confirm() {
    if (state?.phase !== "confirm" || writing || disposed) return;
    const scope = state.scope;
    const mine = ++generation;
    writing = true;
    display({ phase: "working", scope });
    try {
      await reference();
      if (mine !== generation) return;
      const outcome = await ports.finish(structuredClone(scope)).then(
        (reply) => ({ reply: structuredClone(reply) }),
        (error: unknown) => ({ error }),
      );
      if (mine !== generation) return;
      await reference();
      if (mine !== generation) return;
      if ("error" in outcome) {
        const code = outcome.error instanceof Error ? outcome.error.message : "";
        if (code === "forbidden") return display(null);
        return display({ phase: code === "stale" ? "stale" : "uncertain", scope });
      }
      const report = field(outcome.reply, "report");
      if (
        !isOpenCountReport(report) ||
        report.definition !== scope.definition ||
        report.election !== scope.election
      )
        return display({ phase: "uncertain", scope });
      display({ phase: "done", report });
    } catch {
      // Account ownership could not be confirmed. Discard the reviewed scope.
      if (mine === generation) display(null);
    } finally {
      writing = false;
    }
  }
  return {
    refresh,
    confirm,
    suspend,
    review() {
      if (state?.phase === "review") display({ phase: "confirm", scope: state.scope });
    },
    cancel() {
      if (state?.phase === "confirm") display({ phase: "review", scope: state.scope });
    },
    dispose() {
      if (disposed) return;
      suspend();
      disposed = true;
    },
  };
}
