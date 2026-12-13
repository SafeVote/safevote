// Transport for public, test-mode sum operations. Only Lean interprets
// a response, combines shares or derives totals from the verified close.
import { isFields, type Fields } from "../fields.ts";
import { frame, operatorBytes, sumReport, type Pins } from "./recording.ts";

interface Summary {
  readonly canvassRoot: string;
  readonly counted: number;
}
export interface SumGroup {
  readonly ballots: number;
  readonly columns: readonly (readonly [string, string])[];
}
export interface SumRequest extends Summary {
  readonly contests: readonly { readonly id: string; readonly groups: readonly SumGroup[] }[];
}
export interface SumResult extends Summary {
  readonly statements: readonly Buffer[];
}

const limit = 16 * 1024 * 1024;
function snapshot(bytes: Uint8Array): Buffer {
  if (!(bytes instanceof Uint8Array) || !bytes.length || bytes.length > limit)
    throw Error("limits.exceeded");
  return Buffer.from(bytes);
}
function invalid(): never {
  throw Error("verifier-failure");
}
function summary(value: Fields): Summary {
  const { canvassRoot, counted } = value;
  if (
    Object.keys(value).length !== 3 ||
    typeof canvassRoot !== "string" ||
    !/^[0-9a-f]{64}$/.test(canvassRoot) ||
    typeof counted !== "number" ||
    !Number.isSafeInteger(counted) ||
    counted < 0 ||
    counted > 256
  )
    invalid();
  return { canvassRoot, counted };
}
function list(value: unknown, max: number): unknown[] {
  if (!Array.isArray(value) || value.length > max) invalid();
  return value;
}
function point(value: unknown): value is string {
  return typeof value === "string" && /^[0-9a-f]{1024}$/.test(value);
}
function group(value: unknown): SumGroup {
  if (!isFields(value)) invalid();
  const { ballots, columns } = value;
  if (
    typeof ballots !== "number" ||
    !Number.isSafeInteger(ballots) ||
    ballots <= 0 ||
    ballots > 256
  )
    invalid();
  const pairs = list(columns, 2048);
  if (!pairs.length) invalid();
  return {
    ballots,
    columns: pairs.map((pair) => {
      const [a, b] = list(pair, 2);
      if (!point(a) || !point(b)) invalid();
      return [a, b] as const;
    }),
  };
}
function result(value: Fields): SumResult {
  const meta = summary(value);
  let remaining = limit;
  const statements = list(value["statements"], 256).map((raw) => {
    const statement = operatorBytes(raw, remaining);
    remaining -= statement.length;
    return statement;
  });
  if (!statements.length) invalid();
  return { ...meta, statements };
}

function request(value: Fields): SumRequest {
  const meta = summary(value);
  const contests = list(value["contests"], 256).map((raw) => {
    if (!isFields(raw)) invalid();
    const id = raw["id"];
    if (typeof id !== "string" || !/^[A-Za-z0-9_.:-]{1,64}$/.test(id)) invalid();
    return { id, groups: list(raw["groups"], 64).map(group) };
  });
  if (!contests.length) invalid();
  return { ...meta, contests };
}

export async function prepareSum(pins: Pins, closed: Uint8Array): Promise<SumRequest> {
  return request(await sumReport(pins, "prepare-sum", snapshot(closed)));
}

export async function prepareOpenSum(pins: Pins, closed: Uint8Array): Promise<SumRequest> {
  return request(await sumReport(pins, "prepare-open-sum", snapshot(closed)));
}

function responseInput(closed: Uint8Array, responses: Uint8Array): Buffer {
  return Buffer.concat([frame(closed), snapshot(responses)]);
}

/** The external path takes exactly one canonical guardian response packet. */
export async function finishSum(
  pins: Pins,
  closed: Uint8Array,
  responses: Uint8Array,
): Promise<SumResult> {
  return result(await sumReport(pins, "finish-sum", responseInput(closed, responses)));
}

export async function finishOpenSum(
  pins: Pins,
  closed: Uint8Array,
  responses: Uint8Array,
): Promise<SumResult> {
  return result(await sumReport(pins, "finish-open-sum", responseInput(closed, responses)));
}

/** Explicit synthetic path for the public test ceremony only. */
export async function rehearseSum(pins: Pins, closed: Uint8Array): Promise<SumResult> {
  return result(await sumReport(pins, "rehearse-sum", snapshot(closed)));
}

/** Explicit synthetic shares for an opt-in open election with public test keys. */
export async function rehearseOpenSum(pins: Pins, closed: Uint8Array): Promise<SumResult> {
  return result(await sumReport(pins, "rehearse-open-sum", snapshot(closed)));
}
