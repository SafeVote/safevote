// Test-only SVT1 response framing. Lean verifies the tally and determines
// which ballot revisions counted. The host never reconstructs that selection.
import { digest, object, within } from "./admission-response.ts";
import { tallyResponse, tallyShape } from "./tally-response.ts";

export function dispositionShape(input: Uint8Array): { size: number; contests: number; ballots: number } {
  return {
    ...tallyShape(input),
    ballots: input.byteLength < 32 ? -1 : new DataView(input.buffer, input.byteOffset, 32).getUint32(20),
  };
}

export function dispositionResponse(value: unknown, shape: ReturnType<typeof dispositionShape>, status?: number | null): Uint8Array {
  const bytes = tallyResponse(value, shape, status);
  const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  if (text.startsWith("refuse ")) return bytes;
  const report: unknown = JSON.parse(text);
  if (!object(report) || !within(shape.ballots, 256) || !Array.isArray(report["ballots"]) ||
      report["ballots"].length !== shape.ballots) throw Error("invalid-disposition-response");
  let previous = -1, counted = 0;
  for (const b of report["ballots"] as unknown[]) {
    if (!object(b) || !within(b["position"], shape.size - shape.contests - 1) ||
        b["position"] <= previous || !digest(b["tracker"]) ||
        !within(b["revision"], shape.ballots) || b["revision"] === 0 ||
        typeof b["counted"] !== "boolean") throw Error("invalid-disposition-response");
    previous = b["position"];
    if (b["counted"]) counted++;
  }
  if (report["counted"] !== counted) throw Error("invalid-disposition-response");
  return bytes;
}
