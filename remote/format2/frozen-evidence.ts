// Stopped, independently read copies for a single supervised change of writer.
// The reservation reader authenticates the acknowledged close binding, the
// primary reader checks every completed reservation and the signer custodian
// authenticates its store against the independently held latest checkpoint.
import { createHash } from "node:crypto";
import { checkCountPrefix } from "./close.ts";
import {
  closeStages,
  copyClose,
  copyClosePrimary,
  partialCounts,
  type ClosePrimary,
  type CloseState,
} from "./close-custody.ts";
import {
  copyCountSignerBinding,
  unpackCountPair,
  type CountSignerBinding,
} from "./count-signer.ts";
import { checkAuthorityEvidence } from "./count-signer-adapter.ts";
import { promotionAnchors, signerProgress, type FrozenSignerSnapshot } from "./frozen-signer.ts";
import type { CloseBinding } from "./persistence.ts";
import type { RetainedSnapshot } from "./recovery-snapshot.ts";
import { frame, verifiedWindowHead, type Head, type Pins } from "./recording.ts";
import { checkWinnerHistory, copyCustody, type CustodyState } from "./reservation-custody.ts";

export interface FrozenPrimary extends CloseBinding {
  readonly source: string;
  readonly destination: string;
  identity: string;
  digest: string;
  writer: string;
  history: Buffer;
  high: number | null;
  rows: ClosePrimary;
  slots: number;
}
export interface FrozenScope {
  binding: CountSignerBinding;
  source: string;
  destination: string;
  signerIdentity: string;
  primaryIdentity: string;
}
export interface FrozenEvidence {
  custody: CustodyState;
  ledger: CloseState;
  signer: FrozenSignerSnapshot;
  primary: FrozenPrimary;
  retained: RetainedSnapshot;
}
export type FrozenPhase =
  | "active"
  | "draining"
  | "fenced"
  | "paused"
  | "rebound"
  | "moved"
  | "promoted"
  | "activated";

function match(ok: unknown): asserts ok {
  if (!ok) throw Error("custody-mismatch");
}

function hex(value: string) {
  return typeof value === "string" && /^[0-9a-f]{64}$/.test(value);
}

function login(value: string) {
  return typeof value === "string" && /^[a-z_][a-z0-9_]{0,62}$/.test(value);
}

function hash(bytes: Buffer) {
  return createHash("sha256").update(bytes).digest("hex");
}

function sameHead(a: Head, b: Head) {
  return a.size === b.size && a.root === b.root;
}

function sameElection(binding: CountSignerBinding, value: { pins: Pins; head: Head }) {
  return (
    binding.pins.definition === value.pins.definition &&
    binding.pins.election === value.pins.election &&
    sameHead(binding.head, value.head)
  );
}

/** Identify a legal role combination. This alone cannot approve a transfer. */
export function frozenPhase(scope: FrozenScope, input: FrozenEvidence): FrozenPhase {
  const { source, destination } = scope;
  const {
    custody,
    ledger,
    primary,
    signer: { state },
  } = input;
  match(login(source) && login(destination) && source !== destination);
  match(primary.source === source && primary.destination === destination);
  match(
    custody.freeze === "frozen" && custody.pending === null && typeof custody.fenced === "boolean",
  );
  const promoted = state.generation === 1;
  if (promoted) match(state.writer === destination && state.gate === "active");
  else match(state.writer === source && state.generation === 0);
  if (custody.writer === destination) {
    match(
      !custody.fenced &&
        custody.retired.length === 1 &&
        custody.retired[0] === source &&
        ledger.writer === destination &&
        primary.writer === destination &&
        promoted,
    );
    return "activated";
  }
  match(custody.writer === source && custody.retired.length === 0);
  if (!custody.fenced) {
    match(
      !promoted &&
        ledger.writer === source &&
        primary.writer === source &&
        (state.gate === "active" || state.gate === "draining" || state.gate === "fenced"),
    );
    return state.gate;
  }
  match(promoted || state.gate === "fenced");
  if (primary.writer === destination) {
    match(ledger.writer === destination);
    return promoted ? "promoted" : "moved";
  }
  match(
    !promoted &&
      primary.writer === source &&
      (ledger.writer === source || ledger.writer === destination),
  );
  return ledger.writer === source ? "paused" : "rebound";
}

