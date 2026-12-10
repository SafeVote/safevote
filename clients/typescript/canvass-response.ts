// SVC1 selects receipts in registration order. Positions need not increase.
import { admissionShape, object, digest, within, receipt } from "./admission-response.ts";

export function canvassShape(input: Uint8Array): { size: number; state: number; registrations: number } {
  const { size, state, registrations } = admissionShape(input.subarray(12));
  return { size, state, registrations };
}
function tokens(xs: unknown): boolean {
  return Array.isArray(xs) && xs.every((id: unknown) =>
    typeof id === "string" && /^[a-zA-Z0-9_.:-]{1,64}$/.test(id));
}
function report(x: unknown, shape: ReturnType<typeof canvassShape>): boolean {
  if (!object(x) || !digest(x["root"]) || !digest(x["votingRoot"]) || !digest(x["canvassRoot"]) ||
      !within(shape.size, 256) || shape.size < 2 || !within(shape.state, 64) ||
      !within(shape.registrations, 64) || x["size"] !== shape.size || x["state"] !== shape.state ||
      !tokens(x["votingUnknown"]) || !tokens(x["canvassUnknown"]) ||
      !Array.isArray(x["selected"]) || x["selected"].length > shape.registrations) return false;
  const positions = new Set<number>();
  for (const b of x["selected"] as unknown[]) {
    if (!receipt(b, shape.size, shape.state, shape.size) || positions.has(b.position)) return false;
    positions.add(b.position);
  }
  return true;
}
export function canvassResponse(value: unknown, shape: ReturnType<typeof canvassShape>,
  status?: number | null): Uint8Array {
  if (value instanceof Uint8Array && value.length > 0 && value.length <= 16 * 1024 * 1024) {
    const text = new TextDecoder("utf-8", { fatal: true }).decode(value);
    if ((status === undefined || status === 1) && /^refuse [a-z][a-z0-9.-]{0,127}$/.test(text))
      return value;
    if ((status === undefined || status === 0) && !/[\r\n]/.test(text) && report(JSON.parse(text), shape))
      return value;
  }
  throw Error("invalid-canvass-response");
}
