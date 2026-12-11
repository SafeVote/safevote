// The native verifier authenticates each signed input and compares exact log entries.
import { fileURLToPath } from "node:url";
import {
  verifyAdmissions,
  verifyReceiptLookup,
  verifyAdmissionReceipt,
  verifyAmendedReceipt,
  verifyObserverApproval,
  assessObserverHistory,
  observerContinuity,
  verifyObserverHistory,
} from "../../clients/typescript/safevote.ts";
import { approvalReport, observerRecencyPacket } from "../../clients/typescript/observer-input.ts";
import { digest, object } from "../../clients/typescript/admission-response.ts";
import { verifyAdmissionPrefix, type Pins } from "../../remote/format2/recording.ts";
import { labelDecision, labelPacket } from "../../clients/typescript/observer-continuity.ts";
import { observerInput } from "../../ui/format2-voter/observer.ts";
import {
  observerMaxAge,
  observerFutureSkew,
  trustedObserverClock,
} from "../../ui/format2-voter/signing-freshness.ts";
import { savedReceipt, type SavedReceipt } from "../../ui/receipt/saved.ts";
import { receiptEvidence } from "../../ui/receipt/request.ts";
import { isAdmissionReceipt } from "../../clients/typescript/receipt-lookup-response.ts";
import { createSession } from "../../ui/receipt/session.ts";
import { tallyLimit } from "../../clients/typescript/tally-response.ts";

const executable = fileURLToPath(new URL("../../.lake/build/bin/safevote", import.meta.url));
type Source = { fingerprint: string; approval: Buffer; bundle: Buffer };
type Currency = "within-window" | "outside-window" | "unknown";
type Inclusion = "present" | "missing" | "mismatch" | "unknown";
interface Observation {
  time: Currency;
  receipt: Inclusion;
}
export interface ReceiptSources {
  timeCheckedAt: number | null;
  first: Observation;
  second: Observation;
  checkpoints: "agreement" | "first-extends" | "second-extends" | "conflict" | "unavailable";
  finalRecord:
    | "selected"
    | "selected-empty"
    | "counted"
    | "excluded"
    | "missing"
    | "mismatch"
    | "unavailable";
}
interface Authenticated {
  key: string;
  identity: string;
  source: string;
  history: Buffer;
  size: number;
  packet: Uint8Array;
  receipt: Inclusion;
}
async function authenticate(
  pins: Pins,
  input: Source | null,
  saved: SavedReceipt | undefined,
): Promise<Authenticated | undefined> {
  if (!input || !digest(input.fingerprint)) return undefined;
  const pin = Buffer.from(pins.definition, "hex");
  const code = Buffer.from(pins.election, "hex");
  const approval = Buffer.concat([Buffer.from(input.fingerprint, "hex"), input.approval]);
  const reply = await verifyObserverApproval(executable, "test", pin, code, approval);
  const { expected } = approvalReport(reply, input.fingerprint);
  // This exact canonical handout was authenticated. Detect a reused physical key
  // even when two notices give it different identities, source names and codes.
  const notice: unknown = JSON.parse(approval.subarray(32).toString("utf8"));
  if (!object(notice) || typeof notice["observerKey"] !== "string") return undefined;
  const { packet, history } = await observerInput(expected.observerCode, async () => input.bundle);
  const proof = await verifyObserverHistory(executable, "test", pin, code, packet);
  if (Buffer.from(proof).toString() !== '{"check":"authenticated"}') return undefined;
  const labels = await observerContinuity(
    executable,
    "test",
    pin,
    code,
    labelPacket(expected, packet),
  );
  if (labelDecision(labels) !== "match") return undefined;
  let size: number,
    receipt: Inclusion = "unknown";
  if (saved) {
    const lookup = await verifyAdmissionReceipt(
      executable,
      "test",
      pin,
      code,
      receiptEvidence(history, saved),
    );
    const checked: unknown = JSON.parse(Buffer.from(lookup).toString());
    if (!isAdmissionReceipt(checked)) return undefined;
    size = checked.size;
    receipt = checked.status;
  } else {
    const checked: unknown = JSON.parse(
      Buffer.from(verifyAdmissions(executable, "test", pin, code, history)).toString(),
    );
    if (!object(checked) || typeof checked["size"] !== "number") return undefined;
    size = checked["size"];
  }
  return {
    ...expected,
    key: notice["observerKey"],
    history: Buffer.from(history),
    size,
    packet,
    receipt,
  };
}

