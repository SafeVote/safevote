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
import {
  parseReview,
  reviewShape,
  sourceOverhead,
  type Review,
} from "../../clients/typescript/review-response.ts";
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

interface WindowFields {
  readonly window: boolean;
  readonly now: string;
  readonly maxAge: string;
  readonly futureSkew: string;
}

interface Inputs extends WindowFields {
  readonly signed: boolean;
  readonly requestFile: Picked | null;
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
  readonly review: Review | null;
}

export interface State extends Inputs, Outcome {
  readonly ready: boolean;
  readonly requestFileInvalid: boolean;
  readonly pinInvalid: boolean;
  readonly codeInvalid: boolean;
  readonly nowInvalid: boolean;
  readonly maxAgeInvalid: boolean;
  readonly futureSkewInvalid: boolean;
}

export type Intent =
  | { type: "window" | "signed"; value: boolean }
  | { type: "requestFile"; file: Picked | null }
  | { type: "now" | "maxAge" | "futureSkew"; value: string }
  | { type: "mode"; value: Mode }
  | { type: "format"; value: Format }
  | { type: "pin" | "code"; value: string }
  | { type: "label"; side: Side; value: string }
  | { type: "file"; side: Side; file: Picked | null }
  | { type: "compare" | "cancel" | "reset" };

export interface Request {
  readonly policy: Uint8Array | null;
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

const editing: Outcome = {
  status: "editing",
  reason: null,
  conflict: null,
  report: null,
  review: null,
};
const blank: Source = { file: null, label: "", selectedAt: null, problem: null };
const noWindow: WindowFields = { window: false, now: "", maxAge: "", futureSkew: "" };
const initial: Inputs = {
  signed: false,
  requestFile: null,
  ...noWindow,
  mode: null,
  format: null,
  pin: "",
  code: "",
  left: blank,
  right: blank,
};
const hex = /^[0-9a-fA-F]{64}$/;

function seconds(input: string): boolean {
  return /^(0|[1-9][0-9]{0,15})$/.test(input) && Number.isSafeInteger(Number(input));
}

// The reviewer explicitly supplies all three limits. Never read the device
// clock here. Only Lean applies the window to final witness signatures.
function clockPolicy(inputs: WindowFields, format: Format): Uint8Array | null {
  if (!inputs.window) return null;
  const bytes = new Uint8Array(29);
  bytes.set(new TextEncoder().encode("SVR1"));
  bytes[4] = format === "SVX1" ? 1 : 0;
  const view = new DataView(bytes.buffer);
  view.setBigUint64(5, BigInt(inputs.now));
  view.setBigUint64(13, BigInt(inputs.maxAge));
  view.setBigUint64(21, BigInt(inputs.futureSkew));
  return bytes;
}

const signedPolicyBytes = 4191;
function fileProblem(file: Picked | null, signed: boolean): Source["problem"] {
  if (!file) return null;
  if (file.size === 0) return "empty";
  return !Number.isSafeInteger(file.size) ||
    file.size < 0 ||
    file.size > tallyLimit + (signed ? sourceOverhead : 0)
    ? "oversize"
    : null;
}

function state(inputs: Inputs, outcome: Outcome): State {
  const { mode, format, pin, code, left, right } = inputs;
  return {
    ...inputs,
    ...outcome,
    requestFileInvalid:
      inputs.requestFile !== null && inputs.requestFile.size !== signedPolicyBytes,
    pinInvalid: pin !== "" && !hex.test(pin),
    codeInvalid: code !== "" && !hex.test(code),
    nowInvalid: inputs.now !== "" && !seconds(inputs.now),
    maxAgeInvalid: inputs.maxAge !== "" && !seconds(inputs.maxAge),
    futureSkewInvalid: inputs.futureSkew !== "" && !seconds(inputs.futureSkew),
    ready:
      (!inputs.signed || inputs.requestFile?.size === signedPolicyBytes) &&
      (!inputs.window ||
        (seconds(inputs.now) && seconds(inputs.maxAge) && seconds(inputs.futureSkew))) &&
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

function refused(reason: string): Outcome {
  const conflicts = new Map<string, Conflict>([
    ["log.definition-conflict", "definition"],
    ["log.voting-conflict", "voting"],
    ["log.canvass-conflict", "canvass"],
    ["log.tally-conflict", "tally"],
  ]);
  const conflict = conflicts.get(reason);
  return conflict ? { ...editing, status: "conflict", conflict, reason } : incomplete(reason);
}

// Bind the reply to the requested shape before handing any buffers to the
// host. The two APIs cannot fall back to each other on a failed review.
function decoder(request: Request): (bytes: Uint8Array) => Outcome {
  const { policy, format, left, right } = request;
  if (policy) {
    const expected = reviewShape(policy, left, right);
    return (bytes) => {
      const review = parseReview(bytes, expected);
      if ("refusal" in review) return refused(review.refusal);
      const report = { left: review.left, right: review.right };
      return { ...editing, status: "agreed", report, review };
    };
  }
  const shape = format === "SVT1" ? tallyShape : amendedTallyShape;
  const leftSize = shape(left).size,
    rightSize = shape(right).size;
  return (bytes) => {
    const report = parseAgreementReport(bytes, leftSize, rightSize);
    return "refusal" in report ? refused(report.refusal) : { ...editing, status: "agreed", report };
  };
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
    policyFile: Picked | null,
    a: Picked,
    b: Picked,
    signal: AbortSignal,
  ): Promise<Outcome> {
    let stage = "read";
    try {
      signal.throwIfAborted();
      let policy = request.policy;
      if (policyFile) {
        policy = await ports.read(policyFile, signal);
        signal.throwIfAborted();
        // Only the full two-source policy may enter this mode. A clock-only
        // policy or a policy for the other family must never change the request.
        if (policy.length !== signedPolicyBytes || policy[4] !== Number(request.format === "SVX1"))
          return incomplete("source.policy");
      }
      const left = await ports.read(a, signal);
      signal.throwIfAborted();
      if (left.byteLength !== a.size) return incomplete(stage);
      const right = await ports.read(b, signal);
      signal.throwIfAborted();
      if (right.byteLength !== b.size) return incomplete(stage);
      const full = { ...request, policy, left, right };
      const decode = decoder(full);
      stage = "unavailable";
      const response = await ports.compare(full, signal);
      signal.throwIfAborted();
      stage = "invalid-response";
      return decode(response);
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
        const policy = clockPolicy(inputs, format);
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
            { policy, mode, format, pin: digest(pin), code: digest(code) },
            inputs.signed ? inputs.requestFile : null,
            left.file,
            right.file,
            operation.signal,
          ),
        ]);
        if (operation !== active || !result) return current;
        active = null;
        return publish(result);
      }
      case "signed":
        inputs = {
          ...inputs,
          ...noWindow,
          signed: intent.value,
          requestFile: null,
          left: { ...inputs.left, problem: fileProblem(inputs.left.file, intent.value) },
          right: { ...inputs.right, problem: fileProblem(inputs.right.file, intent.value) },
        };
        break;
      case "requestFile":
        if (!inputs.signed) return current;
        inputs = { ...inputs, requestFile: intent.file };
        break;
      case "window":
        if (inputs.signed) return current;
        inputs = intent.value ? { ...inputs, window: true } : { ...inputs, ...noWindow };
        break;
      case "now":
      case "maxAge":
      case "futureSkew":
        if (!inputs.window) return current;
        inputs = { ...inputs, [intent.type]: intent.value };
        break;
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
          problem: fileProblem(file, inputs.signed),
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
