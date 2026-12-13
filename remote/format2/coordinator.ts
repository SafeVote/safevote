// One recording policy for local SQLite and hosted PostgreSQL. Database
// transactions check the clock and persist its high-water mark. Proposals and signed
// evidence are checked in Lean outside the lock and bound to the same bytes.
import {
  frozenReader,
  recorderClose,
  type RecorderClose,
  type RecoveryRead,
} from "./recorder-close.ts";
import {
  requireAdmissionWitness,
  custodyDispatch,
  type CustodyBinding,
  type CustodyDispatch,
} from "./custody-dispatch.ts";
import { finalize as finalizeElection, type Journal } from "./finalize.ts";
import type { Operators, Guardians, Outcome } from "./operator.ts";
import type { Persistence, RetainClock, Slot, Snapshot, Transaction } from "./persistence.ts";
import type { PrefixStore } from "./prefix.ts";
import { custodyRetention, type CustodyRetention } from "./retained-store.ts";
import {
  checkReserved,
  activeHead,
  type ActiveSchedule,
  schedulePayload,
  isSchedulePayload,
  locateRecording,
  locateOpenRecording,
  proposeOpenRecording,
  checkOpenRecording,
  verifyOpenStoreHead,
  verifyOpenAdmissionPrefix,
  propose,
  proposeReserved,
  type Scheduled,
  type ScheduleProposal,
  type Reissued,
  type Proposal,
  type ReissueProposal,
  withRecordingAttempt,
  verifyAdmissionPrefix,
  verifiedWindowHead,
  type Pins,
  type Head,
  type Recording,
} from "./recording.ts";

export interface Witness {
  (checkpoint: Buffer): Promise<Uint8Array>;
  /** Optional independent prefix check. Never send a ballot or grant a key
   * here. Only the scoped witness can use this attempt after reservation. */
  prepareBallot?(history: Buffer): {
    readonly ready: Promise<void>;
    active(): void;
    readonly witness: Witness;
    close(): Promise<void>;
  };
}
type Admission = Recording | Reissued | Scheduled;
type VerifiedSnapshot = Head & { history: Buffer };
export interface PollState {
  head: VerifiedSnapshot;
  frozen: boolean;
  replacement?: { before: VerifiedSnapshot; result: Reissued };
}
export interface RecordingStore extends CustodyRetention, Partial<RecorderClose> {
  /** Return a view that checks the independent clock inside every transaction. */
  withClock(retain: RetainClock): RecordingStore;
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
  /** Install the first cited closing extension at the exact retained predecessor. */
  installSchedule?(
    this: void,
    expected: Head,
    body: Uint8Array,
    definition: Uint8Array,
    witness: Witness,
  ): Promise<Scheduled>;
  resume(witness: Witness): Promise<Recording | Reissued | undefined>;
  close(): void;
}
export type OpenRecordingStore = Pick<
  RecordingStore,
  "head" | "state" | "record" | "resume" | "freeze" | "close"
>;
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
export function recordingStore(
  trusted: Pins,
  db: Persistence,
  scheduled: boolean,
  custody?: CustodyBinding,
  installed?: ActiveSchedule,
): RecordingStore {
  const pins = { ...trusted };
  const dispatch = custody === undefined ? undefined : custodyDispatch(pins, custody, installed);
  return openView(
    pins,
    db,
    scheduled ? "scheduled" : "manual",
    undefined,
    dispatch,
    undefined,
    undefined,
    installed,
  );
}

/** Persistent manual open-tally intake. Only ballot admission and freeze are available. */
export function openTallyRecorder(pins: Pins, primary: Persistence): OpenRecordingStore {
  const view = openView(pins, primary, "open");
  return Object.freeze({
    head: view.head.bind(view),
    state: view.state.bind(view),
    record: view.record.bind(view),
    resume: view.resume.bind(view),
    freeze: view.freeze.bind(view),
    close: view.close.bind(view),
  });
}

