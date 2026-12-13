// The supervisor's private record contains digests only. It stays outside
// both the installation being replaced and the recorder being restored.
import { hash, type KeyObject } from "node:crypto";
import { isFields } from "../fields.ts";
import type { Pins } from "./recording.ts";
import type { RepairKeys } from "./repair-approval.ts";
import type { RepairEvidence } from "./repair-evidence.ts";

export type Direction = "rollback" | "forward";
export interface State {
  phase: "active" | "stopping" | "suspended" | "installing" | "installed" | "ready" | "expired";
  source: string;
  target: string;
  direction: Direction | null;
  retained: ReturnType<typeof observation> | null;
}

export function digest(value: unknown): string {
  if (typeof value !== "string" || !/^[0-9a-f]{64}$/.test(value))
    throw Error("invalid-release-digest");
  return value;
}

export function numberField(value: unknown): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0)
    throw Error("invalid-release-number");
  return value;
}

function optional(value: unknown): number | null {
  return value === null ? null : numberField(value);
}

const keyId = (key: KeyObject) => hash("sha256", key.export({ type: "spki", format: "der" }));

export function policy(pins: Pins, keys: RepairKeys): string {
  return JSON.stringify({
    format: "safevote-release-policy-1",
    definition: digest(pins.definition),
    election: digest(pins.election),
    authority: keyId(keys.authority),
    reviewer: keyId(keys.reviewer),
  });
}

export function observation(e: unknown, roles: unknown): RepairEvidence & { roles: string } {
  if (!isFields(e) || typeof e["frozen"] !== "boolean") throw Error("invalid-release-evidence");
  const opens = optional(e["opens"]);
  const closes = optional(e["closes"]);
  const high = optional(e["high"]);
  if (
    opens === null
      ? closes !== null || high !== null
      : closes === null || opens >= closes || high === null
  )
    throw Error("invalid-release-window");
  return {
    history: digest(e["history"]),
    checkpoints: digest(e["checkpoints"]),
    ballots: digest(e["ballots"]),
    size: numberField(e["size"]),
    root: digest(e["root"]),
    frozen: e["frozen"],
    high,
    opens,
    closes,
    roles: digest(roles),
  };
}

export function direction(value: unknown): Direction {
  if (value !== "rollback" && value !== "forward") throw Error("invalid-repair-direction");
  return value;
}

// The journal has already verified its entire chain against the supervisor's
// separately supplied head. Decode the last checkpoint only, without replaying
// commands (especially activation or signing) as a side effect of opening.
export function decodeState(text: string, expected: string): State {
  const event: unknown = JSON.parse(text);
  if (!isFields(event) || event["policy"] !== expected || !isFields(event["state"]))
    throw Error("wrong-release-policy");
  const state = event["state"];
  const phase = state["phase"];
  if (
    phase !== "active" &&
    phase !== "stopping" &&
    phase !== "suspended" &&
    phase !== "installing" &&
    phase !== "installed" &&
    phase !== "ready" &&
    phase !== "expired"
  )
    throw Error("invalid-release-state");
  const source = digest(state["source"]),
    target = digest(state["target"]);
  const retained = state["retained"];
  const repair =
    phase === "installing" || phase === "installed" || phase === "ready" || phase === "expired";
  if (
    repair !== (source !== target) ||
    (!repair && state["direction"] !== null) ||
    (phase === "active" || phase === "stopping") !== (retained === null)
  )
    throw Error("invalid-release-state");
  return {
    phase,
    source,
    target,
    direction: repair ? direction(state["direction"]) : null,
    retained: isFields(retained) ? observation(retained, retained["roles"]) : empty(retained),
  };
}

function empty(value: unknown): null {
  if (value !== null) throw Error("invalid-release-state");
  return null;
}
