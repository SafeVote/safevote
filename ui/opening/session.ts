// Independently supplied pins and mode identify the election. The selected
// file and verifier reply stay local. Only a checked report reaches the view.
import { digest } from "../../clients/typescript/admission-response.ts";
import {
  openingShape,
  parseOpening,
  type OpeningReport,
} from "../../clients/typescript/opening-response.ts";
import type { Picked, Session } from "../session.ts";

export type { OpeningReport };
export type Mode = "test" | "live";
export type Status =
  | "editing"
  | "checking"
  | "cancelled"
  | "invalidMode"
  | "invalid"
  | "invalidRecord"
  | "verified"
  | "refused"
  | "unavailable";
export interface State {
  readonly mode: Mode | null;
  readonly pin: string;
  readonly code: string;
  readonly record: Picked | null;
  readonly status: Status;
  readonly reason: string;
  readonly report: OpeningReport | null;
}
export type Intent =
  | { type: "mode"; value: Mode | null }
  | { type: "pin" | "code"; value: string }
  | { type: "record"; file: Picked | null }
  | { type: "check" | "cancel" | "reset" };
export interface Ports {
  read(file: Picked, signal: AbortSignal): Promise<Uint8Array>;
  verify(
    mode: Mode,
    pin: Uint8Array,
    code: Uint8Array,
    record: Uint8Array,
    signal: AbortSignal,
  ): Promise<Uint8Array>;
}

const blank: State = Object.freeze({
  mode: null,
  pin: "",
  code: "",
  record: null,
  status: "editing",
  reason: "",
  report: null,
});
const hex = (s: string) =>
  Uint8Array.from({ length: 32 }, (_, i) => Number.parseInt(s.slice(i * 2, i * 2 + 2), 16));

export function createSession(ports: Ports): Session<State, Intent> {
  let state = blank;
  let active: AbortController | null = null;
  const listeners = new Set<(state: State) => void>();
  function update(next: State) {
    state = Object.freeze(next);
    for (const listener of listeners) listener(state);
    return state;
  }

  async function check(mode: Mode, pin: string, code: string, record: Picked, signal: AbortSignal) {
    try {
      signal.throwIfAborted();
      const bytes = await ports.read(record, signal);
      signal.throwIfAborted();
      if (bytes.byteLength !== record.size) return { status: "invalidRecord" } as const;
      // Capture the response bounds before transferring the input to a worker.
      const shape = openingShape(bytes);
      const reply = await ports.verify(mode, hex(pin), hex(code), bytes, signal);
      signal.throwIfAborted();
      const result = parseOpening(reply, shape);
      if (typeof result === "string") return { status: "refused", reason: result } as const;
      return { status: "verified", report: result } as const;
    } catch {
      return { status: "unavailable" } as const;
    }
  }

  async function send(intent: Intent): Promise<State> {
    if (intent.type === "check" && active) return state;
    if (intent.type === "cancel" && !active) return state;
    const { mode, pin, code, record } = state;
    const inputs = { ...blank, mode, pin, code, record };
    const previous = active;
    active = null;
    previous?.abort();
    switch (intent.type) {
      case "reset":
        return update(blank);
      case "cancel":
        return update({ ...inputs, status: "cancelled" });
      case "mode":
        return update({ ...inputs, mode: intent.value });
      case "pin":
      case "code":
        return update({ ...inputs, [intent.type]: intent.value.trim() });
      case "record":
        // localFiles looks up this exact reference in the host's WeakMap.
        return update({ ...inputs, record: intent.file && Object.freeze(intent.file) });
      case "check":
        break;
    }
    if (mode !== "test" && mode !== "live") return update({ ...inputs, status: "invalidMode" });
    if (!digest(pin) || !digest(code)) return update({ ...inputs, status: "invalid" });
    if (
      !record ||
      !Number.isSafeInteger(record.size) ||
      record.size < 1 ||
      record.size > 16 * 1024 * 1024
    )
      return update({ ...inputs, status: "invalidRecord" });

    const task = new AbortController();
    active = task;
    // Cancellation must settle send even if a host read or worker never replies.
    const cancelled = new Promise<null>((resolve) =>
      task.signal.addEventListener("abort", () => resolve(null), { once: true }),
    );
    update({ ...inputs, status: "checking" });
    const result = await Promise.race([cancelled, check(mode, pin, code, record, task.signal)]);
    if (active !== task || !result) return state;
    active = null;
    return update({ ...inputs, ...result });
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
