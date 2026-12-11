// Supervisor capability for one provisioned signer and its independently
// protected checkpoint. Never export these operations over the writer pipe.
import { isDeepStrictEqual } from "node:util";
import {
  checkSignerPrefix,
  signerGate,
  type CountSignerBinding,
  type CountSignerState,
  type CountSignerStore,
} from "./count-signer.ts";
import { mismatch, sameAnchor, type SignerAnchor } from "./count-signer-checkpoint.ts";
import { signerAnchor } from "./count-signer-store.ts";

export interface FrozenSignerSnapshot {
  readonly binding: CountSignerBinding;
  readonly anchor: SignerAnchor;
  readonly state: CountSignerState;
}

export interface FrozenSigner {
  snapshot(): FrozenSignerSnapshot;
  fence(prior: FrozenSignerSnapshot): FrozenSignerSnapshot;
  acknowledgeFence(prior: FrozenSignerSnapshot): FrozenSignerSnapshot;
  promote(
    prior: FrozenSignerSnapshot,
    nextWriter: string,
    authorize: () => void,
  ): FrozenSignerSnapshot;
}

function confirmed({ binding, anchor, state }: FrozenSignerSnapshot) {
  const { ack, slots } = state;
  if (
    !ack ||
    ack === "unknown" ||
    ack.compacted ||
    !slots.length ||
    slots.length !== ack.count ||
    !sameAnchor(anchor, signerAnchor(anchor.identity, anchor.revision, binding, state))
  )
    mismatch();
}

export function signerProgress(
  snapshot: FrozenSignerSnapshot,
  request: Buffer,
  pairs: readonly Buffer[],
): number {
  confirmed(snapshot);
  return checkSignerPrefix(snapshot.binding, snapshot.state, request, pairs);
}

/** Each real gate change advances one revision. Normalize an interrupted
 * handoff to its exact fenced and promoted checkpoints, preserving all slots. */
export function promotionAnchors(
  snapshot: FrozenSignerSnapshot,
  source: string,
  target: string,
): { before: SignerAnchor; after: SignerAnchor } {
  confirmed(snapshot);
  const { binding, anchor, state } = snapshot;
  const promoted = state.generation === 1;
  if (promoted ? state.writer !== target || state.gate !== "active" : state.writer !== source)
    mismatch();
  const revision =
    anchor.revision +
    (promoted ? -1 : state.gate === "active" ? 2 : state.gate === "draining" ? 1 : 0);
  const fenced: CountSignerState = { ...state, writer: source, generation: 0, gate: "fenced" };
  const next = signerGate(fenced, { promote: target });
  return {
    before: signerAnchor(anchor.identity, revision, binding, fenced),
    after: signerAnchor(anchor.identity, revision + 1, binding, next),
  };
}

/** identity comes from independent provisioning, never from a proposed
 * replacement store. A lost reply requires rereading and checking the result. */
export function frozenSigner(store: CountSignerStore, identity: string): FrozenSigner {
  function snapshot() {
    return store.atomic((state, _save, anchor) => {
      if (anchor.identity !== identity) mismatch();
      return { binding: store.binding, anchor, state };
    });
  }

  function change(
    prior: FrozenSignerSnapshot,
    action: "fence" | "acknowledge" | { promote: string; authorize: () => void },
  ) {
    return store.atomic((state, save, anchor) => {
      if (
        anchor.identity !== identity ||
        state.generation !== 0 ||
        !sameAnchor(prior.anchor, anchor) ||
        !isDeepStrictEqual(prior.binding, store.binding) ||
        !isDeepStrictEqual(prior.state, state)
      )
        mismatch();
      const next = signerGate(state, action);
      if (next === state) mismatch();
      if (typeof action === "object") {
        confirmed({ binding: store.binding, state, anchor });
        if (typeof action.authorize !== "function" || action.authorize() !== undefined) mismatch();
      }
      save(next);
      return {
        binding: store.binding,
        state: next,
        anchor: signerAnchor(identity, anchor.revision + 1, store.binding, next),
      };
    });
  }
  return {
    snapshot,
    fence: (prior) => change(prior, "fence"),
    acknowledgeFence: (prior) => change(prior, "acknowledge"),
    promote: (prior, nextWriter, authorize) => change(prior, { promote: nextWriter, authorize }),
  };
}
