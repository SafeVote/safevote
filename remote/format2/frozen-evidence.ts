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
import { sameAnchor, type SignerAnchor } from "./count-signer-checkpoint.ts";
import { checkAuthorityEvidence } from "./count-signer-adapter.ts";
import { promotionAnchors, signerProgress, type FrozenSignerSnapshot } from "./frozen-signer.ts";
import type { CloseBinding } from "./persistence.ts";
import type { RetainedSnapshot } from "./recovery-snapshot.ts";
import {
  frame,
  verifiedWindowHead,
  verifyAdmissionPrefix,
  type Head,
  type Pins,
} from "./recording.ts";
import {
  checkWinnerHistory,
  completed,
  copyCustody,
  type CustodyState,
} from "./reservation-custody.ts";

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

function inspectRetained(
  scope: Pick<FrozenScope, "binding" | "signerIdentity">,
  input: Omit<FrozenEvidence, "primary">,
) {
  const binding = copyCountSignerBinding(scope.binding);
  const { signer, retained } = input;
  const custody = copyCustody(input.custody);
  const ledger = copyClose(input.ledger);
  match(
    hex(scope.signerIdentity) &&
      signer.anchor.identity === scope.signerIdentity &&
      sameElection(binding, ledger) &&
      sameElection(binding, custody) &&
      JSON.stringify(copyCountSignerBinding(signer.binding)) === JSON.stringify(binding),
  );
  const { history, high } = retained;
  match(
    typeof retained.frozen === "boolean" &&
      retained.frozen &&
      sameHead(binding.head, retained) &&
      Buffer.isBuffer(history) &&
      history.length > 0 &&
      history.length <= 16 * 1024 * 1024 &&
      hash(history) === binding.historyDigest &&
      (high === null || (Number.isSafeInteger(high) && high >= 0)),
  );
  checkWinnerHistory(custody, binding.historyDigest);
  const counts = ledger.counts;
  match(counts && partialCounts(ledger));
  // The signer must confirm exactly the saved rows. Its request binds all
  // statements, including the ones the successor will still need to sign.
  const total = signerProgress(signer, counts.request, ledger.countPrefix);
  return { binding, custody, ledger, counts, high, history, total };
}

function inspect(scope: FrozenScope, input: FrozenEvidence) {
  frozenPhase(scope, input);
  const { source, destination, primaryIdentity, signerIdentity } = scope;
  const { signer, primary } = input;
  const checked = inspectRetained(scope, input);
  const { binding, custody, ledger, counts, high, history } = checked;
  match(
    hex(primaryIdentity) &&
      primary.identity === primaryIdentity &&
      hex(primary.digest) &&
      sameElection(binding, primary) &&
      primary.id === binding.closeId &&
      primary.reservationId === binding.reservationId &&
      primary.historyDigest === binding.historyDigest &&
      Buffer.isBuffer(primary.history) &&
      history.equals(primary.history) &&
      high === primary.high,
  );
  const rows = copyClosePrimary(primary.rows);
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
  return { digest, checked };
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
  const { digest, checked } = inspect(scope, input);
  await replay(checked);
  return digest;
}

async function replay(input: ReturnType<typeof inspectRetained>) {
  const { binding, ledger, high, history, total } = input;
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
  return saved;
}

/** Read-only triage after primary loss. Use the provisioned opening, pinned
 * signer identity and independently held latest checkpoint. No primary,
 * authorization digest, signing operation or transfer capability is involved. */
export async function verifyRetainedCount(
  scope: Pick<FrozenScope, "source" | "binding" | "signerIdentity">,
  checkpoint: SignerAnchor | null,
  input: Omit<FrozenEvidence, "primary"> & { opening: Buffer },
): Promise<{ confirmed: number; total: number; authority: "unknown" }> {
  const { source } = scope;
  const { signer, opening } = input;
  match(checkpoint && sameAnchor(checkpoint, signer.anchor));
  const checked = inspectRetained(scope, input);
  const { custody, ledger, binding, total } = checked;
  match(
    custody.writer === source &&
      custody.fenced &&
      custody.retired.length === 0 &&
      custody.freeze === "frozen" &&
      custody.pending === null &&
      ledger.writer === source &&
      signer.state.writer === source &&
      signer.state.generation === 0 &&
      signer.state.gate === "fenced",
  );
  match(Buffer.isBuffer(opening) && opening.length > 0 && opening.length <= 16 * 1024 * 1024);
  const initial = Buffer.from(opening);
  const saved = await replay(checked);
  const admitted = completed(custody);
  if (admitted === 0) match(initial.equals(saved));
  else {
    const link = await verifyAdmissionPrefix(binding.pins, initial, saved);
    match(sameHead(binding.head, link) && link.size - link.prior.size === admitted);
  }
  return { confirmed: ledger.countPrefix.length, total, authority: "unknown" };
}
