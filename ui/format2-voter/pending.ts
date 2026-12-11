export interface Pending {
  head: { root: string; size: number };
  submission: Uint8Array;
  tracker: Uint8Array;
}

export interface ReceiptQuery {
  source: "cast" | "history";
  revision: number;
}

export interface PendingReport {
  confirmed?: boolean;
  root: string;
  size: number;
  position: number;
  revision: number;
  status: "pending" | "exact" | "occupied";
  resolution: "unresolved" | "seen" | "changed" | "displaced";
}

export interface PendingPairReport {
  first: PendingReport;
  second: PendingReport;
  relation: "same" | "first-shorter" | "second-shorter" | "fork";
  firstDifference: number | null;
}

// Keep the saved tracker private. Only Lean can authorize making the receipt.
export function confirmedTracker(item: Pending, report: PendingReport): string | undefined {
  if (report.confirmed !== true) return undefined;
  return Array.from(item.tracker, (b) => b.toString(16).padStart(2, "0")).join("");
}

const header = 4 + 32 + 32;
const limit = 16 * 1024 * 1024;
const digest = /^[0-9a-f]{64}$/;
type Bytes = Uint8Array<ArrayBuffer>;

// Fixed-width framing includes only the expected head, tracker and packet.
// Do not serialize an arbitrary caller object or any extra properties.
function encode(
  value: Pending,
  history?: Uint8Array,
  second?: Uint8Array,
  query?: ReceiptQuery,
): Bytes {
  if (!value?.head) throw Error("retry-invalid");
  const { head, tracker, submission } = value;
  const { size, root } = head;
  if (
    typeof root !== "string" ||
    !digest.test(root) ||
    !Number.isInteger(size) ||
    size < 1 ||
    size > 256 ||
    !(tracker instanceof Uint8Array) ||
    tracker.length !== 32 ||
    !(submission instanceof Uint8Array) ||
    !submission.length ||
    submission.length > limit
  )
    throw Error("retry-invalid");
  const framed = history !== undefined;
  const length =
    header +
    submission.length +
    (framed ? 4 + history.length : 0) +
    (second === undefined ? 0 : 4 + second.length);
  const bytes = new Uint8Array(length);
  const view = new DataView(bytes.buffer);
  if (query) {
    if (
      second !== undefined ||
      (query.source !== "cast" && query.source !== "history") ||
      !Number.isInteger(query.revision) ||
      query.revision < 1 ||
      query.revision > 256
    )
      throw Error("invalid-format2-input");
    bytes[0] = query.source === "cast" ? 67 : 72;
    bytes[1] = query.revision - 1;
    view.setUint16(2, size);
  } else {
    view.setUint32(0, size);
  }
  for (let i = 0; i < 32; i++) bytes[4 + i] = Number.parseInt(root.slice(i * 2, i * 2 + 2), 16);
  bytes.set(tracker, 36);
  let offset = header;
  if (framed) {
    view.setUint32(offset, submission.length);
    offset += 4;
  }
  bytes.set(submission, offset);
  if (framed) {
    offset += submission.length;
    if (second !== undefined) {
      view.setUint32(offset, history.length);
      offset += 4;
    }
    bytes.set(history, offset);
    if (second !== undefined) bytes.set(second, offset + history.length);
  }
  return bytes;
}

export function pack(value: Pending): Bytes {
  return encode(value);
}

// Write the saved packet and the witnessed histories directly into the final
// evidence buffer. The last history occupies the remainder of the frame.
export function pendingEvidence(
  saved: Pending,
  history: Uint8Array,
  second?: Uint8Array,
  query?: ReceiptQuery,
): Bytes {
  const histories = second === undefined ? [history] : [history, second];
  for (const h of histories) {
    if (!(h instanceof Uint8Array) || !h.byteLength || h.byteLength > limit)
      throw Error("invalid-format2-input");
  }
  return encode(saved, history, second, query);
}
