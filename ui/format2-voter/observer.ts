import {
  type ContinuityCheck,
  prepareApprovalPacket,
  preparedApproval,
  savedApprovalPacket,
  savedDecision,
} from "../../clients/typescript/observer-continuity.ts";
import {
  type VerifiedApproval,
  approvalFileLimit,
  observerCodeBytes,
  observerHistoryOffset,
  observerLimit,
} from "../../clients/typescript/observer-input.ts";
export { observerLimit };

export async function readObserver(file: File): Promise<Uint8Array> {
  const size = file.size;
  if (!Number.isSafeInteger(size) || size < 10 || size > observerLimit) throw Error("observer");
  const bytes = await file.arrayBuffer();
  if (!(bytes instanceof ArrayBuffer) || bytes.byteLength !== size) throw Error("observer");
  return new Uint8Array(bytes);
}

export async function observerInput(
  code: string,
  read: () => Promise<Uint8Array>,
): Promise<{ packet: Uint8Array; history: Uint8Array }> {
  if (typeof code !== "string" || !/^[0-9a-f]{64}$/.test(code)) throw Error("observer");
  const bytes = await read();
  if (!(bytes instanceof Uint8Array) || bytes.byteLength < 10 || bytes.byteLength > observerLimit)
    throw Error("observer");
  // Copy once before inspecting offsets. A file port can reuse its buffer,
  // and the verifier may transfer or overwrite the complete packet.
  const packet = new Uint8Array(observerCodeBytes + bytes.byteLength);
  for (let i = 0; i < observerCodeBytes; i++)
    packet[i] = Number.parseInt(code.slice(2 * i, 2 * i + 2), 16);
  packet.set(bytes, observerCodeBytes);
  const offset = observerHistoryOffset(packet);
  if (offset === undefined) throw Error("observer");
  return { packet, history: packet.slice(offset) };
}

// The approval and its independent fingerprint arrive separately from the history.
export interface ObserverNotice {
  readonly identity: string;
  readonly source: string;
  readonly observerCode: string;
}

export const approvalLimit: number = approvalFileLimit;

export async function readNotice(file: File): Promise<Uint8Array> {
  const size = file.size;
  if (!Number.isSafeInteger(size) || size < 1 || size > approvalLimit) throw Error("observer");
  const bytes = await file.arrayBuffer();
  if (!(bytes instanceof ArrayBuffer) || bytes.byteLength !== size) throw Error("observer");
  return new Uint8Array(bytes);
}

export interface ApprovalSnapshot {
  readonly generation: string;
  readonly saved: string | null;
}

export interface ApprovalMemory {
  read(index: string): Promise<ApprovalSnapshot>;
  // Compare both fields atomically even for a one-use decision. A concurrent
  // change invalidates the review. Only a deliberate opt-in supplies next.
  confirm(
    index: string,
    before: ApprovalSnapshot,
    next: string | null,
    active: () => boolean,
  ): Promise<void>;
  clear(): Promise<void>;
}
export interface ApprovalReview {
  expected: ObserverNotice;
  revision: number;
  continuity: "first" | "same" | "next";
  confirm(remember: boolean, active: () => boolean): Promise<void>;
}

// The index excludes the keys, so changing either key cannot silently
// create a new history for this observer and source under these pins.
export async function reviewApproval(
  approval: VerifiedApproval,
  pin: Uint8Array,
  code: Uint8Array,
  fingerprint: string,
  decide: ContinuityCheck,
  memory: ApprovalMemory,
): Promise<ApprovalReview | "older" | "conflict" | "gap" | "storage"> {
  const { expected, revision } = approval;
  const current = { fingerprint, approval };
  const scope = () => ({ pin: new Uint8Array(pin), code: new Uint8Array(code) });
  const { index, saved } = preparedApproval(await decide(scope(), prepareApprovalPacket(current)));
  let before: ApprovalSnapshot;
  let continuity: ApprovalReview["continuity"];
  try {
    before = await memory.read(index);
    const decision = savedDecision(
      await decide(scope(), savedApprovalPacket(current, before.saved)),
    );
    if (decision !== "first" && decision !== "same" && decision !== "next") return decision;
    continuity = decision;
  } catch {
    return "storage";
  }
  return {
    expected,
    revision,
    continuity,
    confirm(remember, active) {
      return memory.confirm(
        index,
        before,
        remember && continuity !== "same" ? saved : null,
        active,
      );
    },
  };
}