async function relation(
  pins: Pins,
  first: Authenticated | undefined,
  second: Authenticated | undefined,
): Promise<ReceiptSources["checkpoints"]> {
  if (
    !first ||
    !second ||
    first.key === second.key ||
    first.identity === second.identity ||
    first.source === second.source
  )
    return "unavailable";
  const backwards = first.size > second.size;
  try {
    await verifyAdmissionPrefix(
      pins,
      backwards ? second.history : first.history,
      backwards ? first.history : second.history,
    );
    if (first.size === second.size) return "agreement";
    return backwards ? "first-extends" : "second-extends";
  } catch (error) {
    return error instanceof Error && error.message === "log.consistency"
      ? "conflict"
      : "unavailable";
  }
}

async function count(
  pins: Pins,
  receipt: Buffer | null,
  record: Buffer | null,
): Promise<ReceiptSources["finalRecord"]> {
  if (!receipt || !record) return "unavailable";
  const session = createSession({
    read: async (file) => (file.id === "receipt" ? receipt : record),
    verify: async (pin, code, bytes, _signal, amended) =>
      (amended ? verifyAmendedReceipt : verifyReceiptLookup)(executable, "test", pin, code, bytes),
  });
  await session.send({ type: "pin", value: pins.definition });
  await session.send({ type: "code", value: pins.election });
  for (const [type, bytes] of [
    ["receipt", receipt],
    ["record", record],
  ] as const)
    await session.send({ type, file: { id: type, name: "", size: bytes.length } });
  const { status } = await session.send({ type: "check" });
  if (
    status === "selected" ||
    status === "selected-empty" ||
    status === "counted" ||
    status === "excluded" ||
    status === "missing" ||
    status === "mismatch"
  )
    return status;
  return "unavailable";
}

export async function checkReceiptSources(
  pins: Pins,
  receipt: Buffer | null,
  first: Source | null,
  second: Source | null,
  final: Buffer | null,
  readClock?: () => number,
): Promise<ReceiptSources> {
  if (!digest(pins.definition) || !digest(pins.election)) throw Error("invalid-pin");
  const saved = receipt && receipt.length <= 4096 ? savedReceipt(receipt) : undefined;
  const ticket = saved?.pin === pins.definition && saved.code === pins.election ? saved : undefined;
  const clock = readClock && trustedObserverClock(readClock);
  const sample = () => {
    try {
      return clock?.();
    } catch {
      return undefined;
    }
  };
  const start = sample();
  const a = await authenticate(pins, first, ticket).catch(() => undefined);
  const b = await authenticate(pins, second, ticket).catch(() => undefined);
  const checkpoints = await relation(pins, a, b);
  const finalRecord = await count(
    pins,
    receipt,
    final && final.length <= tallyLimit ? final : null,
  );
  // Date the checks together, after the potentially long replays. Discard
  // both time verdicts if the trusted clock regresses while verifying them.
  const now = sample();
  async function time(source: Authenticated | undefined): Promise<Currency> {
    if (!source || now === undefined || start === undefined) return "unknown";
    try {
      const response = await assessObserverHistory(
        executable,
        "test",
        Buffer.from(pins.definition, "hex"),
        Buffer.from(pins.election, "hex"),
        observerRecencyPacket(now, observerMaxAge, observerFutureSkew, source.packet),
      );
      const verdict = Buffer.from(response).toString();
      if (verdict === '{"check":"recent"}') return "within-window";
      if (verdict === '{"check":"outside-window"}') return "outside-window";
    } catch {
      /* Still report what the authenticated history contained. */
    }
    return "unknown";
  }
  const at = await time(a);
  const bt = await time(b);
  const trusted = sample() !== undefined;
  return {
    timeCheckedAt: trusted && (at !== "unknown" || bt !== "unknown") ? (now ?? null) : null,
    first: { time: trusted ? at : "unknown", receipt: a?.receipt ?? "unknown" },
    second: { time: trusted ? bt : "unknown", receipt: b?.receipt ?? "unknown" },
    checkpoints,
    finalRecord,
  };
}
