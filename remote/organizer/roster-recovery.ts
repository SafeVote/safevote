// Rehearsal of specs/roster-recovery.qnt only. One synchronous owner stands
// for an independently current, serialized checkpoint. The caller supplies
// authenticated administrative decisions and the separately reviewed stages.
// There is no persistent authority or device dispatch in this module.
import { isDeepStrictEqual } from "node:util";
import type { EnrollmentScope } from "../format2/enrollment-proof.ts";
import {
  rosterEvidence,
  rosterPolicy,
  type RosterGrant,
  type RosterPolicy,
} from "../format2/roster-approval.ts";

export interface RosterStage {
  readonly id: string;
  readonly scope: EnrollmentScope;
  readonly policy: RosterPolicy;
}

// Immutable strings preserve the complete evidence, including the challenge
// outside the signature. Nothing returned to a caller aliases mutable bytes.
interface Claim extends RosterStage {
  readonly challenge: string;
  readonly issued: number;
  readonly claimed: number;
  readonly statement: string;
  readonly signature: string;
}

export interface RosterSnapshot {
  readonly initial: RosterPolicy;
  readonly reviews: readonly RosterStage[];
  // Ordering matters even when two paths end at the same key and roster.
  readonly path: readonly ("change" | "update" | "claim" | "bind")[];
  readonly pollDigest?: string;
  readonly serial: number;
  readonly term: number;
  readonly original: string;
  readonly successor: string | null;
  readonly issuer: string | null;
  readonly reference: string;
  readonly revision: number;
  readonly roster: string;
  readonly log: readonly Claim[];
}

// A trusted external custodian must supply an existing authenticated head,
// serialize the whole synchronous callback and commit before returning.
// A signature on an older copy cannot establish that it is still current.
export interface RosterAuthority {
  atomic<T>(work: (head: RosterSnapshot, save: (next: RosterSnapshot) => void) => T): T;
}

interface Permission {
  readonly serial: number;
}

export interface RosterRecovery {
  latest(): RosterSnapshot;
  local(): RosterSnapshot;
  hasPending(): boolean;
  change(prior: RosterSnapshot, issuer: string | null): void;
  update(prior: RosterSnapshot, revision: number, roster: string): void;
  claim(id: string, grant: RosterGrant, challenge: Uint8Array): Permission;
  bind(prior: RosterSnapshot, pollDigest: string): void;
  copy(evidence: RosterSnapshot): void;
  dispatch(permission: Permission): Claim;
  restart(): void;
  restoreLocal(): void;
}

function requireCurrent(ok: boolean): void {
  if (!ok) throw Error("roster.unavailable");
}

function stages(reference: string, reviews: readonly RosterStage[]) {
  const byId = new Map<string, RosterStage>();
  const pins = new Map<string, RosterPolicy>();
  for (const { id, scope, policy } of reviews) {
    const { definition, roll, code } = scope;
    const checked = rosterPolicy(policy);
    const pinned = pins.get(code);
    requireCurrent(
      typeof id === "string" &&
        /^[a-zA-Z0-9_-]{1,80}$/.test(id) &&
        !byId.has(id) &&
        [definition, roll, code].every((p) => typeof p === "string" && /^[a-f0-9]{64}$/.test(p)) &&
        checked.reference === reference &&
        (!pinned || isDeepStrictEqual(pinned, checked)),
    );
    pins.set(code, checked);
    byId.set(
      id,
      Object.freeze({ id, scope: Object.freeze({ definition, roll, code }), policy: checked }),
    );
  }
  return Object.freeze([...byId.values()]);
}

function current(state: RosterSnapshot, p: RosterPolicy) {
  return (
    state.issuer === p.issuer &&
    state.reference === p.reference &&
    state.revision === p.revision &&
    state.roster === p.roster
  );
}

