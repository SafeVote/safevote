// Only the saved position, root and witnessed size are needed to check a
// reply. Never retain the signed ballot or tracker in this description.
import { admissionShape, digest, object, within } from "./admission-response.ts";
import { tallyLimit } from "./tally-response.ts";

export const MAX_PENDING_BYTES: number = 72 + 2 * tallyLimit;
export const MAX_PENDING_RESPONSE_BYTES: number = 256;
export type PendingShape = { position: number; root: string; size: number };

export function pendingShape(mode: "test" | "live", input: Uint8Array): PendingShape | undefined {
  if (mode !== "test" || input.byteLength < 72) return;
  const view = new DataView(input.buffer, input.byteOffset, input.byteLength);
  const position = view.getUint32(0);
  const ballot = view.getUint32(68);
  const history = input.subarray(72 + ballot);
  if (position === 0 || position >= 256 || !ballot || ballot > tallyLimit ||
      history.length < 40 || history.length > tallyLimit ||
      view.getUint32(72) !== 0x53564231 || view.getUint32(72 + ballot) !== 0x53564131) return;
  const root = Array.from(input.subarray(4, 36), (b) => b.toString(16).padStart(2, "0")).join("");
  return { position, root, size: admissionShape(history).size };
}

// The CLI supplies an exit status. Wasm has the same bytes without a status.
export function pendingResponse(value: unknown, shape: PendingShape | undefined,
  status?: number | null): Uint8Array {
  if (value instanceof Uint8Array && value.length > 0 && value.length <= MAX_PENDING_RESPONSE_BYTES) {
    try {
      const text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(value);
      if ((status === undefined || status === 1) && /^refuse [a-z][a-z0-9.-]{0,62}$/.test(text))
        return value;
      const report: unknown = JSON.parse(text);
      if ((status === undefined || status === 0) && shape && object(report) &&
          Object.keys(report).length === 6 && JSON.stringify(report) === text &&
          report["position"] === shape.position && report["size"] === shape.size &&
          within(shape.size, 256) && digest(report["root"]) &&
          within(report["revision"], 256) && report["revision"] > 0) {
        const finding = report["status"], resolution = report["resolution"];
        if (finding === "pending" && resolution === "unresolved" &&
            shape.size === shape.position && report["root"] === shape.root) return value;
        if (shape.size > shape.position) {
          if (finding === "exact" && resolution === "seen") return value;
          if (finding === "occupied" && (resolution === "seen" || resolution === "displaced" ||
              resolution === "changed" || resolution === "unresolved")) return value;
        }
      }
    } catch {
      // Never include reply text or ballot inputs in a transport error.
    }
  }
  throw Error("invalid-pending-response");
}
