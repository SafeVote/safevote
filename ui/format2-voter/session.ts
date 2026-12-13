import { labelDecision, labelPacket } from "../../clients/typescript/observer-continuity.ts";
import type { RuleList } from "../draft/rules.ts";
// The host supplies an independently delivered assignment and the device
// handoff. Only the authenticated presentation may determine the ballot.
import { observerRecencyPacket } from "../../clients/typescript/observer-input.ts";
import {
  DraftChecked,
  type DraftDecision,
  type BallotClient,
  type BallotInput,
  type Evidence,
  type ObserverRecency,
} from "../../scripts/dev/ballot.ts";
import type { ConnectedSigning } from "./signing-freshness.ts";
import type { Head, Pins } from "./transport.ts";
import {
  observerInput,
  approvalLimit,
  reviewApproval,
  type ApprovalMemory,
  type ApprovalReview,
  type ObserverNotice,
} from "./observer.ts";
import { confirmedTracker, type PendingPairReport, type PendingReport } from "./pending.ts";
import type { Retry, Pending } from "./retry.ts";
import { readPresentation, type PresentationSigner } from "../draft/session.ts";

export function validAssignmentDigest(value: unknown): value is string {
  return typeof value === "string" && /^[0-9a-f]{64}$/.test(value);
}

type Choice = "yes" | "no" | null;
export interface State {
  phase:
    | "start"
    | "busy"
    | "choose"
    | "review"
    | "sealed"
    | "checked"
    | "draft-mismatch"
    | "sign"
    | "notice"
    | "observer-file"
    | "retry"
    | "conflict"
    | "recorded"
    | "mismatch"
    | "error";
  rules?: RuleList;
  title: string;
  question: string;
  options: { id: "yes" | "no"; label: string }[];
  choice: Choice | "unset";
  tracker: string;
  requestDigest: string;
  passkey?: true;
  signingFreshness?: "renew" | "stopped";
  outsideWindow?: true;
  emptyRecovery?: true;
  conflict?: "seen" | "changed" | "displaced";
  comparison?:
    | "unavailable"
    | {
        relation: PendingPairReport["relation"];
        firstDifference: number | null;
        second: "exact" | PendingReport["resolution"];
      };
  comparisonFailed?: true;
  notice?: ObserverNotice;
  observerRevision?: number;
  handoutFailed?: true | "older" | "conflict" | "gap" | "storage";
  approvalMemory?: "same" | "next" | "saved";
  forgotten?: "done" | "failed";
  observer?: ObserverRecency | "unavailable";
  observerOnly?: {
    recency: ObserverRecency;
    finding: "pending" | "exact" | PendingReport["resolution"];
  };
  recordingCheck?: "pending" | "occupied" | "unavailable";
}
interface WitnessedAdmission {
  readonly evidence: Uint8Array;
  readonly position: number;
}
export interface Actions {
  open(file: File, expected: string): void;
  select(choice: Choice): void;
  review(): void;
  edit(): void;
  prepare(): void;
  challenge(): void;
  proceed(): void;
  request(): void;
  sign(file: File): void;
  signPasskey(): void;
  receipt(): void;
  admission(this: void): WitnessedAdmission | undefined;
  retry(): void;
  checkRecording(): void;
  compareHistory(file: File): void;
  compareObserver(file: File, code: string): void;
  reviewNotice(file: File, digest: string): void;
  approveNotice(remember?: boolean): void;
  forgetApprovals(): void;
  cancelNotice(): void;
  compareWithNotice(file: File): void;
  saveCheckpoints(): void;
  disputedHistory(this: void): Uint8Array | undefined;
  reset(): void;
}
export interface Assignment {
  readonly rawId?: Uint8Array;
  pins: Pins;
  input: BallotInput;
  prior: { credential: Uint8Array; evidence: Uint8Array } | null;
  retry: Retry;
}
// prepare and retry.read hand the session fresh, owned arrays. Retry
// storage snapshots save/clear inputs synchronously before its first await.
interface CommonPorts {
  signingPolicy?(): ConnectedSigning | undefined;
  client: Pick<
    BallotClient,
    "prepare" | "checkPending" | "checkPendingPair" | "assessObserverHistory"
  >;
  history(file: File): Promise<Uint8Array>;
  observer(file: File): Promise<Uint8Array>;
  nowSeconds(): number;
  present(input: BallotInput, nextEvidence?: Uint8Array): Promise<Uint8Array>;
  open(file: File, expected: string): Promise<Assignment>;
  current(pins: Pins): Promise<{ head: Head; history: Uint8Array }>;
  cast(pins: Pins, head: Head, submission: Uint8Array): Promise<Uint8Array>;
}
export interface HolderPorts extends CommonPorts {
  holder: {
    // Recovery has no signer and cannot create a new ballot.
    sign: ((statement: Uint8Array) => Promise<Uint8Array>) | undefined;
    retryRead(): Promise<boolean>;
    saveReceipt(bytes: Uint8Array): Promise<void>;
  };
}
interface BrowserPorts extends CommonPorts {
  passkey?(rawId: Uint8Array, tracker: Uint8Array, signal: AbortSignal): Promise<Uint8Array>;
  draftCheck?: true;
  holder?: never;
  client: BallotClient;
  notice(file: File): Promise<Uint8Array>;
  approvals: ApprovalMemory;
  download(request: Uint8Array, name: string): void;
  digest(bytes: Uint8Array): Promise<string>;
  signature(file: File): Promise<Uint8Array>;
}

