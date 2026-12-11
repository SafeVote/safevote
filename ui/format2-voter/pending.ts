export interface Pending {
  head: { root: string; size: number };
  submission: Uint8Array;
  tracker: Uint8Array;
}

export interface PendingReport {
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

// Lean checks the packet and its saved head. A cast must return that
// immediate append. Only a separate history read may include later entries.
export function confirmedTracker(
  item: Pending,
  revision: number,
  report: PendingReport,
  source: "cast" | "history",
): string | undefined {
  if (
    report.status !== "exact" ||
    report.resolution !== "seen" ||
    report.position !== item.head.size ||
    report.revision !== revision ||
    !(report.size > report.position) ||
    (source === "cast" && report.size !== report.position + 1)
  )
    return undefined;
  return Array.from(item.tracker, (b) => b.toString(16).padStart(2, "0")).join("");
}

const header = 4 + 32 + 32;
const limit = 16 * 1024 * 1024;
const digest = /^[0-9a-f]{64}$/;
type Bytes = Uint8Array<ArrayBuffer>;

// Fixed-width framing includes only the expected head, tracker and packet.
// Do not serialize an arbitrary caller object or any extra properties.
export function pack(value: Pending): Bytes {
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
  const bytes = new Uint8Array(header + submission.length);
  new DataView(bytes.buffer).setUint32(0, size);
  for (let i = 0; i < 32; i++) bytes[4 + i] = Number.parseInt(root.slice(i * 2, i * 2 + 2), 16);
  bytes.set(tracker, 36);
  bytes.set(submission, header);
  return bytes;
}

// The retry store keeps one SVB1 as its remainder. For replay, frame
// each packet except the last history, which takes the remaining bytes.
export function pendingEvidence(saved: Pending, history: Uint8Array, second?: Uint8Array): Bytes {
  const histories = second === undefined ? [history] : [history, second];
  for (const h of histories) {
    if (!(h instanceof Uint8Array) || !h.byteLength || h.byteLength > limit)
      throw Error("invalid-format2-input");
  }
  const packet = pack(saved);
  try {
    const bytes = new Uint8Array(
      packet.length + 4 + history.length + (second ? 4 + second.length : 0),
    );
    const view = new DataView(bytes.buffer);
    bytes.set(packet.subarray(0, header));
    view.setUint32(header, packet.length - header);
    bytes.set(packet.subarray(header), header + 4);
    let offset = packet.length + 4;
    if (second) {
      view.setUint32(offset, history.length);
      offset += 4;
    }
    bytes.set(history, offset);
    if (second) bytes.set(second, offset + history.length);
    return bytes;
  } finally {
    packet.fill(0);
  }
}
