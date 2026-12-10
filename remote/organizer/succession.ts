// Both private stores retain the original binding and every successor,
// including retired accounts. A vacant role alone cannot identify its phase.
import { isFields } from "../fields.ts";
import type { PollBinding } from "./approval-store.ts";

export type Role = "registrar" | "operator";
export interface Succession {
  readonly registrar: string | null;
  readonly operator: string | null;
  readonly serial: number;
  readonly registrarSuccessor: string | null;
  readonly operatorSuccessor: string | null;
}

export type SuccessionRow = {
  registrar_revoked: number;
  operator_revoked: number;
  registrar_successor: string | null;
  operator_successor: string | null;
  registrar_retired: number;
  operator_retired: number;
};

export function validReference(value: unknown): value is string {
  return (
    typeof value === "string" &&
    /^[a-zA-Z0-9_-]{43}$/.test(value) &&
    Buffer.from(value, "base64url").toString("base64url") === value
  );
}

function phase(holder: string | null, successor: string | null): number {
  return (successor === null ? 0 : 2) + (holder === null ? 1 : 0);
}

export function readSuccession(poll: PollBinding, row: unknown): Succession {
  if (!poll || !isFields(row)) throw Error("invalid-succession");
  const { registrar, operator } = poll;
  if (!validReference(registrar) || !validReference(operator) || registrar === operator)
    throw Error("invalid-succession");
  const fields = { ...row };
  const used = new Set([registrar, operator]);
  function read(role: Role, original: string) {
    const revoked = fields[role + "_revoked"];
    const retired = fields[role + "_retired"];
    const successor = fields[role + "_successor"];
    if ((revoked !== 0 && revoked !== 1) || (retired !== 0 && retired !== 1))
      throw Error("invalid-succession");
    if (successor === null) {
      if (retired) throw Error("invalid-succession");
      return { holder: revoked ? null : original, successor };
    }
    if (!revoked || !validReference(successor) || used.has(successor))
      throw Error("invalid-succession");
    used.add(successor);
    return { holder: retired ? null : successor, successor };
  }
  const first = read("registrar", registrar);
  const second = read("operator", operator);
  return Object.freeze({
    registrar: first.holder,
    operator: second.holder,
    registrarSuccessor: first.successor,
    operatorSuccessor: second.successor,
    serial: phase(first.holder, first.successor) + phase(second.holder, second.successor),
  });
}

export function sameSuccession(a: Succession, b: Succession): boolean {
  return (
    !!a &&
    !!b &&
    Number.isSafeInteger(a.serial) &&
    a.serial === b.serial &&
    a.registrar === b.registrar &&
    a.operator === b.operator &&
    a.registrarSuccessor === b.registrarSuccessor &&
    a.operatorSuccessor === b.operatorSuccessor
  );
}

// Recover all six stored fields, then require the same checked state back.
// In particular a forged serial or live holder must never select a write.
function checkedRow(poll: PollBinding, state: Succession): SuccessionRow {
  if (!poll || !state) throw Error("invalid-succession");
  const row = {
    registrar_revoked: Number(state.registrar !== poll.registrar),
    operator_revoked: Number(state.operator !== poll.operator),
    registrar_successor: state.registrarSuccessor,
    operator_successor: state.operatorSuccessor,
    registrar_retired: Number(state.registrarSuccessor !== null && state.registrar === null),
    operator_retired: Number(state.operatorSuccessor !== null && state.operator === null),
  };
  if (!sameSuccession(readSuccession(poll, row), state)) throw Error("invalid-succession");
  return row;
}

export function successionValues(
  poll: PollBinding,
  state: Succession,
): [number, number, string | null, string | null, number, number] {
  const row = checkedRow(poll, state);
  return [
    row.registrar_revoked,
    row.operator_revoked,
    row.registrar_successor,
    row.operator_successor,
    row.registrar_retired,
    row.operator_retired,
  ];
}

export function advanceSuccession(
  poll: PollBinding,
  prior: Succession,
  role: Role,
  next: string | null,
): Succession {
  if (role !== "registrar" && role !== "operator") throw Error("invalid-succession");
  const row = checkedRow(poll, prior);
  const successor = role === "registrar" ? "registrar_successor" : "operator_successor";
  if (next === null) {
    if (prior[role] === null) throw Error("invalid-succession");
    if (row[successor] === null)
      row[role === "registrar" ? "registrar_revoked" : "operator_revoked"] = 1;
    else row[role === "registrar" ? "registrar_retired" : "operator_retired"] = 1;
  } else {
    if (prior[role] !== null || row[successor] !== null) throw Error("invalid-succession");
    row[successor] = next;
  }
  return readSuccession(poll, row);
}

/** Compare two validated snapshots for the same immutable poll. A higher
 * combined serial cannot excuse a regression or a rewritten successor. */
export function canFollow(old: Succession, current: Succession): boolean {
  if (!old || !current) return false;
  if (old.serial >= current.serial) return sameSuccession(old, current);
  function follows(role: Role, before: string | null, after: string | null) {
    return (
      (before === null || before === after) &&
      phase(old[role], before) <= phase(current[role], after)
    );
  }
  return (
    old.serial ===
      phase(old.registrar, old.registrarSuccessor) + phase(old.operator, old.operatorSuccessor) &&
    current.serial ===
      phase(current.registrar, current.registrarSuccessor) +
        phase(current.operator, current.operatorSuccessor) &&
    follows("registrar", old.registrarSuccessor, current.registrarSuccessor) &&
    follows("operator", old.operatorSuccessor, current.operatorSuccessor)
  );
}
