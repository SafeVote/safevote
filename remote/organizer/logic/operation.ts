// Only a mounted, foreground dashboard may act on a reviewed snapshot.
// Verification of the election and interpretation of totals stay in Lean.
import type { Operation, Result } from "../operation-port.ts";
import { proposalLabel } from "../review-port.ts";

export interface State {
  operation: Operation;
  phase:
    | "review"
    | "confirm"
    | "working"
    | "stale"
    | "still-open"
    | "outside-window"
    | "uncertain"
    | "done"
    | "forbidden";
  result: Result | null;
}
export interface Ports {
  reference(): Promise<string>;
  load(): Promise<Operation | null>;
  submit(operation: Operation): Promise<{ result: Result; file: Uint8Array }>;
  download(action: "finish" | "replace", bytes: Uint8Array): void;
}
export interface OperationSession {
  refresh(): Promise<void>;
  review(): void;
  cancel(): void;
  confirm(): Promise<void>;
  download(): Promise<void>;
  suspend(): void;
  dispose(): void;
}

function fields(value: unknown, ...keys: string[]): value is Record<string, unknown> {
  return (
    !!value &&
    typeof value === "object" &&
    !Array.isArray(value) &&
    Object.keys(value).length === keys.length &&
    keys.every((key) => Object.hasOwn(value, key))
  );
}
// A 409 alone cannot distinguish a changed record from a schedule refusal.
// Never turn an unknown or malformed reply into a definite rejection.
export function operationConflict(
  value: unknown,
): "still-open" | "outside-window" | "stale" | "uncertain" {
  if (!fields(value, "error")) return "uncertain";
  const code = value["error"];
  switch (code) {
    case "still-open":
    case "outside-window":
      return code;
    case "stale-review":
    case "stale-election":
    case "stale-head":
    case "recording-frozen":
    case "recording-pending":
    case "unexpected-revision":
    case "journal-conflict":
      return "stale";
    default:
      return "uncertain";
  }
}
function digest(value: unknown): value is string {
  return typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
}
function label(value: unknown): value is string {
  return typeof value === "string" && proposalLabel(value) === value;
}
function count(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= 256;
}
/** Choose the download suffix from the verified record returned by the service. */
export function operationFilename(
  action: Operation["action"],
  bytes: Uint8Array,
): string | undefined {
  const format = String.fromCharCode(...bytes.subarray(0, 4));
  if (action === "replace") return format === "SVA1" ? "admissions.sva" : undefined;
  if (format === "SVT1") return "record.svt";
  if (format === "SVX1") return "record.svx";
  return undefined;
}

export function isOperation(value: unknown): value is Operation {
  if (
    !fields(
      value,
      "action",
      "definition",
      "election",
      "head",
      "target",
      "replacement",
      "effect",
      "title",
      "question",
    )
  )
    return false;
  const { action, definition, election, head, target, replacement, effect, title, question } =
    value;
  return (
    digest(definition) &&
    digest(election) &&
    label(title) &&
    label(question) &&
    fields(head, "size", "root") &&
    count(head["size"]) &&
    head["size"] > 0 &&
    digest(head["root"]) &&
    ((action === "replace" &&
      digest(target) &&
      digest(replacement) &&
      (effect === "void-earlier" || effect === "keep-earlier")) ||
      (action === "finish" && target === null && replacement === null && effect === null))
  );
}
export function isResult(value: unknown): value is Result {
  if (fields(value, "action") && value["action"] === "replace") return true;
  if (
    !fields(value, "action", "counted", "totals") ||
    value["action"] !== "finish" ||
    !count(value["counted"])
  )
    return false;
  const totals = value["totals"];
  return Array.isArray(totals) && totals.length === 2 && count(totals[0]) && count(totals[1]);
}

export function createOperationSession(
  ports: Ports,
  show: (state: State | null) => void,
): OperationSession {
  let state: State | null = null;
  let account: string | undefined;
  let file: Uint8Array | undefined;
  let generation = 0;
  let disposed = false;
  let writing = false;

  function display(operation: Operation, phase: State["phase"], result: Result | null = null) {
    state = { operation, phase, result };
    show(structuredClone(state));
  }
  function suspend() {
    if (disposed) return;
    generation++;
    state = null;
    file = undefined;
    show(null);
  }
  async function reference() {
    const ref = await ports.reference();
    if (typeof ref !== "string" || !ref || (account !== undefined && account !== ref))
      throw Error("forbidden");
    return ref;
  }
  async function refresh() {
    if (disposed) return;
    suspend();
    const mine = generation;
    try {
      const before = await reference();
      if (mine !== generation) return;
      const operation = structuredClone(await ports.load());
      if (mine !== generation) return;
      if (before !== (await reference())) throw Error("forbidden");
      if (mine !== generation) return;
      account = before;
      if (operation === null) return;
      if (!isOperation(operation)) throw Error("invalid-response");
      display(operation, "review");
    } catch (error) {
      if (mine === generation) throw error;
    }
  }
  async function submit(operation: Operation) {
    writing = true;
    try {
      const { result, file: bytes } = await ports.submit(structuredClone(operation));
      if (
        !isResult(result) ||
        result.action !== operation.action ||
        !(bytes instanceof Uint8Array) ||
        !bytes.length ||
        bytes.length > 16 * 1024 * 1024
      )
        throw Error("invalid-response");
      return { result: structuredClone(result), file: new Uint8Array(bytes) };
    } finally {
      writing = false;
    }
  }
  async function confirm() {
    if (writing || (state?.phase !== "confirm" && state?.phase !== "uncertain")) return;
    const { operation } = state;
    const mine = ++generation;
    display(operation, "working");
    try {
      await reference();
      if (mine !== generation) return;
      // Even after a lost reply, check the account before offering a retry.
      const reply = await submit(operation).then(
        (value) => ({ value }),
        (error: unknown) => ({ error }),
      );
      if (mine !== generation) return;
      await reference();
      if (mine !== generation) return;
      if ("error" in reply) {
        const code = reply.error instanceof Error ? reply.error.message : "";
        if (
          (operation.action === "finish" && code === "still-open") ||
          (operation.action === "replace" && code === "outside-window")
        ) {
          display(operation, code);
          return;
        }
        throw reply.error;
      }
      file = reply.value.file;
      display(operation, "done", reply.value.result);
    } catch (error) {
      if (mine !== generation) return;
      const code = error instanceof Error ? error.message : "";
      display(operation, code === "stale" || code === "forbidden" ? code : "uncertain");
    }
  }
  async function download() {
    if (state?.phase !== "done" || !file) return;
    const { operation } = state;
    const mine = ++generation;
    try {
      await reference();
    } catch {
      if (mine === generation) {
        file = undefined;
        display(operation, "forbidden");
      }
      return;
    }
    if (mine === generation) ports.download(operation.action, file.slice());
  }
  return {
    refresh,
    confirm,
    download,
    suspend,
    review() {
      if (state?.phase === "review") display(state.operation, "confirm");
    },
    cancel() {
      if (state?.phase === "confirm") display(state.operation, "review");
    },
    dispose() {
      disposed = true;
      generation++;
      state = null;
      file = undefined;
      account = undefined;
    },
  };
}
