// Bind the response envelope to its local SVA1 request. Only Lean interprets
// election records, credential changes, ballot proofs and amendment effects.
import { definitionShape } from "./definition-response.ts";

export function admissionShape(bytes: Uint8Array): { registrations: number; replacements: number; ballots: number; size: number; state: number } {
  if (bytes.byteLength < 40)
    return { registrations: -1, replacements: -1, ballots: -1, size: -1, state: -1 };
  const view = new DataView(bytes.buffer, bytes.byteOffset, 20);
  const history = definitionShape(bytes.subarray(20));
  return {
    registrations: view.getUint32(4), replacements: view.getUint32(8), ballots: view.getUint32(12),
    size: history.entryCount, state: history.amendmentCount,
  };
}

export function object(x: unknown): x is Record<string, unknown> {
  return x !== null && typeof x === "object" && !Array.isArray(x);
}
export function digest(x: unknown): x is string {
  return typeof x === "string" && /^[0-9a-f]{64}$/.test(x);
}
export function within(x: unknown, limit: number): x is number {
  return typeof x === "number" && Number.isSafeInteger(x) && x >= 0 && x <= limit;
}
export function receipt(b: unknown, size: number, state: number, ballots: number): b is { position: number } {
    if (!object(b) || !within(b["position"], size - 1) ||
        !digest(b["tracker"]) || !within(b["state"], state) ||
        !within(b["revision"], ballots) || b["revision"] === 0 ||
        !Array.isArray(b["parts"]) || b["parts"].length > 256 ||
        !b["parts"].every((id: unknown) => typeof id === "string" && /^[a-zA-Z0-9_.:-]{1,64}$/.test(id)))
      return false;
  return true;
}
function report(x: unknown, shape: ReturnType<typeof admissionShape>): boolean {
  if (!object(x) || !digest(x["root"]) || !within(shape.size, 256) || shape.size === 0 ||
      !within(shape.state, 64) || !within(shape.registrations, 64) ||
      !within(shape.replacements, shape.size) || !within(shape.ballots, shape.size) ||
      x["size"] !== shape.size || x["state"] !== shape.state ||
      x["registrations"] !== shape.registrations || x["replacements"] !== shape.replacements ||
      !Array.isArray(x["ballots"]) || x["ballots"].length !== shape.ballots) return false;
  let previous = -1;
  for (const b of x["ballots"] as unknown[]) {
    if (!receipt(b, shape.size, shape.state, shape.ballots) || b.position <= previous) return false;
    previous = b["position"];
  }
  return true;
}
export function admissionResponse(value: unknown, shape: ReturnType<typeof admissionShape>,
  status?: number | null): Uint8Array {
  if (value instanceof Uint8Array && value.length > 0 && value.length <= 16 * 1024 * 1024) {
    const text = new TextDecoder("utf-8", { fatal: true }).decode(value);
    if ((status === undefined || status === 1) && /^refuse [a-z][a-z0-9.-]{0,127}$/.test(text))
      return value;
    if ((status === undefined || status === 0) && !/[\r\n]/.test(text) && report(JSON.parse(text), shape))
      return value;
  }
  throw Error("invalid-admissions-response");
}