// One withdrawal, one separately approved appointment, one final withdrawal.
// The term and both key identities survive even when the role is vacant.
function change(state: RosterSnapshot, issuer: string | null): RosterSnapshot {
  if (state.term === 1) {
    requireCurrent(
      typeof issuer === "string" && /^[a-f0-9]{64}$/.test(issuer) && issuer !== state.original,
    );
  } else {
    requireCurrent((state.term === 0 || state.term === 2) && issuer === null);
  }
  return Object.freeze({
    ...state,
    path: Object.freeze([...state.path, "change"] as const),
    term: state.term + 1,
    serial: state.serial + 1,
    issuer,
    successor: issuer ?? state.successor,
  });
}

function update(state: RosterSnapshot, revision: number, roster: string): RosterSnapshot {
  requireCurrent(
    state.pollDigest === undefined &&
      state.revision === state.initial.revision &&
      Number.isSafeInteger(revision) &&
      revision > state.revision &&
      typeof roster === "string" &&
      /^[a-f0-9]{64}$/.test(roster),
  );
  return Object.freeze({
    ...state,
    path: Object.freeze([...state.path, "update"] as const),
    serial: state.serial + 1,
    revision,
    roster,
  });
}

function reviewed(state: RosterSnapshot, id: string): RosterStage {
  const stage = state.reviews.find((s) => s.id === id);
  if (!stage) throw Error("roster.unavailable");
  return stage;
}

function append(state: RosterSnapshot, evidence: Claim): RosterSnapshot {
  const stage = reviewed(state, evidence.id);
  const { challenge, issued, claimed, statement, signature } = evidence;
  const { scope, policy } = stage;
  requireCurrent(
    state.pollDigest === undefined &&
      current(state, policy) &&
      typeof challenge === "string" &&
      /^[a-f0-9]{64}$/.test(challenge) &&
      Number.isSafeInteger(issued) &&
      issued >= 0 &&
      Number.isSafeInteger(claimed) &&
      claimed >= 0 &&
      typeof statement === "string" &&
      /^(?:[a-f0-9]{2}){1,1024}$/.test(statement) &&
      typeof signature === "string" &&
      /^[a-f0-9]{128}$/.test(signature) &&
      state.log.every(
        (c) =>
          c.scope.code !== scope.code &&
          c.challenge !== challenge &&
          c.policy.revision < policy.revision,
      ),
  );
  const claim = Object.freeze({ ...stage, challenge, issued, claimed, statement, signature });
  return Object.freeze({
    ...state,
    path: Object.freeze([...state.path, "claim"] as const),
    serial: state.serial + 1,
    log: Object.freeze([...state.log, claim]),
  });
}

// Binding permanently closes this reference to enrollment. A later key
// withdrawal must remain possible and cannot remove the binding.
function bind(state: RosterSnapshot, pollDigest: string | undefined): RosterSnapshot {
  const last = state.log.at(-1);
  if (
    !last ||
    !current(state, last.policy) ||
    state.pollDigest !== undefined ||
    typeof pollDigest !== "string" ||
    !/^[a-f0-9]{64}$/.test(pollDigest)
  )
    throw Error("roster.unavailable");
  return Object.freeze({
    ...state,
    path: Object.freeze([...state.path, "bind"] as const),
    serial: state.serial + 1,
    pollDigest,
  });
}

// Replay only a possible extension of the last independently observed state.
// This synchronous step replays the custodian's decisions. Checkpoint import
// also verifies each signature and signed window in Lean at the recorded time.
export function advanceRosterSnapshot(prior: RosterSnapshot, head: RosterSnapshot): RosterSnapshot {
  requireCurrent(
    !!head &&
      Array.isArray(head.path) &&
      head.path.length <= 7 &&
      Array.isArray(head.log) &&
      head.log.length <= 2,
  );
  let state = prior;
  for (const step of head.path.slice(prior.serial)) {
    if (step === "change") state = change(state, state.term === 1 ? head.successor : null);
    else if (step === "bind") state = bind(state, head.pollDigest);
    else if (step === "update") state = update(state, head.revision, head.roster);
    else {
      const entry = head.log[state.log.length];
      if (step !== "claim" || !entry) throw Error("roster.unavailable");
      state = append(state, entry);
    }
  }
  requireCurrent(isDeepStrictEqual(state, head));
  return state;
}

