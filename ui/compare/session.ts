// One offline screen for two complete public records. The host owns the files
// and verifier. Only Lean can establish agreement or a signed conflict.
import {
  parseAgreementReport,
  type Report,
} from "../../clients/typescript/agreement-report-response.ts";
import {
  amendedTallyShape,
  tallyLimit,
  tallyShape,
} from "../../clients/typescript/tally-response.ts";
import type { Picked, Session } from "../session.ts";

export type Side = "left" | "right";
export type Mode = "test" | "live";
export type Format = "SVT1" | "SVX1";
export type Conflict = "definition" | "voting" | "canvass" | "tally";
export type {
  Witness,
  Checkpoint,
  Report,
} from "../../clients/typescript/agreement-report-response.ts";

export interface Source {
  readonly file: Picked | null;
  readonly label: string;
  // Local selection time only. Neither a signed time nor evidence of freshness.
  readonly selectedAt: number | null;
  readonly problem: "empty" | "oversize" | null;
}

interface Inputs {
  readonly mode: Mode | null;
  readonly format: Format | null;
  readonly pin: string;
  readonly code: string;
  readonly left: Source;
  readonly right: Source;
}

interface Outcome {
  readonly status: "editing" | "checking" | "cancelled" | "agreed" | "conflict" | "incomplete";
  readonly conflict: Conflict | null;
  readonly reason: string | null;
  readonly report: Report | null;
}

export interface State extends Inputs, Outcome {
  readonly ready: boolean;
  readonly pinInvalid: boolean;
  readonly codeInvalid: boolean;
}

export type Intent =
  | { type: "mode"; value: Mode }
  | { type: "format"; value: Format }
  | { type: "pin" | "code"; value: string }
  | { type: "label"; side: Side; value: string }
  | { type: "file"; side: Side; file: Picked | null }
  | { type: "compare" | "cancel" | "reset" };

export interface Request {
  readonly format: Format;
  readonly mode: Mode;
  readonly pin: Uint8Array;
  readonly code: Uint8Array;
  readonly left: Uint8Array;
  readonly right: Uint8Array;
}
export interface Ports {
  now(): number;
  read(file: Picked, signal: AbortSignal): Promise<Uint8Array>;
  compare(request: Request, signal: AbortSignal): Promise<Uint8Array>;
}

const editing: Outcome = { status: "editing", reason: null, conflict: null, report: null };
const blank: Source = { file: null, label: "", selectedAt: null, problem: null };
const initial: Inputs = { mode: null, format: null, pin: "", code: "", left: blank, right: blank };
const hex = /^[0-9a-fA-F]{64}$/;

function state(inputs: Inputs, outcome: Outcome): State {
  const { mode, format, pin, code, left, right } = inputs;
  return {
    ...inputs,
    ...outcome,
    pinInvalid: pin !== "" && !hex.test(pin),
    codeInvalid: code !== "" && !hex.test(code),
    ready:
      outcome.status !== "checking" &&
      mode !== null &&
      format !== null &&
      hex.test(pin) &&
      hex.test(code) &&
      left.file !== null &&
      right.file !== null &&
      left.problem === null &&
      right.problem === null,
  };
}
function digest(value: string): Uint8Array {
  return Uint8Array.from({ length: 32 }, (_, i) =>
    Number.parseInt(value.slice(i * 2, i * 2 + 2), 16),
  );
}

function incomplete(reason: string): Outcome {
  return { ...editing, status: "incomplete", reason };
}

function decodeOutcome(bytes: Uint8Array, leftSize: number, rightSize: number): Outcome {
  // Use the same transport guard as the worker before trusting the parsed
  // JSON shape. Do not reinterpret an arbitrary refusal as a signed conflict.
  const result = parseAgreementReport(bytes, leftSize, rightSize);
  if (!("refusal" in result)) return { ...editing, status: "agreed", report: result };
  const reason = result.refusal;
  const conflicts = new Map<string, Conflict>([
    ["log.definition-conflict", "definition"],
    ["log.voting-conflict", "voting"],
    ["log.canvass-conflict", "canvass"],
    ["log.tally-conflict", "tally"],
  ]);
  const conflict = conflicts.get(reason);
  return conflict ? { ...editing, status: "conflict", conflict, reason } : incomplete(reason);
}

