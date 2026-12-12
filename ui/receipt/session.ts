// The receipt is a local reference, never an authority for either pin.
// Only a successful Lean replay may supply counting decisions.
import {
  isAmendedReceipt,
  selectorBytes,
} from "../../clients/typescript/amended-receipt-response.ts";
import { isReceiptLookup } from "../../clients/typescript/receipt-lookup-response.ts";
import { openTallyLimit } from "../../clients/typescript/open-tally-response.ts";
import { isOpenRecord, receiptRequest } from "./request.ts";
import { savedReceipt } from "./saved.ts";
import type { Picked, Session } from "../session.ts";
import { digest } from "../../clients/typescript/admission-response.ts";
import { tallyLimit } from "../../clients/typescript/tally-response.ts";

export type Status =
  | "editing"
  | "checking"
  | "cancelled"
  | "selected"
  | "selected-empty"
  | "counted"
  | "excluded"
  | "missing"
  | "mismatch"
  | "invalid"
  | "invalidReceipt"
  | "invalidRecord"
  | "unavailable";
interface Inputs {
  pin: string;
  code: string;
  receipt: Picked | null;
  record: Picked | null;
}
export interface State extends Inputs {
  status: Status;
  next: keyof Inputs | "check" | null;
  tracker: string;
  revision: number;
  reason: string;
  parts?: readonly string[];
  finalHead?: { root: string; size: number };
  unchecked: readonly string[];
}
export type Intent =
  | { type: "pin" | "code"; value: string }
  | { type: "receipt" | "record"; file: Picked | null }
  | { type: "check" | "cancel" | "reset" };
export interface Ports {
  read(file: Picked, signal: AbortSignal, prefixBytes?: number): Promise<Uint8Array>;
  verifyOpen?(
    pin: Uint8Array,
    code: Uint8Array,
    input: Uint8Array,
    signal: AbortSignal,
  ): Promise<Uint8Array>;
  verify(
    pin: Uint8Array,
    code: Uint8Array,
    record: Uint8Array,
    signal: AbortSignal,
    amended: boolean,
  ): Promise<Uint8Array>;
}
const blank: State = {
  pin: "",
  code: "",
  record: null,
  receipt: null,
  status: "editing",
  next: null,
  tracker: "",
  revision: 0,
  reason: "",
  unchecked: [],
};
const hex = (s: string) =>
  Uint8Array.from({ length: 32 }, (_, i) => parseInt(s.slice(i * 2, i * 2 + 2), 16));
function parse(bytes: Uint8Array): unknown {
  return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
}
// The next useful control depends on what the check established. A new
// receipt uses the same two trusted codes and replays the selected record.
function nextControl({ status, pin }: State): State["next"] {
  if (status === "editing" || status === "checking" || status === "cancelled") return null;
  if (status === "invalid") return digest(pin) ? "code" : "pin";
  if (status === "invalidRecord") return "record";
  if (status === "unavailable") return "check";
  return "receipt";
}

export function createSession(ports: Ports): Session<State, Intent> {
  let state = blank;
  let task: AbortController | undefined;
  const listeners = new Set<(state: State) => void>();
  function update(next: State) {
    state = Object.freeze({ ...next, next: nextControl(next) });
    for (const fn of listeners) fn(state);
    return state;
  }
  async function send(intent: Intent): Promise<State> {
    const { pin, code, record, receipt } = state;
    const inputs = { ...blank, pin, code, record, receipt };
    if (intent.type === "check" && task) return state;
    if (intent.type === "cancel" && !task) return state;
    task?.abort();
    task = undefined;
    switch (intent.type) {
      case "check":
        break;
      case "cancel":
        return update({ ...inputs, status: "cancelled" });
      case "reset":
        return update(blank);
      case "pin":
      case "code":
        return update({ ...inputs, [intent.type]: intent.value.trim() });
      case "record":
      case "receipt":
        return update({ ...inputs, [intent.type]: intent.file });
    }
    if (!digest(pin) || !digest(code)) return update({ ...inputs, status: "invalid" });
    if (!receipt || receipt.size < 1 || receipt.size > 4096)
      return update({ ...inputs, status: "invalidReceipt" });
    if (
      !record ||
      !Number.isSafeInteger(record.size) ||
      record.size < 32 ||
      record.size > openTallyLimit
    )
      return update({ ...inputs, status: "invalidRecord" });
    const work = new AbortController();
    task = work;
    const unchecked = new Set<string>();
    const done = (
      status: Status,
      reason = "",
      tracker = "",
      revision = 0,
      final?: Pick<State, "parts" | "finalHead">,
    ) => {
      if (task !== work) return state;
      task = undefined;
      return update({
        ...inputs,
        status,
        reason,
        tracker,
        revision,
        ...final,
        unchecked: [...unchecked],
      });
    };
    update({ ...inputs, status: "checking" });
    try {
      const ticket = savedReceipt(await ports.read(receipt, work.signal));
      work.signal.throwIfAborted();
      if (!ticket) return done("invalidReceipt");
      if (ticket.pin !== pin || ticket.code !== code) return done("mismatch");
      if (record.size > tallyLimit) {
        if (!ports.verifyOpen) return done("invalidRecord");
        const prefix = await ports.read(record, work.signal, 4);
        work.signal.throwIfAborted();
        if (prefix.length !== 4 || !isOpenRecord(prefix)) return done("invalidRecord");
      }
      const bytes = await ports.read(record, work.signal);
      work.signal.throwIfAborted();
      if (bytes.length !== record.size || (bytes.length > tallyLimit && !isOpenRecord(bytes)))
        return done("invalidRecord");
      const { amended, open, input } = receiptRequest(bytes, ticket);
      let reply: Uint8Array;
      try {
        if (open) {
          if (!ports.verifyOpen) return done("unavailable");
          reply = await ports.verifyOpen(hex(pin), hex(code), input, work.signal);
        } else {
          reply = await ports.verify(hex(pin), hex(code), input, work.signal, amended);
        }
      } finally {
        input.fill(0, 0, selectorBytes);
      }
      work.signal.throwIfAborted();
      const text = new TextDecoder("utf-8", { fatal: true }).decode(reply);
      if (/^refuse [a-z][a-z0-9.-]{0,127}$/.test(text)) return done("invalidRecord", text.slice(7));
      // The worker validates the full response shape before returning bytes.
      const result = parse(reply);
      if (amended) {
        if (!isAmendedReceipt(result)) return done("unavailable");
        for (const id of result.unchecked) unchecked.add(id);
        return done(result.status, "", ticket.tracker, ticket.revision, {
          parts: result.parts,
          finalHead: { root: result.root, size: result.size },
        });
      }
      if (!isReceiptLookup(result)) return done("unavailable");
      for (const id of result.unchecked) unchecked.add(id);
      const head = { finalHead: { root: result.root, size: result.size } };
      if (result.status === "mismatch") return done("mismatch", "", "", 0, head);
      return done(result.status, "", ticket.tracker, ticket.revision, head);
    } catch {
      return done("unavailable");
    }
  }
  return {
    state: () => state,
    send,
    subscribe(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
  };
}