export function initialRosterSnapshot(
  original: RosterPolicy,
  reviews: readonly RosterStage[],
): RosterSnapshot {
  const policy = rosterPolicy(original);
  return Object.freeze({
    ...policy,
    initial: policy,
    reviews: stages(policy.reference, reviews),
    path: Object.freeze([]),
    original: policy.issuer,
    successor: null,
    term: 0,
    serial: 0,
    log: Object.freeze([]),
  });
}

// A fresh in-memory custodian is only for new rehearsals. A restart must use
// the original external authority and the independently pinned initial scope.
export function createRosterRecovery(
  original: RosterPolicy,
  reviews: readonly RosterStage[],
): RosterRecovery {
  let head = initialRosterSnapshot(original, reviews);
  return openRosterRecovery(original, reviews, {
    atomic(work) {
      let next = head;
      const result = work(head, (value) => {
        next = value;
      });
      head = next;
      return result;
    },
  });
}

export function openRosterRecovery(
  original: RosterPolicy,
  reviews: readonly RosterStage[],
  authority: RosterAuthority,
  prior?: RosterSnapshot,
): RosterRecovery {
  const initial = initialRosterSnapshot(original, reviews);
  // A separately retained prior can only raise the floor. It never replaces
  // a fresh read at the custodian, even on a read-only open.
  let observed = prior === undefined ? initial : advanceRosterSnapshot(initial, prior);
  let disk = initial;
  let pending: Permission | undefined;

  function atomic<T>(work: (state: RosterSnapshot, save: (next: RosterSnapshot) => void) => T): T {
    let saved: RosterSnapshot | undefined;
    const result = authority.atomic((head, save) => {
      observed = advanceRosterSnapshot(observed, head);
      return work(observed, (next) => {
        save(next);
        saved = next;
      });
    });
    if (saved) observed = saved;
    return result;
  }

  const latest = () => atomic((state) => state);
  latest();
  return {
    latest,
    local: () => disk,
    hasPending: () => pending !== undefined,
    change(before, issuer) {
      atomic((state, save) => {
        requireCurrent(isDeepStrictEqual(before, state));
        save(change(state, issuer));
      });
    },
    update(before, revision, roster) {
      atomic((state, save) => {
        requireCurrent(isDeepStrictEqual(before, state));
        save(update(state, revision, roster));
      });
    },
    claim(id, grant, challenge) {
      if (!(challenge instanceof Uint8Array) || challenge.length !== 32)
        throw Error("roster.unavailable");
      const nonce = Buffer.from(challenge).toString("hex");
      pending = atomic((state, save) => {
        requireCurrent(disk === state && !pending);
        const stage = reviewed(state, id);
        // A real Lean-verified capability is required at the original claim.
        const { statement, signature, issued, claimed } = rosterEvidence(
          grant,
          stage.policy,
          stage.scope,
        );
        const next = append(state, {
          ...stage,
          challenge: nonce,
          issued,
          claimed,
          statement: statement.toString("hex"),
          signature: signature.toString("hex"),
        });
        save(next);
        return Object.freeze({ serial: next.serial });
      });
      return pending;
    },
    bind(before, pollDigest) {
      atomic((state, save) => {
        requireCurrent(isDeepStrictEqual(before, state));
        save(bind(state, pollDigest));
      });
    },
    copy(evidence) {
      disk = atomic((state) => {
        requireCurrent(isDeepStrictEqual(evidence, state));
        return state;
      });
    },
    dispatch(permission) {
      return atomic((state) => {
        const last = state.log.at(-1);
        if (
          state.pollDigest !== undefined ||
          !pending ||
          permission !== pending ||
          !last ||
          disk !== state ||
          pending.serial !== state.serial ||
          !current(state, last.policy)
        )
          throw Error("roster.unavailable");
        pending = undefined;
        return last;
      });
    },
    restart() {
      pending = undefined;
    },
    restoreLocal() {
      disk = initial;
      pending = undefined;
    },
  };
}