export function createSession(ports: Ports): Session<State, Intent> {
  let inputs = initial;
  let current = state(inputs, editing);
  let active: AbortController | null = null;
  const listeners = new Set<(state: State) => void>();
  function publish(result: Outcome): State {
    current = state(inputs, result);
    for (const listener of listeners) listener(current);
    return current;
  }

  async function check(
    request: Omit<Request, "left" | "right">,
    a: Picked,
    b: Picked,
    signal: AbortSignal,
  ): Promise<Outcome> {
    let stage = "read";
    try {
      signal.throwIfAborted();
      const left = await ports.read(a, signal);
      signal.throwIfAborted();
      if (left.byteLength !== a.size) return incomplete(stage);
      const right = await ports.read(b, signal);
      signal.throwIfAborted();
      if (right.byteLength !== b.size) return incomplete(stage);
      const shape = request.format === "SVT1" ? tallyShape : amendedTallyShape;
      const { size: leftSize } = shape(left),
        { size: rightSize } = shape(right);
      stage = "unavailable";
      const response = await ports.compare({ ...request, left, right }, signal);
      signal.throwIfAborted();
      stage = "invalid-response";
      return decodeOutcome(response, leftSize, rightSize);
    } catch (error) {
      return incomplete(
        stage === "unavailable" && error instanceof Error && error.message === "wasm-timeout"
          ? "timeout"
          : stage,
      );
    }
  }

  async function send(intent: Intent): Promise<State> {
    if (active && intent.type !== "cancel" && intent.type !== "reset") return current;
    switch (intent.type) {
      case "cancel":
      case "reset": {
        if (!active && intent.type === "cancel") return current;
        const old = active;
        active = null;
        old?.abort();
        if (intent.type === "cancel") return publish({ ...editing, status: "cancelled" });
        inputs = initial;
        return publish(editing);
      }
      case "compare": {
        const { mode, format, pin, code, left, right } = inputs;
        if (!current.ready || !mode || !format || !left.file || !right.file) return current;
        const operation = new AbortController();
        active = operation;
        // A blocked file read may outlive cancellation. Resolve send promptly
        // even when a port cannot interrupt it, and never publish its result.
        const cancelled = new Promise<null>((resolve) =>
          operation.signal.addEventListener("abort", () => resolve(null), { once: true }),
        );
        publish({ ...editing, status: "checking" });
        const result = await Promise.race([
          cancelled,
          check(
            { mode, format, pin: digest(pin), code: digest(code) },
            left.file,
            right.file,
            operation.signal,
          ),
        ]);
        if (operation !== active || !result) return current;
        active = null;
        return publish(result);
      }
      case "mode":
      case "format":
      case "pin":
      case "code":
        inputs = { ...inputs, [intent.type]: intent.value };
        break;
      case "label":
        inputs = { ...inputs, [intent.side]: { ...inputs[intent.side], label: intent.value } };
        break;
      case "file": {
        const { file, side } = intent;
        let selectedAt = null;
        if (file) {
          try {
            const now = ports.now();
            if (Number.isSafeInteger(now) && now >= 0) selectedAt = now;
          } catch {
            // A missing local time must never become a signed time.
          }
        }
        const source: Source = {
          label: inputs[side].file ? "" : inputs[side].label,
          file,
          selectedAt,
          problem: !file
            ? null
            : file.size === 0
              ? "empty"
              : !Number.isSafeInteger(file.size) || file.size < 0 || file.size > tallyLimit
                ? "oversize"
                : null,
        };
        inputs = { ...inputs, [side]: source };
        break;
      }
    }
    return publish(editing);
  }

  return {
    state: () => current,
    send,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}