const initial: State = {
  phase: "start",
  title: "",
  question: "",
  options: [],
  choice: "unset",
  tracker: "",
  requestDigest: "",
};
function check(ok: unknown): asserts ok {
  if (!ok) throw Error("invalid-voter-state");
}
// Copy only the two public fields. A full report also identifies the
// voter's expected position, ballot revision and personal finding.
function checkpointReference({ size, root }: PendingReport): Head {
  check(Number.isSafeInteger(size) && size > 0 && size <= 256);
  check(typeof root === "string" && /^[0-9a-f]{64}$/.test(root));
  return { size, root };
}
function sameHistory(left: Uint8Array, right: Uint8Array) {
  return left.length === right.length && left.every((byte, i) => byte === right[i]);
}
function trackerHex(bytes: Uint8Array) {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}
function clearPacket(packet: Pick<Pending, "submission" | "tracker"> | undefined) {
  if (packet?.tracker.byteLength) packet.tracker.fill(0);
  if (packet?.submission.byteLength) packet.submission.fill(0);
}

// A verifier borrows a separate copy until it settles. Never clear a live
// retry because a verification failed or the worker recycled its input.
async function verifyCopy<T>(packet: Pending, verify: (copy: Pending) => Promise<T>) {
  const copy = structuredClone(packet);
  try {
    return await verify({ ...copy });
  } finally {
    clearPacket(copy);
  }
}

