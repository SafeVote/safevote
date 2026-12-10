// One recording policy for local SQLite and hosted PostgreSQL. Database
// transactions contain storage operations only. A proposal and its signed
// evidence are checked in Lean outside the lock and bound to the same bytes.
import { finalize as finalizeElection, type Journal } from "./finalize.ts";
import type { Operators, Guardians, Outcome } from "./operator.ts";
import type { Persistence, Slot, Snapshot } from "./persistence.ts";
import {
  checkRecording,
  checkReissue,
  proposeReissue,
  type Reissued,
  propose,
  verifyAdmissionPrefix,
  verifyHead,
  type Pins,
  type Head,
  type Recording,
} from "./recording.ts";

export type Witness = (checkpoint: Buffer) => Promise<Uint8Array>;
type VerifiedSnapshot = Head & { history: Buffer };
export interface PollState {
  head: VerifiedSnapshot;
  frozen: boolean;
  replacement?: { before: VerifiedSnapshot; result: Reissued };
}
export interface RecordingStore {
  /** Recover the supervised poll's single approved replacement and any pending slot. */
  recoverPoll(
    initial: Uint8Array,
    body: Uint8Array,
    credential: Uint8Array,
    witness: Witness,
    retained?: Head & { frozen: boolean },
  ): Promise<PollState>;
  head(): Promise<Head & { history: Buffer }>;
  state(): Promise<VerifiedSnapshot & { frozen: boolean }>;
  /** Stop new reservations at the exact verified head, even after restart. */
  freeze(expected: Head): Promise<Head & { history: Buffer }>;
  finalize(expected: Head, ops: Operators, guardians: Guardians | "rehearsal"): Promise<Outcome>;
  record(expected: Head, submission: Uint8Array, witness: Witness): Promise<Recording>;
  reissue(
    expected: Head,
    body: Uint8Array,
    credential: Uint8Array,
    witness: Witness,
  ): Promise<Reissued>;
  resume(witness: Witness): Promise<Recording | Reissued | undefined>;
  close(): void;
}
function same(a: Head, b: Head): boolean {
  return a.size === b.size && a.root === b.root;
}

