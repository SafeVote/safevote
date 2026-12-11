// The host supplies an independently delivered assignment and the device
// handoff. Only the authenticated presentation may determine the ballot.
import type { BallotClient, BallotInput } from "../../scripts/dev/ballot.ts";
import type { Head, Pins } from "./transport.ts";
import type { Retry, Pending } from "./retry.ts";
import { readPresentation } from "../draft/session.ts";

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
    | "sign"
    | "retry"
    | "recorded"
    | "mismatch"
    | "error";
  title: string;
  question: string;
  options: { id: "yes" | "no"; label: string }[];
  choice: Choice | "unset";
  tracker: string;
  requestDigest: string;
  outsideWindow?: true;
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
  request(): void;
  sign(file: File): void;
  receipt(): void;
  admission(this: void): WitnessedAdmission | undefined;
  retry(): void;
  reset(): void;
}
export interface Assignment {
  pins: Pins;
  input: BallotInput;
  prior: { credential: Uint8Array; evidence: Uint8Array } | null;
  retry: Retry;
}
interface Ports {
  client: BallotClient;
  present(input: BallotInput, nextEvidence?: Uint8Array): Promise<Uint8Array>;
  open(file: File, expected: string): Promise<Assignment>;
  current(pins: Pins): Promise<{ head: Head; history: Uint8Array }>;
  cast(pins: Pins, head: Head, submission: Uint8Array): Promise<Uint8Array>;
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
export function voterSession(ports: Ports, show: (state: State) => void): Actions {
  let state = initial;
  let generation = 0;
  let active: Assignment | undefined;
  let head: Head | undefined;
  let expectedRevision: number | undefined;
  let ticket: { pin: string; code: string; tracker: string; revision: number } | undefined;
  let admission: WitnessedAdmission | undefined;
  let pending: Pending | undefined;
  let handoff:
    | { bytes: Uint8Array; resolve: (bytes: Uint8Array) => void; reject: () => void }
    | undefined;
  function set(next: State) {
    state = next;
    show(state);
  }
  function discard() {
    generation++;
    handoff?.reject();
    handoff = undefined;
    active?.retry.close();
    active = undefined;
    ticket = undefined;
    admission = undefined;
    pending = undefined;
    head = undefined;
    expectedRevision = undefined;
  }
  function run(job: (epoch: number) => Promise<void>) {
    const epoch = generation;
    set({ ...initial, phase: "busy" });
    void job(epoch).catch(() => {
      if (epoch !== generation) return;
      discard();
      set({ ...initial, phase: "error" });
    });
  }
  async function submit(epoch: number) {
    const item = pending,
      assignment = active,
      revision = expectedRevision;
    check(item && assignment && revision !== undefined);
    try {
      const response = await ports.cast(assignment.pins, item.head, item.submission);
      if (epoch !== generation) return;
      // Keep exactly the byte range replayed by the local verifier, even if the
      // transport reuses its buffer while verification or retry cleanup awaits.
      check(response instanceof Uint8Array);
      const length = response.byteLength;
      check(length > 0 && length <= 16 * 1024 * 1024);
      const evidence = new Uint8Array(response.buffer, response.byteOffset, length).slice();
      const { pin, code } = assignment.input;
      const {
        position,
        size,
        revision: recordedRevision,
        tracker,
      } = await ports.client.verifyRecording(
        { pin, code, evidence: evidence.slice() },
        item.tracker,
      );
      check(
        position === item.head.size && size === item.head.size + 1 && recordedRevision === revision,
      );
      if (epoch !== generation) return;
      await assignment.retry.clear(item);
      if (epoch !== generation) return;
      discard();
      admission = { evidence, position };
      ticket = {
        pin: assignment.pins.definition,
        code: assignment.pins.election,
        tracker,
        revision,
      };
      set({ ...initial, phase: "recorded", tracker });
    } catch (error) {
      // A server time refusal cannot prove the fate of an earlier attempt.
      // Keep the exact packet and require witnessed evidence to clear it.
      if (epoch === generation)
        set({
          ...initial,
          phase: "retry",
          ...(error instanceof Error &&
            error.message === "outside-window" && { outsideWindow: true }),
        });
    }
  }
  set(initial);
  return {
    open(file, expected) {
      if (state.phase !== "start") return;
      run(async (epoch) => {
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
        const { input, prior, pins, retry } = assignment;
        const saved = await retry.read();
        if (epoch !== generation) return;
        // Original assignments start at the opening. Replacing a key can
        // precede the first ballot, so use Lean's revision at reissue. On
        // retry the live head may already contain the pending ballot.
        const reissued = prior
          ? readPresentation(
              await ports.client.checkReissue({
                ...input,
                ...prior,
                nextEvidence: input.evidence,
                replacement: input.credential,
              }),
            )
          : undefined;
        if (epoch !== generation) return;
        const revision = reissued?.ballot.revision ?? "1";
        expectedRevision = Number(revision);
        if (saved) {
          pending = saved;
          set({ ...initial, phase: "retry" });
          return;
        }
        const current = await ports.current(pins);
        if (epoch !== generation) return;
        const same =
          current.history.length === input.evidence.length &&
          current.history.every((b, i) => input.evidence[i] === b);
        const { ballot, size, root } =
          same && reissued
            ? reissued
            : readPresentation(await ports.present(input, same ? undefined : current.history));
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
        set({ ...initial, phase: "choose", title: ballot.title, question: contest.title, options });
      });
    },
    select(choice) {
      if (state.phase === "choose" && (choice === null || choice === "yes" || choice === "no"))
        set({ ...state, choice });
    },
    review() {
      if (state.phase === "choose" && state.choice !== "unset") set({ ...state, phase: "review" });
    },
    edit() {
      if (state.phase === "review") set({ ...state, phase: "choose" });
    },
    prepare() {
      const { choice } = state;
      if (state.phase !== "review" || choice === "unset") return;
      run(async (epoch) => {
        const assignment = active,
          before = head;
        check(assignment && before);
        const draft = await ports.client.prepare(assignment.input, choice, async (bytes) => {
          check(epoch === generation);
          const requestDigest = await ports.digest(bytes.slice());
          check(epoch === generation);
          return new Promise<Uint8Array>((resolve, reject) => {
            handoff = { bytes, resolve, reject: () => reject(Error("cancelled")) };
            set({ ...initial, phase: "sign", requestDigest });
          });
        });
        if (epoch !== generation) return;
        const item = { head: before, ...draft };
        await assignment.retry.save(item);
        if (epoch !== generation) return;
        pending = item;
        await submit(epoch);
      });
    },
    request() {
      if (state.phase === "sign" && handoff)
        ports.download(handoff.bytes.slice(), "safevote-test-request.bin");
    },
    sign(file) {
      const current = handoff;
      if (state.phase !== "sign" || !current) return;
      set({ ...initial, phase: "busy" });
      void ports
        .signature(file)
        .then(current.resolve, current.reject)
        .finally(() => {
          if (current === handoff) handoff = undefined;
        });
    },
    receipt() {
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
      if (state.phase === "retry") run(submit);
    },
    reset() {
      discard();
      // Remount even an unopened form so a hidden tab drops a typed digest.
      set({ ...initial });
    },
  };
}
