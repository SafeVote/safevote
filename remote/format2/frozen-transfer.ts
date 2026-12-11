// Supervisor-only rehearsal. The supervisor stops both writers, authenticates
// the destination and obtains the original stores from their custodians.
// The voter and recorder processes never receive these administrative ports.
import { copyCountSignerBinding } from "./count-signer.ts";
import type { FrozenCountCustody } from "./frozen-count-custody.ts";
import type { FrozenDecision } from "./frozen-decision.ts";
import {
  frozenEvidenceDigest,
  frozenPhase,
  verifyFrozenEvidence,
  type FrozenEvidence,
  type FrozenPhase,
  type FrozenPrimary,
  type FrozenScope,
} from "./frozen-evidence.ts";
import type { FrozenSigner } from "./frozen-signer.ts";
import type { RetainedSnapshot } from "./recovery-snapshot.ts";

export interface FrozenPorts {
  custody: FrozenCountCustody;
  signer: FrozenSigner;
  primary: {
    read(): Promise<FrozenPrimary>;
    move(expected: FrozenPrimary, beforeMove: () => void): Promise<void>;
  };
  retained(): Promise<RetainedSnapshot>;
  decision: FrozenDecision;
}

function match(ok: boolean): asserts ok {
  if (!ok) throw Error("custody-mismatch");
}

export async function transferFrozenCount(input: FrozenScope, ports: FrozenPorts): Promise<void> {
  const scope = Object.freeze({ ...input, binding: copyCountSignerBinding(input.binding) });
  const { custody, signer, primary, decision } = ports;
  async function read(): Promise<FrozenEvidence> {
    const [database, retained] = await Promise.all([primary.read(), ports.retained()]);
    const { custody: authority, ledger } = custody.snapshot(scope);
    return { primary: database, retained, custody: authority, ledger, signer: signer.snapshot() };
  }

  // Replay the close, guardian statements and signed rows in Lean without a
  // lock. A retry repeats this replay. Within one call the digest pins every
  // verified byte, including the expected signer anchors on both sides.
  const original = await read();
  const expected = await verifyFrozenEvidence(scope, original);
  let phase = frozenPhase(scope, original);
  function requireDecision() {
    match(decision.read() === expected);
  }
  function requireUndecided() {
    match(decision.read() === null);
  }

  async function checkedRead(expectedPhase: FrozenPhase) {
    const state = await read();
    match(
      frozenPhase(scope, state) === expectedPhase &&
        frozenEvidenceDigest(scope, state) === expected,
    );
    return state;
  }

  async function advance(
    state: FrozenEvidence,
    current: Exclude<FrozenPhase, "activated">,
  ): Promise<FrozenPhase> {
    switch (current) {
      case "active":
        requireUndecided();
        signer.fence(state.signer);
        return "draining";
      case "draining":
        requireUndecided();
        signer.acknowledgeFence(state.signer);
        return "fenced";
      case "fenced":
        custody.change(state, "fence", requireUndecided, scope);
        return "paused";
      case "paused":
        // Only a stopped, reconciled source may create a new authorization.
        // A lost reply repeats this exact decision, including both writers.
        decision.authorize(expected);
        requireDecision();
        // Approval is a durable step of its own. Reconcile every stopped
        // copy again before changing which writer owns the journal.
        custody.change(await checkedRead("paused"), "rebind", requireDecision, scope);
        return "rebound";
      case "rebound":
        requireDecision();
        await primary.move(state.primary, requireDecision);
        return "moved";
      case "moved":
        requireDecision();
        signer.promote(state.signer, scope.destination, requireDecision);
        return "promoted";
      case "promoted":
        requireDecision();
        custody.change(state, "activate", requireDecision, scope);
        return "activated";
      default:
        throw Error("custody-mismatch");
    }
  }

  for (;;) {
    // The durable copies determine where a new invocation resumes. A racing
    // change during this invocation must be reconciled from the beginning.
    const state = await checkedRead(phase);
    if (phase === "activated") {
      requireDecision();
      return;
    }
    phase = await advance(state, phase);
  }
}