function sameSnapshot(a: Snapshot, b: Snapshot): boolean {
  return same(a, b) && Buffer.from(a.history).equals(b.history);
}
function journalFor(db: Persistence, frozen: Head): Journal {
  async function access(stage: string, request: Buffer, response?: Buffer) {
    const max = 16 * 1024 * 1024;
    if (
      !request.length ||
      request.length > max + 1024 ||
      (response && (!response.length || response.length > max))
    )
      throw Error("limits.exceeded");
    const key = Buffer.from(request);
    const value = response && Buffer.from(response);
    return db.atomic(async (tx) => {
      const head = await tx.frozen();
      if (!head || !same(head, frozen)) throw Error("damaged-history");
      const prior = await tx.journal(stage);
      if (prior) {
        if (!key.equals(prior.request)) throw Error("journal-conflict");
        return Buffer.from(prior.response);
      }
      if (value) await tx.save(stage, key, value);
      return value;
    });
  }
  return {
    read: (stage, request) => access(stage, request),
    async save(stage, request, response) {
      const winner = await access(stage, request, response);
      if (!winner) throw Error("damaged-history");
      return winner;
    },
  };
}
export function recordingStore(trusted: Pins, db: Persistence): RecordingStore {
  const pins = { ...trusted };
  async function readState() {
    const { row: latest, frozen } = await db.atomic(async (tx) => {
      const row = await tx.latest();
      const stop = await tx.frozen();
      if (stop && (!same(stop, row) || (await tx.pending()))) throw Error("damaged-history");
      return { row, frozen: !!stop };
    });
    const history = Buffer.from(latest.history);
    const checked = await verifyHead(pins, history);
    if (!same(checked, latest)) throw Error("damaged-history");
    return { ...checked, history, frozen };
  }
  async function head() {
    const { size, root, history } = await readState();
    return { size, root, history };
  }
  // Verify outside the write transaction. The same lock protects the
  // head comparison, reservation check and permanent freeze.
  async function freeze(expected: Head) {
    const target = { size: expected.size, root: expected.root };
    const checked = await head();
    if (!same(checked, target)) throw Error("stale-head");
    return db.atomic(async (tx) => {
      const row = await tx.latest();
      if (!same(row, checked) || !checked.history.equals(row.history)) throw Error("stale-head");
      if (await tx.pending()) throw Error("recording-pending");
      const prior = await tx.frozen();
      if (prior) {
        if (!same(prior, checked)) throw Error("damaged-history");
      } else await tx.freeze(checked);
      return checked;
    });
  }
  // Empty credential denotes a ballot. A reissue is identified by both
  // its signed body and its nonempty credential. Both compete for one slot.
  function validate(history: Buffer, payload: Buffer, credential: Buffer, note: Buffer) {
    return credential.length
      ? checkReissue(pins, history, payload, credential, note)
      : checkRecording(pins, history, payload, note);
  }
  // Re-check the original signed extension even after later appends. An
  // identical retry returns the first witnessed bytes, never a new signature.
  async function replay(row: Slot): Promise<Recording | Reissued> {
    const { before, after } = await db.atomic(async (tx) => ({
      before: await tx.at(row.position),
      after: await tx.at(row.position + 1),
    }));
    if (!before || !after || !row.note) throw Error("damaged-history");
    const result = await validate(
      Buffer.from(before.history),
      Buffer.from(row.payload),
      Buffer.from(row.credential),
      Buffer.from(row.note),
    );
    if (
      result.position !== row.position ||
      result.root !== after.root ||
      !result.history.equals(after.history)
    )
      throw Error("damaged-history");
    return result;
  }
  async function append(
    expected: Head,
    payload: Buffer,
    credential: Buffer,
    witness: Witness,
  ): Promise<Recording | Reissued> {
    // Read the receipt, freeze and head in one snapshot. A commit between
    // separate reads could make an exact retry look like a stale proposal.
    const target = { size: expected.size, root: expected.root };
    const snapshot = await db.atomic(async (tx) => {
      const prior = await tx.existing(payload, credential);
      if (prior?.note) return prior;
      if (await tx.frozen()) throw Error("recording-frozen");
      const row = await tx.latest();
      if (!same(target, row)) throw Error("stale-head");
      return row;
    });
    if ("payload" in snapshot) return replay(snapshot);
    const before = snapshot;
    const history = Buffer.from(before.history);
    const proposal = credential.length
      ? await proposeReissue(pins, history, payload, credential)
      : await propose(pins, history, payload);
    if (proposal.position !== before.size || proposal.root !== before.root)
      throw Error("damaged-history");
    const saved = await db.atomic(async (tx) => {
      const previous = await tx.existing(payload, credential);
      if (previous?.note) return previous;
      if (await tx.frozen()) throw Error("recording-frozen");
      if (!sameSnapshot(before, await tx.latest())) throw Error("stale-head");
      if (previous) {
        if (previous.position !== before.size) throw Error("damaged-history");
      } else {
        if (await tx.pending()) throw Error("recording-pending");
        await tx.reserve(before.size, payload, credential);
      }
      return undefined;
    });
    if (saved) return replay(saved);
    const signed = await witness(Buffer.from(proposal.checkpoint));
    if (signed.byteLength > 1024 * 1024) throw Error("limits.exceeded");
    const note = Buffer.from(signed);
    const result = await validate(history, payload, credential, note);
    const matches =
      "tracker" in result
        ? "tracker" in proposal &&
          result.tracker === proposal.tracker &&
          result.revision === proposal.revision
        : "handle" in proposal &&
          result.handle === proposal.handle &&
          result.effect === proposal.effect &&
          result.oldCredential === proposal.oldCredential &&
          result.newCredential === proposal.newCredential;
    if (result.position !== before.size || !matches) throw Error("verifier-failure");
    const winner = await db.atomic(async (tx) => {
      const row = await tx.existing(payload, credential);
      if (!row || row.position !== before.size) throw Error("damaged-history");
      if (row.note) return row;
      if (!sameSnapshot(before, await tx.latest())) throw Error("stale-head");
      if (await tx.frozen()) throw Error("recording-frozen");
      await tx.commit(before.size, payload, credential, note, {
        size: before.size + 1,
        root: result.root,
        history: result.history,
      });
      return undefined;
    });
    return winner ? replay(winner) : result;
  }
  async function recoverPoll(
    initial: Uint8Array,
    body: Uint8Array,
    credential: Uint8Array,
    witness: Witness,
    retained?: Head & { frozen: boolean },
  ): Promise<PollState> {
    if (
      !initial.length ||
      initial.length > 16 * 1024 * 1024 ||
      !body.length ||
      body.length > 1048576 ||
      !credential.length ||
      credential.length > 1048576
    )
      throw Error("limits.exceeded");
    const boundary = retained && { ...retained };
    const opening = Buffer.from(initial);
    const change = Buffer.from(body);
    const key = Buffer.from(credential);

    // Read one snapshot before any signer runs. After resuming a reservation,
    // take a new snapshot to verify the winner, including a concurrent commit.
    for (const canResume of [true, false]) {
      const { first, latest, frozen, pending, slot } = await db.atomic(async (tx) => ({
        first: await tx.first(),
        latest: await tx.latest(),
        frozen: await tx.frozen(),
        pending: await tx.pending(),
        slot: await tx.existing(change, key),
      }));
      if (!opening.equals(first.history)) throw Error("wrong-opening");
      if (canResume && boundary && (!same(boundary, latest) || (boundary.frozen && !frozen)))
        throw Error("stale-head");
      const history = Buffer.from(latest.history);
      const checked = await verifyAdmissionPrefix(pins, opening, history);
      if (
        !same(first, checked.prior) ||
        !same(latest, checked) ||
        (frozen && (!same(frozen, latest) || pending))
      )
        throw Error("damaged-history");
      const state: PollState = {
        head: { size: checked.size, root: checked.root, history },
        frozen: !!frozen,
      };
      if (checked.replacements - checked.priorReplacements !== (slot?.note ? 1 : 0))
        throw Error("unexpected-replacement");
      if (slot?.note) {
        const prior = await db.atomic((tx) => tx.at(slot.position));
        if (!prior || slot.position < first.size || slot.position >= latest.size)
          throw Error("damaged-history");
        const before = { size: prior.size, root: prior.root, history: Buffer.from(prior.history) };
        const result = await replay(slot);
        if (!("handle" in result)) throw Error("damaged-history");
        // A valid signature on a different branch is insufficient. The
        // replacement itself must be on the history being restored.
        const link = await verifyAdmissionPrefix(pins, result.history, history);
        if (
          before.size !== slot.position ||
          result.position !== slot.position ||
          link.prior.size !== slot.position + 1 ||
          link.prior.root !== result.root ||
          !same(await verifyHead(pins, before.history), before)
        )
          throw Error("damaged-history");
        state.replacement = { before, result };
      }
      if (pending) {
        if (!canResume || pending.position !== latest.size) throw Error("recording-pending");
        const payload = Buffer.from(pending.payload);
        const cred = Buffer.from(pending.credential);
        if (cred.length && (!payload.equals(change) || !cred.equals(key) || state.replacement))
          throw Error("unexpected-replacement");
        await append(latest, payload, cred, witness);
        continue;
      }
      // A writer may have moved the boundary while Lean was checking it.
      await db.atomic(async (tx) => {
        const stop = await tx.frozen();
        if (
          !sameSnapshot(latest, await tx.latest()) ||
          (await tx.pending()) ||
          (stop ? !frozen || !same(stop, frozen) : frozen)
        )
          throw Error("stale-head");
      });
      return state;
    }
    throw Error("recording-pending");
  }
  return {
    recoverPoll,
    state: readState,
    head,
    freeze,
    async finalize(expected, ops, guardians) {
      const { voting, canvass, count, witness } = ops;
      if (![voting, canvass, count, witness].every((f) => typeof f === "function"))
        throw Error("invalid-operators");
      if (guardians !== "rehearsal" && typeof guardians !== "function")
        throw Error("invalid-guardians");
      const frozen = await freeze(expected);
      return finalizeElection(
        pins,
        frozen,
        { voting, canvass, count, witness },
        journalFor(db, frozen),
        guardians,
      );
    },
    async record(expected, submission, witness) {
      if (submission.byteLength > 16 * 1024 * 1024) throw Error("limits.exceeded");
      const result = await append(expected, Buffer.from(submission), Buffer.alloc(0), witness);
      if (!("tracker" in result)) throw Error("verifier-failure");
      return result;
    },
    async reissue(expected, body, credential, witness) {
      if (
        !body.length ||
        !credential.length ||
        body.length > 1048576 ||
        credential.length > 1048576
      )
        throw Error("limits.exceeded");
      const result = await append(expected, Buffer.from(body), Buffer.from(credential), witness);
      if (!("handle" in result)) throw Error("verifier-failure");
      return result;
    },
    async resume(witness) {
      const row = await db.atomic((tx) => tx.pending());
      if (!row) return undefined;
      const before = await db.atomic((tx) => tx.at(row.position));
      if (!before) throw Error("damaged-history");
      return append(before, Buffer.from(row.payload), Buffer.from(row.credential), witness);
    },
    close: () => db.close(),
  };
}
