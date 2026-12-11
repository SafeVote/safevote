// Transport for Lean's four observer-continuity decisions. The approval fields
// come from verifyObserverApproval. The attestation is taken from the same
// snapshot used to verify the signed history.
import {
  observerCodeBytes,
  observerHistoryOffset,
  type VerifiedApproval,
} from "./observer-input.ts";

export const continuityInputLimit = 9216;
export const continuityReplyLimit = 512;
const magic = Uint8Array.of(0x53, 0x56, 0x4f, 0x43); // SVOC
const encoder = new TextEncoder();
const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

export type ApprovalRef = { fingerprint: string; approval: VerifiedApproval };
export type SavedDecision = "first" | "same" | "next" | "older" | "conflict" | "gap" | "storage";
export type SigningDecision = "first" | "same" | "next" | "conflict";
type Notice = VerifiedApproval["expected"];
export type ContinuityCheck = (
  scope: { pin: Uint8Array; code: Uint8Array },
  packet: Uint8Array,
) => Promise<Uint8Array>;

function fields(ref: ApprovalRef): string[] {
  const { expected, officeKey, revision, previous } = ref.approval;
  return [
    ref.fingerprint,
    expected.identity,
    expected.source,
    officeKey,
    String(revision),
    previous ?? "",
  ];
}

// A number denotes an unframed one-byte presence flag. All other fields carry
// a four-byte length. The entire packet is copied before a worker can take it.
function frame(op: number, parts: (string | number | Uint8Array)[]): Uint8Array {
  const chunks = parts.map((part) => {
    if (typeof part === "number") return part;
    if (part.length > continuityInputLimit) throw RangeError("observer-continuity");
    return typeof part === "string" ? encoder.encode(part) : part;
  });
  const length = chunks.reduce<number>((n, c) => n + (typeof c === "number" ? 1 : 4 + c.length), 5);
  if (length > continuityInputLimit) throw RangeError("observer-continuity");
  const packet = new Uint8Array(length);
  packet.set(magic);
  packet[4] = op;
  const view = new DataView(packet.buffer);
  let at = 5;
  for (const c of chunks) {
    if (typeof c === "number") packet[at++] = c;
    else {
      view.setUint32(at, c.length);
      packet.set(c, at + 4);
      at += 4 + c.length;
    }
  }
  return packet;
}

export const prepareApprovalPacket = (current: ApprovalRef): Uint8Array => frame(0, fields(current));

export function savedApprovalPacket(current: ApprovalRef, saved: string | null): Uint8Array {
  // Oversized or unreadable local state receives Lean's storage verdict.
  // Limit the bytes crossing the verifier boundary even for a hostile store.
  if (saved !== null && (typeof saved !== "string" || saved.length > 160)) saved = "x".repeat(161);
  return frame(1, [...fields(current), ...(saved === null ? [0] : [1, saved])]);
}

export function signingApprovalPacket(current: ApprovalRef, prior?: ApprovalRef): Uint8Array {
  return frame(2, [...fields(current), ...(prior ? [1, ...fields(prior)] : [0])]);
}

export function labelPacket(expected: Notice, authenticated: Uint8Array): Uint8Array {
  const offset = observerHistoryOffset(authenticated);
  if (offset === undefined) throw Error("invalid observer history");
  return frame(3, [
    expected.identity,
    expected.source,
    authenticated.subarray(observerCodeBytes + 8, offset),
  ]);
}

export function continuityShape(mode: "test" | "live", input: Uint8Array): number | undefined {
  if (
    mode !== "test" ||
    input.length < 5 ||
    input.length > continuityInputLimit ||
    !magic.every((b, i) => input[i] === b)
  )
    return;
  const view = new DataView(input.buffer, input.byteOffset, input.byteLength);
  let offset = 5;
  function field(limit: number): boolean {
    if (offset + 4 > input.length) return false;
    const length = view.getUint32(offset);
    offset += 4 + length;
    return length <= limit && offset <= input.length;
  }
  const approval = () => [64, 255, 64, 80, 16, 64].every(field);
  function optional(read: () => boolean): boolean {
    const flag = input[offset++];
    return flag === 0 || (flag === 1 && read());
  }
  const op = input[4];
  let framed: boolean;
  switch (op) {
    case 0:
      framed = approval();
      break;
    case 1:
      framed = approval() && optional(() => field(continuityInputLimit));
      break;
    case 2:
      framed = approval() && optional(approval);
      break;
    case 3:
      framed = field(255) && field(64) && field(8192);
      break;
    default:
      return;
  }
  return framed && offset === input.length ? op : undefined;
}

export function preparedApproval(reply: Uint8Array): { index: string; saved: string } {
  if (reply.length > continuityReplyLimit) throw Error("invalid observer continuity");
  const text = decoder.decode(reply);
  const value: unknown = JSON.parse(text);
  if (
    !value ||
    typeof value !== "object" ||
    !("check" in value) ||
    value.check !== "prepared" ||
    !("index" in value) ||
    typeof value.index !== "string" ||
    !/^[a-f0-9]{64}$/.test(value.index) ||
    !("saved" in value) ||
    typeof value.saved !== "string" ||
    value.saved.length > 160 ||
    JSON.stringify({ check: "prepared", index: value.index, saved: value.saved }) !== text
  )
    throw Error("invalid observer continuity");
  return { index: value.index, saved: value.saved };
}

function verdict<T extends string>(reply: Uint8Array, allowed: readonly T[]): T {
  if (reply.length > continuityReplyLimit) throw Error("invalid observer continuity");
  const text = decoder.decode(reply);
  for (const value of allowed) if (text === `{"check":"${value}"}`) return value;
  throw Error("invalid observer continuity");
}

export const savedDecision = (reply: Uint8Array): SavedDecision =>
  verdict(reply, ["first", "same", "next", "older", "conflict", "gap", "storage"]);
export const signingDecision = (reply: Uint8Array): SigningDecision =>
  verdict(reply, ["first", "same", "next", "conflict"]);
export const labelDecision = (reply: Uint8Array): "match" | "conflict" =>
  verdict(reply, ["match", "conflict"]);

export function continuityResponse(
  value: unknown,
  shape: number | undefined,
  status?: number,
): Uint8Array {
  if (!(value instanceof Uint8Array) || value.length > continuityReplyLimit)
    throw Error("invalid observer continuity");
  if (
    (status === undefined || status === 1) &&
    /^refuse [a-z][a-z0-9.-]{0,127}$/.test(decoder.decode(value))
  )
    return value;
  if (status !== undefined && status !== 0) throw Error("invalid observer continuity");
  switch (shape) {
    case 0:
      preparedApproval(value);
      break;
    case 1:
      savedDecision(value);
      break;
    case 2:
      signingDecision(value);
      break;
    case 3:
      labelDecision(value);
      break;
    default:
      throw Error("invalid observer continuity");
  }
  return value;
}