export function voterSession(
  ports: BrowserPorts | HolderPorts,
  show: (state: State) => void,
): Actions {
  let state = initial;
  let generation = 0;
  let active: Assignment | undefined;
  let policy: ConnectedSigning | undefined;
  let head: Head | undefined;
  let shown: Uint8Array | undefined;
  let signer: PresentationSigner = "hybrid";
  let expectedRevision: number | undefined;
  let ticket: { pin: string; code: string; tracker: string; revision: number } | undefined;
  let admission: WitnessedAdmission | undefined;
  let disputed: Uint8Array | undefined;
  let checkpoints: { first: Head; second: Head } | undefined;
  let pending: Pending | undefined;
  // Keep the authenticated first copy private and fixed across file picks.
  // No assignment key or writable retry handle is needed for comparison.
  let baseline: { input: Evidence; report: PendingReport } | undefined;
  let notice: { review: ApprovalReview; previous: State; remember: boolean } | undefined;
  let draftController: AbortController | undefined;
  let chooseDraft: ((choice: "sign" | "challenge") => void) | undefined;
  let handoff:
    | {
        bytes: Uint8Array;
        passkey?: () => Promise<Uint8Array>;
        resolve: (bytes: Uint8Array) => void;
        reject: (error?: unknown) => void;
        authorize: () => Promise<void>;
      }
    | undefined;
  function set(next: State) {
    state = next;
    show(state);
  }
  function discard(keepForComparison?: typeof baseline) {
    generation++;
    draftController?.abort();
    draftController = undefined;
    chooseDraft = undefined;
    // A later comparison still needs the same packet, but cannot retry
    // a cast. Never delete the encrypted slot just because a screen closed.
    if (!keepForComparison) {
      clearPacket(pending);
      pending = undefined;
    }
    baseline = keepForComparison;
    notice = undefined;
    handoff?.reject();
    handoff = undefined;
    active?.retry.close();
    active = undefined;
    policy = undefined;
    ticket = undefined;
    admission = undefined;
    disputed = undefined;
    checkpoints = undefined;
    head = undefined;
    shown = undefined;
    signer = "hybrid";
    expectedRevision = undefined;
  }
  function run(job: (epoch: number) => Promise<void>) {
    const epoch = generation;
    set({ ...initial, phase: "busy" });
    void job(epoch).catch((error: unknown) => {
      if (epoch !== generation) return;
      discard();
      set({
        ...initial,
        phase: "error",
        ...(error instanceof Error &&
          error.message === "signing-freshness" && { signingFreshness: "stopped" }),
      });
    });
  }
  async function confirm(epoch: number, action: "cast" | "check", outsideWindow = false) {
    baseline = undefined;
    const item = pending,
      assignment = active,
      revision = expectedRevision;
    check(item && assignment && revision !== undefined);
    try {
      let observed: Head | undefined;
      let response: Uint8Array;
      if (action === "check") {
        // The server receives only the public pins. All comparisons with the
        // saved submission and tracker take place in the local verifier.
        const current = await ports.current(assignment.pins);
        observed = { size: current.head.size, root: current.head.root };
        response = current.history;
      } else {
        const submission = new Uint8Array(item.submission);
        try {
          response = await ports.cast(assignment.pins, { ...item.head }, submission);
        } finally {
          if (submission.byteLength) submission.fill(0);
        }
      }
      if (epoch !== generation) return;
      // Keep exactly the byte range replayed by the local verifier, even if the
      // transport reuses its buffer while verification or retry cleanup awaits.
      check(response instanceof Uint8Array);
      const length = response.byteLength;
      check(length > 0 && length <= 16 * 1024 * 1024);
      const evidence = new Uint8Array(response.buffer, response.byteOffset, length).slice();
      const { pin, code } = assignment.input;
      const report = await verifyCopy(item, (copy) =>
        ports.client.checkPending({ pin, code, evidence: evidence.slice() }, copy, {
          source: observed ? "history" : "cast",
          revision,
        }),
      );
      if (epoch !== generation) return;
      const { position, size, root, status, resolution } = report;
      if (observed) {
        check(size === observed.size && root === observed.root);
        if (status === "pending" || status === "occupied") {
          check(position === item.head.size && report.revision === revision);
          check(
            status === "pending" ? size === position && root === item.head.root : size > position,
          );
          const retained = {
            input: { pin: pin.slice(), code: code.slice(), evidence },
            report: { ...report },
          };
          if (status === "occupied" && resolution !== "unresolved") {
            // Close the handle without deleting the encrypted packet. Only
            // the verified finding reaches the screen.
            check(resolution === "seen" || resolution === "changed" || resolution === "displaced");
            discard(retained);
            set({ ...initial, phase: "conflict", conflict: resolution });
            return;
          }
          check(resolution === "unresolved");
          baseline = retained;
          set({
            ...initial,
            phase: "retry",
            recordingCheck: status,
            ...(outsideWindow && { outsideWindow: true }),
          });
          return;
        }
      }
      const tracker = confirmedTracker(item, report);
      check(tracker !== undefined);
      const verified = {
        pin: assignment.pins.definition,
        code: assignment.pins.election,
        tracker,
        revision,
      };
      if (ports.holder) {
        // A crash before the receipt is durable must leave the signed packet
        // available for another check with the same assignment.
        await ports.holder.saveReceipt(new TextEncoder().encode(JSON.stringify(verified)));
        if (epoch !== generation) return;
      }
      try {
        await assignment.retry.clear(item);
      } catch (error) {
        // Another session may already have cleared this ballot. We have
        // verified the exact packet ourselves. Confirm the slot is empty
        // without trying to clear a replacement packet.
        if (epoch !== generation) return;
        if (!(error instanceof Error && error.message === "retry-conflict")) throw error;
        const replacement = await assignment.retry.read();
        clearPacket(replacement);
        check(replacement === undefined);
      }
      if (epoch !== generation) return;
      discard();
      admission = { evidence, position };
      ticket = verified;
      set({ ...initial, phase: "recorded", tracker });
    } catch (error) {
      // A server time refusal cannot prove the fate of an earlier attempt.
      // Keep the exact packet and require witnessed evidence to clear it.
      if (epoch === generation)
        set({
          ...initial,
          phase: "retry",
          ...(action === "check" && { recordingCheck: "unavailable" }),
          ...((outsideWindow ||
            (action === "cast" &&
              error instanceof Error &&
              error.message === "outside-window")) && { outsideWindow: true }),
        });
    }
  }
  function resume(action: "cast" | "check") {
    if (state.phase !== "retry") return;
    const outsideWindow = state.outsideWindow;
    run((epoch) => confirm(epoch, action, outsideWindow));
  }
  // A transport outage before a key call is safe to retry. A key error,
  // an invalid history or an ambiguous cast cannot take this path.
  async function readBeforeSigning(epoch: number, pins: Pins) {
    for (;;) {
      check(epoch === generation);
      try {
        return await ports.current(pins);
      } catch (error) {
        if (
          epoch !== generation ||
          !ports.holder?.sign ||
          !(error instanceof Error && error.message === "unavailable") ||
          !(await ports.holder.retryRead())
        )
          throw error;
      }
    }
  }
  async function signingView(epoch: number, assignment: Assignment) {
    const guard = policy;
    try {
      const read = () => readBeforeSigning(epoch, assignment.pins);
      if (!guard) return { latest: await read(), agree: true, rotated: false, current: () => {} };
      const decision = await guard.check(
        assignment.input,
        read,
        (input, next) => ports.present(input, next),
        signer,
      );
      check(epoch === generation);
      return decision;
    } catch (error) {
      if (guard) throw Error("signing-freshness", { cause: error });
      throw error;
    }
  }
  async function display(
    epoch: number,
    assignment: Assignment,
    revision: string,
    observed: Awaited<ReturnType<CommonPorts["current"]>>,
    reissued?: Uint8Array,
    renew = false,
  ) {
    const { input } = assignment;
    const current = { head: { ...observed.head }, history: new Uint8Array(observed.history) };
    if (epoch !== generation) return;
    const same = sameHistory(current.history, input.evidence);
    const presentation = new Uint8Array(
      same && reissued ? reissued : await ports.present(input, same ? undefined : current.history),
    );
    const { ballot, size, root } = readPresentation(presentation, assignment.pins, signer);
    if (epoch !== generation) return;
    const [contest] = ballot.contests;
    check(
      current.head.size === size &&
        current.head.root === root &&
        ballot.revision === revision &&
        ballot.contests.length === 1 &&
        contest?.id === "city" &&
        contest.votesAllowed === 1 &&
        contest.options.length === 2,
    );
    const options = contest.options.map(({ id, title }): State["options"][number] => {
      check(id === "yes" || id === "no");
      return { id, label: title };
    });
    check(options[0]?.id !== options[1]?.id);
    active = { ...assignment, input: { ...input, evidence: current.history } };
    head = { size, root };
    shown = presentation;
    set({
      ...initial,
      phase: "choose",
      rules: ballot.rules,
      title: ballot.title,
      question: contest.title,
      options,
      ...(renew && { signingFreshness: "renew" }),
    });
  }
  function compare(
    file: File,
    observer?: { code: string; review?: ApprovalReview; remember?: boolean },
    previous = state,
  ) {
    const base = baseline;
    const saved = pending;
    if (!saved || (previous.phase !== "retry" && previous.phase !== "conflict")) return;
    // After a failed service check, only the browser's signed observer
    // import is available. Neither a raw file nor the assignment is a
    // substitute for an authenticated service baseline.
    const independent =
      !ports.holder &&
      observer &&
      previous.phase === "retry" &&
      previous.recordingCheck === "unavailable";
    const scope = base?.input ?? (independent ? active?.input : undefined);
    if (!scope) return;
    const { pin, code } = scope;
    const revision = expectedRevision;
    run(async (epoch) => {
      const review = observer?.review;
      // Never remember an unverified copy. Compare the captured local state
      // again just before releasing either kind of result.
      async function confirmed() {
        if (review) {
          try {
            await review.confirm(!!observer?.remember, () => generation === epoch);
          } catch {
            if (generation === epoch)
              set({ ...previous, observer: "unavailable", handoutFailed: "storage" });
            return false;
          }
        }
        return generation === epoch;
      }
      const approval = review && {
        observerRevision: review.revision,
        ...((observer?.remember || review.continuity === "same") && {
          approvalMemory: "saved" as const,
        }),
      };
      try {
        let history: Uint8Array;
        let assessment: ObserverRecency | undefined;
        if (observer) {
          const input = await observerInput(observer.code, () => ports.observer(file));
          if (generation !== epoch) return;
          // Sample the device clock after reading the file. This rehearsal
          // window applies only to the observer check, never to admission.
          const packet = observerRecencyPacket(
            ports.nowSeconds(),
            24 * 60 * 60,
            5 * 60,
            input.packet,
          );
          // Keep the signed ballot private to the subsequent local comparison.
          assessment = await ports.client.assessObserverHistory(
            { pin: new Uint8Array(pin), code: new Uint8Array(code) },
            packet,
          );
          check(assessment === "recent" || assessment === "outside-window");
          if (review) {
            check(!ports.holder);
            const labels = await ports.client.observerContinuity(
              { pin: new Uint8Array(pin), code: new Uint8Array(code) },
              labelPacket(review.expected, input.packet),
            );
            check(labelDecision(labels) === "match");
          }
          history = input.history;
        } else {
          const copy = await ports.history(file);
          if (generation !== epoch) return;
          check(copy instanceof Uint8Array && copy.length > 0 && copy.length <= 16 * 1024 * 1024);
          history = new Uint8Array(copy);
        }
        if (generation !== epoch) return;
        if (!base) {
          check(assessment && revision !== undefined);
          // Inspect a single observer copy without entering confirm(), which
          // can issue a receipt and delete a packet on a service match.
          const report = await verifyCopy(saved, (copy) =>
            ports.client.checkPending({ pin, code, evidence: history }, copy),
          );
          if (generation !== epoch) return;
          check(report.position === saved.head.size && report.revision === revision);
          const finding = report.status === "occupied" ? report.resolution : report.status;
          if (review && (!(await confirmed()) || epoch !== generation)) return;
          discard();
          set({
            ...initial,
            phase: "conflict",
            ...approval,
            observerOnly: { recency: assessment, finding },
          });
          return;
        }
        const pair = await verifyCopy(saved, (copy) =>
          ports.client.checkPendingPair(structuredClone(base.input), copy, history),
        );
        if (generation !== epoch) return;
        const { first, second, relation, firstDifference } = pair;
        const original = base.report;
        // The pair must describe exactly what was already shown, even if
        // a new checkpoint has appeared since the voter opened this screen.
        check(
          first.position === original.position &&
            first.revision === original.revision &&
            first.size === original.size &&
            first.root === original.root &&
            first.status === original.status &&
            first.resolution === original.resolution &&
            second.position === original.position &&
            second.revision === original.revision,
        );
        const finding = second.status === "exact" ? "exact" : second.resolution;
        const references = {
          first: checkpointReference(first),
          second: checkpointReference(second),
        };
        if (review && (!(await confirmed()) || epoch !== generation)) return;
        // Comparing records can never authorize another cast or a receipt.
        // A fork stays visible until reset. A later file cannot hide it.
        discard(relation === "fork" ? undefined : base);
        checkpoints = references;
        if (relation === "fork") disputed = base.input.evidence;
        set({
          ...initial,
          phase: "conflict",
          ...(previous.conflict && { conflict: previous.conflict }),
          ...(previous.recordingCheck && { recordingCheck: previous.recordingCheck }),
          ...(previous.outsideWindow && { outsideWindow: true }),
          ...(assessment && { observer: assessment }),
          ...approval,
          comparison: {
            relation,
            firstDifference,
            second: finding,
          },
        });
      } catch {
        if (generation !== epoch) return;
        if (!base) {
          const failed: State = { ...previous, observer: "unavailable" };
          delete failed.handoutFailed;
          set(failed);
          return;
        }
        const failed: State =
          previous.comparison && previous.comparison !== "unavailable"
            ? { ...previous, comparisonFailed: true }
            : { ...previous, comparison: "unavailable" };
        delete failed.handoutFailed;
        if (observer) failed.observer = "unavailable";
        else if (failed.observer === "unavailable") delete failed.observer;
        set(failed);
      }
    });
  }
  set(initial);
  return {
    open(file, expected) {
      if (state.phase !== "start") return;
      run(async (epoch) => {
        policy = ports.signingPolicy?.();
        let assignment: Assignment;
        try {
          if (!validAssignmentDigest(expected)) throw Error("assignment-mismatch");
          assignment = await ports.open(file, expected);
        } catch (error) {
          if (!(error instanceof Error && error.message === "assignment-mismatch")) throw error;
          if (epoch === generation) set({ ...initial, phase: "mismatch" });
          return;
        }
        if (epoch !== generation) {
          assignment.retry.close();
          return;
        }
        active = assignment;
        if ("rawId" in assignment) {
          const rawId = assignment.rawId;
          check(
            !ports.holder &&
              ports.passkey &&
              assignment.prior &&
              rawId instanceof Uint8Array &&
              rawId.length >= 1 &&
              rawId.length <= 1023,
          );
          assignment = { ...assignment, rawId: new Uint8Array(rawId) };
          active = assignment;
        }
        const { input, prior, retry } = assignment;
        if (assignment.rawId) {
          check(!ports.holder);
          const credentialId = await ports.digest(new Uint8Array(input.credential));
          if (epoch !== generation) return;
          check(validAssignmentDigest(credentialId));
          signer = { credentialId };
        }
        const saved = await retry.read();
        if (epoch !== generation) {
          clearPacket(saved);
          return;
        }
        pending = saved;
        // Original assignments start at the opening. Replacing a key can
        // precede the first ballot, so use Lean's revision at reissue. On
        // retry the live head may already contain the pending ballot.
        if (ports.holder) check(!prior);
        const reissued =
          prior && !ports.holder
            ? new Uint8Array(
                await ports.client.checkReissue({
                  ...input,
                  ...prior,
                  nextEvidence: input.evidence,
                  replacement: input.credential,
                }),
              )
            : undefined;
        if (epoch !== generation) return;
        const revision = reissued
          ? readPresentation(reissued, assignment.pins, signer).ballot.revision
          : "1";
        expectedRevision = Number(revision);
        if (saved) {
          set({ ...initial, phase: "retry" });
          return;
        }
        if (ports.holder && !ports.holder.sign) {
          // A successful empty read tells us only that there is no packet
          // to recover. It says nothing about key use or a past receipt.
          check(saved === undefined);
          discard();
          set({ ...initial, phase: "error", emptyRecovery: true });
          return;
        }
        const view = await signingView(epoch, assignment);
        await display(epoch, assignment, revision, view.latest, reissued, !view.agree);
      });
    },
    select(choice) {
      if (
        state.phase === "choose" &&
        state.rules?.known &&
        (choice === null || choice === "yes" || choice === "no")
      )
        set({ ...state, choice });
    },
    review() {
      if (
        (state.phase === "choose" || state.phase === "checked") &&
        state.rules?.known &&
        state.choice !== "unset"
      )
        set({ ...state, phase: "review", tracker: "" });
    },
    edit() {
      if (state.phase === "review" || state.phase === "checked")
        set({ ...state, phase: "choose", tracker: "" });
    },
    challenge() {
      if (state.phase === "sealed") chooseDraft?.("challenge");
    },
    proceed() {
      if (state.phase === "sealed") chooseDraft?.("sign");
    },
    prepare() {
      const reviewed = state;
      const { choice } = reviewed;
      if (state.phase !== "review" || choice === "unset") return;
      run(async (epoch) => {
        const assignment = active,
          before = head;
        const presentation = shown;
        check(assignment && before && presentation);
        // The holder signs only a statement produced locally for this review.
        // If the log moved, dispose of the draft before asking Lean to check
        // that the new record extends the one the voter just reviewed.
        let advanced: Awaited<ReturnType<CommonPorts["current"]>> | undefined;
        const stale = Error("review-changed");
        let called = false;
        async function authorize() {
          check(assignment && before && generation === epoch);
          const decision = await signingView(epoch, assignment);
          check(epoch === generation);
          if (
            !sameHistory(decision.latest.history, assignment.input.evidence) ||
            !decision.agree ||
            decision.rotated
          ) {
            advanced = decision.latest;
            throw stale;
          }
          check(
            decision.latest.head.root === before.root && decision.latest.head.size === before.size,
          );
          decision.current();
        }
        const controller =
          !ports.holder && (ports.draftCheck || assignment.rawId)
            ? new AbortController()
            : undefined;
        draftController = controller;
        let draftChoice: "sign" | "challenge" | undefined;
        let tracker = "";
        const gate: DraftDecision | undefined =
          controller && !ports.holder && ports.draftCheck
            ? {
                signal: controller.signal,
                decide(bytes) {
                  check(
                    epoch === generation &&
                      !controller.signal.aborted &&
                      !tracker &&
                      bytes instanceof Uint8Array &&
                      bytes.length === 32,
                  );
                  tracker = trackerHex(bytes);
                  return new Promise((resolve, reject) => {
                    const abort = () => reject(Error("cancelled"));
                    controller.signal.addEventListener("abort", abort, { once: true });
                    chooseDraft = (next) => {
                      controller.signal.removeEventListener("abort", abort);
                      chooseDraft = undefined;
                      draftChoice = next;
                      set({ ...initial, phase: "busy" });
                      resolve(next);
                    };
                    set({ ...reviewed, phase: "sealed", tracker });
                  });
                },
              }
            : undefined;
        const draft = await ports.client
          .prepare(
            assignment.input,
            choice,
            async (bytes, signingTracker) => {
              check(epoch === generation && !called && (!gate || draftChoice === "sign"));
              called = true;
              if (ports.holder) {
                const { sign } = ports.holder;
                check(sign);
                const statement = new Uint8Array(bytes);
                await authorize();
                check(epoch === generation);
                return sign(statement);
              }
              const requestDigest = await ports.digest(bytes.slice());
              check(epoch === generation && (!gate || requestDigest === tracker));
              const rawId = assignment.rawId;
              let invokePasskey: (() => Promise<Uint8Array>) | undefined;
              if (rawId) {
                check(
                  ports.passkey &&
                    controller &&
                    signingTracker instanceof Uint8Array &&
                    signingTracker.length === 32 &&
                    trackerHex(signingTracker) === requestDigest,
                );
                invokePasskey = ports.passkey.bind(
                  ports,
                  new Uint8Array(rawId),
                  new Uint8Array(signingTracker),
                  controller.signal,
                );
                tracker = requestDigest;
              }
              await authorize();
              check(epoch === generation);
              return new Promise<Uint8Array>((resolve, reject) => {
                handoff = {
                  bytes,
                  ...(invokePasskey && { passkey: invokePasskey }),
                  resolve,
                  reject: (error) => reject(error ?? Error("cancelled")),
                  authorize,
                };
                set({ ...initial, phase: "sign", requestDigest, ...(rawId && { passkey: true }) });
              });
            },
            presentation.slice(),
            gate,
          )
          .catch((error: unknown) => {
            if (error === stale) return undefined;
            if (error instanceof DraftChecked && draftChoice === "challenge" && !called)
              return error;
            throw error;
          })
          .finally(() => {
            controller?.abort();
            if (draftController === controller) {
              draftController = undefined;
              chooseDraft = undefined;
            }
          });
        if (draft instanceof DraftChecked) {
          if (epoch !== generation) return;
          if (draft.matched) set({ ...reviewed, phase: "checked", tracker });
          else {
            discard();
            set({ ...initial, phase: "draft-mismatch", tracker });
          }
          return;
        }
        if (epoch !== generation) {
          clearPacket(draft);
          return;
        }
        if (!draft) {
          check(advanced && expectedRevision !== undefined);
          await display(epoch, assignment, String(expectedRevision), advanced, undefined, !!policy);
          return;
        }
        if (
          !called ||
          advanced ||
          (gate && draftChoice !== "sign") ||
          ((gate || assignment.rawId) && trackerHex(draft.tracker) !== tracker)
        ) {
          clearPacket(draft);
          throw Error("invalid-voter-state");
        }
        pending = { head: before, ...draft };
        await assignment.retry.save(pending);
        if (epoch !== generation) return;
        await confirm(epoch, "cast");
      });
    },
    request() {
      if (ports.holder) return;
      if (state.phase !== "sign" || !handoff || handoff.passkey) return;
      const current = handoff;
      const previous = state;
      set({ ...initial, phase: "busy" });
      void current
        .authorize()
        .then(() => {
          if (current !== handoff) return;
          ports.download(current.bytes.slice(), "safevote-test-request.bin");
          return set(previous);
        })
        .catch((error) => {
          if (current === handoff) {
            handoff = undefined;
            current.reject(error);
          }
        });
    },
    sign(file) {
      if (ports.holder) return;
      const current = handoff;
      if (state.phase !== "sign" || !current || current.passkey) return;
      set({ ...initial, phase: "busy" });
      void ports
        .signature(file)
        .then(async (signature) => {
          await current.authorize();
          if (current === handoff) return current.resolve(signature);
          return;
        })
        .catch(current.reject)
        .finally(() => {
          if (current === handoff) handoff = undefined;
        });
    },
    signPasskey() {
      const current = handoff;
      if (state.phase !== "sign" || !current?.passkey) return;
      const invoke = current.passkey;
      set({ ...initial, phase: "busy" });
      void (async () => {
        try {
          await current.authorize();
          if (current !== handoff) return;
          set({ ...initial, phase: "busy", passkey: true });
          if (current !== handoff) return;
          const assertion = await invoke();
          if (current !== handoff) return;
          set({ ...initial, phase: "busy" });
          await current.authorize();
          if (current === handoff) current.resolve(assertion);
        } catch (error) {
          current.reject(error);
        } finally {
          if (current === handoff) handoff = undefined;
        }
      })();
    },
    receipt() {
      if (ports.holder) return;
      if (state.phase === "recorded" && ticket)
        ports.download(
          new TextEncoder().encode(JSON.stringify(ticket)),
          "receipt-" + ticket.revision + ".json",
        );
    },
    admission() {
      if (state.phase !== "recorded" || !admission) return undefined;
      return { evidence: admission.evidence.slice(), position: admission.position };
    },
    retry() {
      resume("cast");
    },
    checkRecording() {
      resume("check");
    },
    disputedHistory() {
      return disputed?.slice();
    },
    saveCheckpoints() {
      if (ports.holder) return;
      if (state.phase === "conflict" && checkpoints)
        ports.download(
          new TextEncoder().encode(JSON.stringify(checkpoints)),
          "checkpoint-references.json",
        );
    },
    compareHistory(file) {
      compare(file);
    },
    reviewNotice(file, digest) {
      if (ports.holder || !pending || (state.phase !== "retry" && state.phase !== "conflict"))
        return;
      const scope =
        baseline?.input ?? (state.recordingCheck === "unavailable" ? active?.input : undefined);
      if (!scope) return;
      const previous = state;
      run(async (epoch) => {
        try {
          check(validAssignmentDigest(digest));
          const bytes = await ports.notice(file);
          if (generation !== epoch) return;
          check(bytes instanceof Uint8Array && bytes.length > 0 && bytes.length <= approvalLimit);
          // The file port may reuse its buffer while Lean verifies the office fingerprint.
          const snapshot = new Uint8Array(bytes);
          const verified = await ports.client.verifyObserverApproval(scope, digest, snapshot);
          if (generation !== epoch) return;
          const review = await reviewApproval(
            verified,
            scope.pin,
            scope.code,
            digest,
            (pins, packet) => ports.client.observerContinuity(pins, packet),
            ports.approvals,
          );
          if (generation !== epoch) return;
          if (typeof review === "string") {
            set({ ...previous, observer: "unavailable", handoutFailed: review });
            return;
          }
          notice = { review, previous, remember: false };
          set({
            ...initial,
            phase: "notice",
            notice: { ...review.expected },
            observerRevision: review.revision,
            ...(review.continuity !== "first" && { approvalMemory: review.continuity }),
          });
        } catch {
          if (generation === epoch)
            set({ ...previous, observer: "unavailable", handoutFailed: true });
        }
      });
    },
    forgetApprovals() {
      if (ports.holder || state.phase !== "start") return;
      run(async (epoch) => {
        const forgotten = await ports.approvals.clear().then(
          () => "done" as const,
          () => "failed" as const,
        );
        if (generation === epoch) set({ ...initial, forgotten });
      });
    },
    approveNotice(remember = false) {
      if (state.phase !== "notice" || !notice) return;
      if (notice.review.continuity === "next" && !remember) return;
      notice.remember = remember;
      set({
        ...initial,
        phase: "observer-file",
        notice: { ...notice.review.expected },
        observerRevision: notice.review.revision,
      });
    },
    cancelNotice() {
      if (!notice) return;
      const { previous } = notice;
      notice = undefined;
      set(previous);
    },
    compareWithNotice(file) {
      if (state.phase !== "observer-file" || !notice) return;
      const { review, remember, previous } = notice;
      notice = undefined;
      compare(file, { code: review.expected.observerCode, review, remember }, previous);
    },
    compareObserver(file, code) {
      compare(file, { code });
    },
    reset() {
      discard();
      // Remount even an unopened form so a hidden tab drops a typed digest.
      set({ ...initial });
    },
  };
}