function inspect(scope: FrozenScope, input: FrozenEvidence) {
  frozenPhase(scope, input);
  const { source, destination, primaryIdentity, signerIdentity } = scope;
  const binding = copyCountSignerBinding(scope.binding);
  const { signer, primary, retained } = input;
  const custody = copyCustody(input.custody);
  const ledger = copyClose(input.ledger);
  match(
    hex(primaryIdentity) &&
      primary.identity === primaryIdentity &&
      hex(primary.digest) &&
      hex(signerIdentity) &&
      signer.anchor.identity === signerIdentity &&
      sameElection(binding, primary) &&
      sameElection(binding, ledger) &&
      sameElection(binding, custody) &&
      primary.id === binding.closeId &&
      primary.reservationId === binding.reservationId &&
      primary.historyDigest === binding.historyDigest &&
      JSON.stringify(copyCountSignerBinding(signer.binding)) === JSON.stringify(binding),
  );

  const { history, high } = primary;
  match(
    Buffer.isBuffer(history) &&
      history.length > 0 &&
      history.length <= 16 * 1024 * 1024 &&
      hash(history) === binding.historyDigest &&
      typeof retained.frozen === "boolean" &&
      retained.frozen &&
      sameHead(binding.head, retained) &&
      Buffer.isBuffer(retained.history) &&
      history.equals(retained.history) &&
      high === retained.high &&
      (high === null || (Number.isSafeInteger(high) && high >= 0)),
  );

  checkWinnerHistory(custody, binding.historyDigest);
  const rows = copyClosePrimary(primary.rows);
  const counts = ledger.counts;
  match(counts && partialCounts(ledger));
  const stages = closeStages.map((stage) => {
    const slot = ledger[stage];
    const row = rows[stage];
    if (stage === "counts" || stage === "count-witness") {
      match(row === null);
      return null;
    }
    match(
      slot?.acknowledged &&
        slot.response &&
        row &&
        slot.request.equals(row.request) &&
        slot.response.equals(row.response),
    );
    return [stage, hash(slot.request), hash(slot.response)];
  });

  // The signer must confirm exactly the saved rows. Its request binds all
  // statements, including the ones the successor will still need to sign.
  const total = signerProgress(signer, counts.request, ledger.countPrefix);
  const { before, after } = promotionAnchors(signer, source, destination);
  // The approved bytes remain fixed while role markers and checkpoint
  // revisions advance. Normalize only the precisely checked transitions.
  const originalSerial = custody.serial - Number(custody.fenced) - 2 * custody.retired.length;
  const { winner } = custody;
  // Each completed admission spent one reserve/ack pair. Freeze spent
  // another pair. A shorter restored chain can have the same signed tip.
  match(
    Number.isSafeInteger(primary.slots) &&
      primary.slots >= 0 &&
      primary.slots < binding.head.size &&
      originalSerial === 2 * (primary.slots + 1),
  );
  const digest = createHash("sha256")
    .update("SafeVote/frozen-count-handoff/1\0")
    .update(
      JSON.stringify([
        binding,
        source,
        destination,
        originalSerial,
        primaryIdentity,
        primary.digest,
        high,
        stages,
        hash(counts.request),
        ledger.countPrefix.map(hash),
        signerIdentity,
        before.revision,
        before.digest,
        after.revision,
        after.digest,
        ...(winner ? [[winner.beforeDigest, hash(winner.note), winner.historyDigest]] : []),
      ]),
    )
    .digest("hex");
  return { digest, binding, ledger, high, history, total };
}

/** Recheck fresh copies against the exact digest already verified in Lean. */
export function frozenEvidenceDigest(scope: FrozenScope, input: FrozenEvidence): string {
  return inspect(scope, input).digest;
}

/** Verify stopped evidence before approval. No signing callbacks are available.
 * All buffers used after the first await belong to this verification. */
export async function verifyFrozenEvidence(
  scope: FrozenScope,
  input: FrozenEvidence,
): Promise<string> {
  const { digest, binding, ledger, high, history, total } = inspect(scope, input);
  const saved = Buffer.from(history);
  const head = await verifiedWindowHead(binding.pins, saved);
  match(
    sameHead(binding.head, head) &&
      (head.window === null ? high === null : high !== null && high >= head.window.closes),
  );
  const { closed, statements } = await checkAuthorityEvidence(binding, ledger, saved);
  match(statements.length === total);
  const checked = await checkCountPrefix(
    binding.pins,
    closed,
    ledger.countPrefix.map(unpackCountPair),
  );
  const expected = statements
    .slice(0, ledger.countPrefix.length)
    .map((statement) => frame(statement));
  match(checked.equals(Buffer.concat(expected)));
  return digest;
}
