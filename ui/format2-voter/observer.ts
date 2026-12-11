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

function hex(bytes: Uint8Array) {
  if (bytes.length !== 32) throw Error("observer");
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

function fields(bytes: Uint8Array) {
  const text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
  const value: unknown = JSON.parse(text);
  if (!value || typeof value !== "object" || !("identity" in value) || !("source" in value))
    throw Error("observer");
  return { text, value };
}

// Lean has authenticated this exact envelope, including its canonical JSON.
// Bind the labels the voter approved to the signed fields as well as the code.
export function checkObserverLabels(packet: Uint8Array, notice: ObserverNotice): void {
  const offset = observerHistoryOffset(packet);
  if (offset === undefined) throw Error("observer");
  const { value } = fields(packet.subarray(observerCodeBytes + 8, offset));
  if (value.identity !== notice.identity || value.source !== notice.source) throw Error("observer");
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
  digest: (bytes: Uint8Array) => Promise<string>,
  memory: ApprovalMemory,
): Promise<ApprovalReview | "older" | "conflict" | "gap" | "storage"> {
  const { expected, revision, officeKey, previous } = approval;
  const text = new TextEncoder();
  const index = await digest(
    text.encode(
      JSON.stringify([
        "SafeVote/observer-approval/v1",
        hex(pin),
        hex(code),
        expected.identity,
        expected.source,
      ]),
    ),
  );
  const office = await digest(text.encode(officeKey));
  if (!/^[a-f0-9]{64}$/.test(index) || !/^[a-f0-9]{64}$/.test(office)) return "storage";
  let before: ApprovalSnapshot;
  let continuity: ApprovalReview["continuity"] = "first";
  try {
    before = await memory.read(index);
    if (before.saved !== null) {
      if (before.saved.length > 160) return "storage";
      const value: unknown = JSON.parse(before.saved);
      if (!Array.isArray(value) || value.length !== 3) return "storage";
      const tuple: unknown[] = value;
      const [savedRevision, prior, key] = tuple;
      if (
        typeof savedRevision !== "number" ||
        !Number.isSafeInteger(savedRevision) ||
        savedRevision < 1 ||
        typeof prior !== "string" ||
        !/^[a-f0-9]{64}$/.test(prior) ||
        typeof key !== "string" ||
        !/^[a-f0-9]{64}$/.test(key) ||
        JSON.stringify(tuple) !== before.saved
      )
        return "storage";
      if (savedRevision > revision) return "older";
      if (office !== key) return "conflict";
      if (savedRevision === revision) {
        if (fingerprint !== prior) return "conflict";
        continuity = "same";
      } else {
        if (revision !== savedRevision + 1) return "gap";
        if (previous !== prior) return "conflict";
        continuity = "next";
      }
    }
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
        remember && continuity !== "same" ? JSON.stringify([revision, fingerprint, office]) : null,
        active,
      );
    },
  };
}