function openView(
  trusted: Pins,
  primary: Persistence,
  profile: "manual" | "scheduled" | "open",
  retainClock?: RetainClock,
  custody?: CustodyDispatch,
  prefix?: PrefixStore,
  checkRetained?: (expected: Head) => Promise<VerifiedSnapshot>,
  installed?: ActiveSchedule,
): RecordingStore {
  const scheduled = profile === "scheduled";
  const open = profile === "open";
  const checkHead = open ? verifyOpenStoreHead : verifiedWindowHead;
  const locate = open ? locateOpenRecording : locateRecording;
  const proposeBallot = open ? proposeOpenRecording : propose;
  const verifyLink = open ? verifyOpenAdmissionPrefix : verifyAdmissionPrefix;
  if (installed && prefix) {
    if (!prefix.pinInstallation) throw Error("stale-prefix");
    prefix.pinInstallation(installed);
  }
  const clocked: Persistence = retainClock
    ? {
        atomic: (fn) => primary.atomic(fn, retainClock),
        close: () => primary.close(),
      }
    : primary;
  const clockReady = !scheduled || !!retainClock;
  const guarded = custody ? custody.protect(clocked, clockReady) : clocked;
  const db: Persistence = installed
    ? {
        atomic: async (fn) => {
          if (!prefix) throw Error("stale-prefix");
          await prefix.state();
          return guarded.atomic(fn);
        },
        close: () => guarded.close(),
      }
    : guarded;
  const pins = { ...trusted };
  // Keep one private snapshot so a proposal following head() need not
  // authenticate the same schedule twice. A different history, including
  // one restored under the same pins, must pass the amendment policy.
  let verified: VerifiedSnapshot | undefined;
  async function checkedHistory(row: Snapshot): Promise<Buffer> {
    const history = Buffer.from(row.history);
    if (!verified || !verified.history.equals(history)) {
      const { size, root } = installed
        ? await activeHead(pins, installed, history)
        : await checkHead(pins, history);
      verified = { size, root, history: Buffer.from(history) };
    }
    if (!same(verified, row)) throw Error("damaged-history");
    return history;
  }
  async function readState() {
    if (custody && !clockReady) throw Error("custody-unsupported");
    if (installed) {
      if (!prefix) throw Error("stale-prefix");
      await prefix.state();
    }
    const { row: latest, frozen } = custody
      ? await custody.inspect(clocked, prefix)
      : await db.atomic(async (tx) => {
          const row = await tx.latest();
          const stop = await tx.frozen();
          if (stop && (!same(stop, row) || (await tx.pending()))) throw Error("damaged-history");
          return { row, frozen: !!stop };
        });
    const history = await checkedHistory(latest);
    return { size: latest.size, root: latest.root, history, frozen };
  }
  async function head() {
    const { size, root, history } = await readState();
    return { size, root, history };
  }
  // Verify outside the write transaction. The same lock protects the
  // head comparison, reservation check and permanent freeze.
  async function freeze(expected: Head) {
    const target = { size: expected.size, root: expected.root };
    if (custody) {
      if (!prefix || !retainClock) throw Error("custody-unsupported");
      return custody.freeze(primary, target, prefix, retainClock);
    }
    const checked = await head();
    const refusal = await db.atomic(async (tx) => {
      const row = await tx.latest();
      const pending = !!(await tx.pending());
      const prior = await tx.frozen();
      const stale = !same(checked, target) || !sameSnapshot(checked, row);
      if (stale || pending) {
        await tx.observeWindow("freeze", pending);
        return stale ? "stale-head" : "recording-pending";
      }
      if (prior) {
        if (!same(prior, checked)) throw Error("damaged-history");
      } else if (!(await tx.freeze(checked))) return "still-open";
      return undefined;
    });
    if (refusal) throw Error(refusal);
    return checked;
  }
  const readOpen: RecoveryRead = (fn) => db.atomic(fn);
  // Re-check the original signed extension even after later appends. An
  // identical retry returns the first witnessed bytes, never a new signature.
  async function replay(row: Slot, recovery?: RecoveryRead): Promise<Admission> {
    const read = recovery ?? readOpen;
    const { before, after } = await read(async (tx) => ({
      before: await tx.at(row.position),
      after: await tx.at(row.position + 1),
    }));
    if (!before || !after || !row.note) throw Error("damaged-history");
    if (open && row.credential.length) throw Error("class.unsupported");
    const payload = Buffer.from(row.payload);
    const note = Buffer.from(row.note);
    const result = open
      ? await checkOpenRecording(pins, await checkedHistory(before), payload, note)
      : await checkReserved(
          pins,
          Buffer.from(before.history),
          payload,
          Buffer.from(row.credential),
          note,
          false,
          installed && row.position >= installed.size ? installed : undefined,
        );
    if (
      result.position !== row.position ||
      result.root !== after.root ||
      !result.history.equals(after.history)
    )
      throw Error("damaged-history");
    if (custody && !recovery) {
      if ("oldCloses" in result) {
        await db.atomic(async (tx) => {
          const tip = await tx.latest();
          if (!sameSnapshot(after, tip)) throw Error("stale-head");
          custody.release(tip);
        });
      } else await custody.replay(result, await head());
    }
    return result;
  }
  // A second signature can change the entry's body digest and checkpoint.
  // Its complete submission must pass Lean against the original predecessor.
  // Only a committed local slot can supply the first witnessed receipt.
  async function resignedReceipt(payload: Buffer): Promise<Recording | undefined> {
    const { opening, latest } = await db.atomic(async (tx) => ({
      opening: (await tx.first()).size,
      latest: await tx.latest(),
    }));
    if (opening === latest.size) return undefined;
    const history = await checkedHistory(latest);
    const located = await locate(pins, history, payload);
    // Imported ballots have no local receipt. Every subsequent entry has a slot.
    if (!located || located.position < opening) return undefined;
    const { row, before } = await db.atomic(async (tx) => ({
      row: await tx.slotAt?.(located.position),
      before: await tx.at(located.position),
    }));
    if (!row?.note || row.credential.length || !before || row.position !== located.position)
      throw Error("damaged-history");
    let candidate: Proposal;
    try {
      candidate = await proposeBallot(pins, Buffer.from(before.history), payload);
    } catch (error) {
      // The caller retains its original refusal for a changed or malformed ballot.
      if (
        error instanceof Error &&
        (error.message === "invalid-wire" || /^[a-z]+\.[a-z-]+$/.test(error.message))
      )
        return undefined;
      throw error;
    }
    if (
      candidate.tracker !== located.tracker ||
      candidate.position !== row.position ||
      candidate.root !== before.root
    )
      throw Error("damaged-history");
    const first = await replay(row);
    if (
      !("tracker" in first) ||
      first.tracker !== candidate.tracker ||
      first.revision !== candidate.revision
    )
      throw Error("damaged-history");
    if (!custody) {
      const after = { size: first.position + 1, root: first.root, history: first.history };
      if (after.size === latest.size) {
        if (!sameSnapshot(after, latest)) throw Error("damaged-history");
      } else {
        const link = await verifyLink(pins, first.history, history);
        if (!same(link.prior, after) || !same(link, latest)) throw Error("damaged-history");
      }
    }
    return first;
  }
  async function append(
    expected: Head,
    payload: Buffer,
    credential: Buffer,
    witness: Witness,
    forRetention = false,
  ): Promise<Admission> {
    // Read the receipt, freeze and head in one snapshot. A commit between
    // separate reads could make an exact retry look like a stale proposal.
    if (open && credential.length) throw Error("class.unsupported");
    const schedule = credential.length > 0 && isSchedulePayload(payload);
    const target = { size: expected.size, root: expected.root };
    // Dispatch and reservation both observe the clock, even on a stale
    // request. An exact pending retry drains an existing slot at any time.
    async function inspect(tx: Transaction, checked?: Snapshot, active?: () => void) {
      const prior = await tx.existing(payload, credential);
      if (prior?.note) {
        if (schedule) {
          const predecessor = await tx.at(prior.position);
          if (!predecessor || !same(target, predecessor)) throw Error("stale-head");
        }
        return prior;
      }
      const row = await tx.latest();
      const pending = !!prior || !!(await tx.pending());
      let refusal: string | undefined;
      if (await tx.frozen()) refusal = "recording-frozen";
      else if (!same(target, row) || (checked && !sameSnapshot(checked, row)))
        refusal = "stale-head";
      else if (pending && !prior) refusal = "recording-pending";
      // A stale caller cannot drain even the exact pending bytes. Its
      // refusal still commits the observed cutoff before returning.
      if (refusal) {
        await tx.observeWindow("reserve", pending);
        return refusal;
      }
      if (prior) {
        if (prior.position !== row.size) throw Error("damaged-history");
      } else if (!checked) {
        if (!(await tx.observeWindow("reserve", false))) return "outside-window";
      } else {
        // The stream can fail during the asynchronous snapshot reads.
        // Once reserve starts, let the transaction finish its custody writes.
        active?.();
        if (schedule || installed) {
          if (!prefix?.confirmOpen) throw Error("custody-unsupported");
          prefix.confirmOpen({ ...row, history: Buffer.from(row.history) });
        }
        if (!(await tx.reserve(row.size, payload, credential))) return "outside-window";
      }
      return { snapshot: row, fresh: !prior };
    }
    const initial = await db.atomic((tx) => inspect(tx));
    if (typeof initial === "string") throw Error(initial);
    if ("payload" in initial) return replay(initial);
    const before = initial.snapshot;
    const history = await checkedHistory(before);
    // Only a new guarded ballot may keep a checked proposal alive across
    // dispatch. Recovery always rechecks the durable evidence from scratch.
    if (custody && initial.fresh && !credential.length) {
      // The signer may start on the public history in parallel. Each attempt
      // owns its own child, even when two callers compete for the same slot.
      const prepared = witness.prepareBallot?.(Buffer.from(history));
      try {
        return await withRecordingAttempt(
          pins,
          history,
          payload,
          async (proposal, confirm, active) => {
            if (prepared) await prepared.ready;
            return complete(
              proposal,
              (note) => confirm(note, forRetention),
              () => {
                active();
                prepared?.active();
              },
              prepared ? prepared.witness : witness,
            );
          },
          installed,
        );
      } finally {
        await prepared?.close();
      }
    }
    async function confirmSchedulePrefix() {
      if (!prefix?.confirmOpen) throw Error("custody-unsupported");
      const saved = await prefix.state();
      if (saved.frozen || !sameSnapshot(before, saved)) throw Error("stale-prefix");
      prefix.confirmOpen({ ...before, history });
    }
    if (schedule) await confirmSchedulePrefix();
    if (open) {
      const proposal = await proposeOpenRecording(pins, history, payload);
      return complete(proposal, (note) => checkOpenRecording(pins, history, payload, note));
    }
    const standalone = await proposeReserved(pins, history, payload, credential);
    return complete(standalone, (note) =>
      checkReserved(pins, history, payload, credential, note, forRetention, installed),
    );

    async function complete(
      proposal: Proposal | ReissueProposal | ScheduleProposal,
      confirm: (note: Buffer) => Promise<Admission>,
      active?: () => void,
      sign: Witness = witness,
    ): Promise<Admission> {
      if (proposal.position !== before.size || proposal.root !== before.root)
        throw Error("damaged-history");
      active?.();
      const saved = await db.atomic((tx) => inspect(tx, before, active));
      if (typeof saved === "string") throw Error(saved);
      if ("payload" in saved) return replay(saved);
      const reservation = { position: before.size, payload, credential };
      let chosen: Buffer | undefined;
      if (custody) {
        // Re-read after COMMIT. The guarded transaction compares the stored
        // pending bytes with custody, then we compare the proposed request.
        const latest = await db.atomic((tx) => tx.latest());
        if (!sameSnapshot(before, latest)) throw Error("custody-mismatch");
        if (schedule) await confirmSchedulePrefix();
        else if (checkRetained && !sameSnapshot(before, await checkRetained(target)))
          throw Error("stale-prefix");
        // No asynchronous retention work between this decision and dispatch.
        active?.();
        chosen = custody.retainedNote(before, reservation);
        if (!chosen) custody.signing(before, reservation);
      }
      // Revalidate a saved note exactly like a fresh response. A delayed
      // signer cannot replace a winner chosen while it was running.
      const signed = chosen ?? (await sign(Buffer.from(proposal.checkpoint)));
      if (
        !(signed instanceof Uint8Array) ||
        signed.byteLength > 1048576 ||
        (custody && !signed.byteLength)
      )
        throw Error("limits.exceeded");
      const note = Buffer.from(signed);
      if (custody && !chosen) {
        // A concurrent commit may have rolled back after retaining this
        // exact note. It can still finish, but no other response can win.
        const retained = custody.retainedNote(before, reservation);
        if (retained && !retained.equals(note)) throw Error("custody-mismatch");
      }
      const result = await confirm(note);
      const matches =
        "tracker" in result
          ? "tracker" in proposal &&
            result.tracker === proposal.tracker &&
            result.revision === proposal.revision
          : "oldCloses" in result
            ? "oldCloses" in proposal &&
              result.opens === proposal.opens &&
              result.oldCloses === proposal.oldCloses &&
              result.closes === proposal.closes
            : "handle" in proposal &&
              result.handle === proposal.handle &&
              result.effect === proposal.effect &&
              result.oldCredential === proposal.oldCredential &&
              result.newCredential === proposal.newCredential;
      if (result.position !== before.size || !matches) throw Error("verifier-failure");
      // Lean has already authenticated the schedule of these exact next bytes.
      // Keep the copy private before handing any buffers to persistence or callers.
      const confirmed = {
        size: before.size + 1,
        root: result.root,
        history: Buffer.from(result.history),
      };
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
      if (winner) return replay(winner);
      // Never seed the cache from a proposal, a lost race or a failed commit.
      // checkedHistory still reads the store and compares every byte on each use.
      if (!("oldCloses" in result)) verified = confirmed;
      return result;
    }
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

    let read = readOpen;
    if (custody && boundary?.frozen) {
      if (!prefix || !retainClock) throw Error("custody-unsupported");
      read = await frozenReader(
        pins,
        primary,
        custody.binding,
        prefix,
        retainClock,
        boundary,
        custody.reservationId,
        installed,
      );
    }

    // Read one snapshot before any signer runs. After resuming a reservation,
    // take a new snapshot to verify the winner, including a concurrent commit.
    for (const canResume of [true, false]) {
      const { first, latest, frozen, pending, slot } = await read(async (tx) => ({
        first: await tx.first(),
        latest: await tx.latest(),
        frozen: await tx.frozen(),
        pending: await tx.pending(),
        slot: await tx.existing(change, key),
      }));
      if (!opening.equals(first.history)) throw Error("wrong-opening");
      if (canResume && boundary && (!same(boundary, latest) || (boundary.frozen && !frozen)))
        throw Error("stale-head");
      const history = await checkedHistory(latest);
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
        const prior = await read((tx) => tx.at(slot.position));
        if (!prior || slot.position < first.size || slot.position >= latest.size)
          throw Error("damaged-history");
        const before = { size: prior.size, root: prior.root, history: Buffer.from(prior.history) };
        const result = await replay(slot, read);
        if (!("handle" in result)) throw Error("damaged-history");
        // A valid signature on a different branch is insufficient. The
        // replacement itself must be on the history being restored.
        const link = await verifyAdmissionPrefix(pins, result.history, history);
        if (
          before.size !== slot.position ||
          result.position !== slot.position ||
          link.prior.size !== slot.position + 1 ||
          link.prior.root !== result.root ||
          !same(await verifiedWindowHead(pins, before.history), before)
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
      await read(async (tx) => {
        const stop = await tx.frozen();
        if (
          !sameSnapshot(latest, await tx.latest()) ||
          (await tx.pending()) ||
          (stop ? !frozen || !same(stop, frozen) : frozen)
        )
          throw Error("stale-head");
      });
      // A frozen recovery restores the dashboard only. Its read guard
      // rechecked both freeze markers and the active writer after replay.
      if (state.replacement && !state.frozen) custody?.release(latest);
      return state;
    }
    throw Error("recording-pending");
  }
  return {
    ...(custody &&
      prefix &&
      retainClock &&
      recorderClose(pins, primary, custody.binding, prefix, retainClock, installed)),
    ...(custody &&
      custodyRetention((copy, clock, check) => {
        if (retainClock) throw Error("already-retained");
        return openView(pins, primary, profile, clock, custody, copy, check, installed);
      })),
    withClock(retain) {
      if (!scheduled) return this;
      if (retainClock || installed) throw Error("already-retained");
      return openView(pins, primary, "scheduled", retain, custody);
    },
    ...(custody &&
      prefix?.confirmPrevious &&
      prefix.confirmOpen &&
      checkRetained &&
      scheduled && {
        async installSchedule(
          expected: Head,
          body: Uint8Array,
          definition: Uint8Array,
          witness: Witness,
        ) {
          requireAdmissionWitness(witness, custody.binding, prefix);
          const target = { size: expected.size, root: expected.root };
          if (!definition.length || definition.length > 1048576) throw Error("limits.exceeded");
          const result = await append(
            target,
            schedulePayload(body),
            Buffer.from(definition),
            witness,
          );
          if (!("oldCloses" in result)) throw Error("verifier-failure");
          const after = { size: result.position + 1, root: result.root, history: result.history };
          await db.atomic(async (tx) => {
            const row = await tx.at(target.size);
            if (
              !row ||
              !same(row, target) ||
              !sameSnapshot(after, await tx.latest()) ||
              (await tx.pending())
            )
              throw Error("stale-head");
            const before = { ...row, history: Buffer.from(row.history) };
            const saved = await prefix.state();
            if (saved.frozen) throw Error("stale-prefix");
            if (sameSnapshot(before, saved)) await prefix.retain(after.history);
            else if (!sameSnapshot(after, saved)) throw Error("stale-prefix");
            await prefix.state();
            if (!prefix.confirmPrevious) throw Error("custody-unsupported");
            prefix.confirmPrevious(before, after);
            custody.release(after);
          });
          return result;
        },
      }),
    recoverPoll,
    state: readState,
    head,
    freeze,
    async finalize(expected, ops, guardians) {
      if (custody) throw Error("custody-unsupported");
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
      const payload = Buffer.from(submission);
      try {
        const result = await append(expected, payload, Buffer.alloc(0), witness, !!prefix);
        if (!("tracker" in result)) throw Error("verifier-failure");
        return result;
      } catch (error) {
        // A later revision, key change, or poll boundary can reject an old
        // statement as a fresh ballot. These decisions may still name a receipt.
        if (
          error instanceof Error &&
          [
            "stale-head",
            "recording-frozen",
            "recording-pending",
            "outside-window",
            "ballot.revision",
            "ballot.state",
            "ballot.credential",
            "ballot.replacement",
            "limits.exceeded",
          ].includes(error.message)
        ) {
          const first = await resignedReceipt(payload);
          if (first) return first;
        }
        throw error;
      }
    },
    async reissue(expected, body, credential, witness) {
      if (
        !body.length ||
        !credential.length ||
        body.length > 1048576 ||
        credential.length > 1048576
      )
        throw Error("limits.exceeded");
      if (isSchedulePayload(Buffer.from(body))) throw Error("invalid-wire");
      const result = await append(expected, Buffer.from(body), Buffer.from(credential), witness);
      if (!("handle" in result)) throw Error("verifier-failure");
      return result;
    },
    async resume(witness) {
      const row = await db.atomic((tx) => tx.pending());
      if (!row) return undefined;
      const before = await db.atomic((tx) => tx.at(row.position));
      if (!before) throw Error("damaged-history");
      if (!open && isSchedulePayload(Buffer.from(row.payload)))
        throw Error("schedule-install-pending");
      const result = await append(
        before,
        Buffer.from(row.payload),
        Buffer.from(row.credential),
        witness,
      );
      if ("oldCloses" in result) throw Error("damaged-history");
      return result;
    },
    close: () => db.close(),
  };
}
