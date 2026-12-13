import { readAmendmentReview } from "../../clients/typescript/definition-review.ts";
import { readRules, type RuleList } from "./rules.ts";
// Offline synthetic exercise. Only the host owns workers, randomness and
// signing bytes. This session never signs, submits, logs or persists a vote.
import { isPlain, isToken } from "../../clients/typescript/text.ts";
import type { Session } from "../session.ts";

export interface Option {
  readonly id: string;
  readonly title: string;
}
export interface Contest extends Option {
  readonly votesAllowed: number;
  readonly options: readonly Option[];
}
export interface Ballot {
  readonly rules: RuleList;
  readonly title: string;
  readonly styleId: string;
  readonly revision: string;
  readonly state: number;
  readonly contests: readonly Contest[];
}
// A missing contest is unanswered. Only an explicit skip creates an empty list.
export type Selection = readonly [string, readonly string[]];
export interface State {
  readonly status:
    | "opening"
    | "loading"
    | "choosing"
    | "preparing"
    | "review"
    | "retiring"
    | "refreshing"
    | "reissued"
    | "done"
    | "error";
  readonly ballot: Ballot | null;
  readonly selections: readonly Selection[];
  readonly ready: boolean;
  readonly updated: boolean;
  readonly reason: "presentation" | "preparation" | "retirement" | "refresh" | null;
}
export type Intent =
  | {
      type:
        | "start"
        | "startUpdate"
        | "startReissue"
        | "useReplacement"
        | "prepare"
        | "edit"
        | "confirm"
        | "cancel"
        | "reset"
        | "background";
    }
  | { type: "toggle"; contest: string; option: string }
  | { type: "skip"; contest: string };
interface Draft {
  cancel(): Promise<void>;
}
const scenarios = {
  start: "standard",
  startUpdate: "amendment",
  startReissue: "reissue",
  useReplacement: "replacement",
} as const;
export type Scenario = (typeof scenarios)[keyof typeof scenarios];
export interface Ports {
  present(signal: AbortSignal, scenario: Scenario): Promise<Uint8Array>;
  // Only the host's verified transition between credentials can return this marker.
  refresh(presentation: Uint8Array, signal: AbortSignal): Promise<Uint8Array | "reissued">;
  prepare(
    presentation: Uint8Array,
    selections: readonly Selection[],
    signal: AbortSignal,
  ): Promise<Draft>;
}

// Lean authenticates the election. Check the transport and display shape
// before showing anything, retaining the original bytes for preparation.
function check(condition: unknown): asserts condition {
  if (!condition) throw Error("presentation");
}
function object(x: unknown, count: number): asserts x is Record<string, unknown> {
  check(
    x !== null && typeof x === "object" && !Array.isArray(x) && Object.keys(x).length === count,
  );
}
function id(x: unknown): string {
  check(typeof x === "string" && isToken(x));
  return x;
}
function label(x: unknown): string {
  check(
    typeof x === "string" &&
      x.trim().length &&
      x.isWellFormed() &&
      isPlain(x) &&
      !x.includes("\u007f"),
  );
  return x;
}
function number(x: unknown, min: number, max: number): x is number {
  return typeof x === "number" && Number.isSafeInteger(x) && x >= min && x <= max;
}
function decimal(x: unknown, max: number): x is string {
  return typeof x === "string" && /^[1-9][0-9]*$/.test(x) && number(Number(x), 1, max);
}
function ordered<T extends Option>(
  values: unknown,
  limit: number,
  decode: (x: unknown) => T,
): readonly T[] {
  check(Array.isArray(values) && values.length > 0 && values.length <= limit);
  const ids = new Set<string>();
  const indices = new Set<number>();
  return Object.freeze(
    values.map((value: unknown) => {
      const item = decode(value);
      check(!ids.has(item.id));
      ids.add(item.id);
      check(typeof value === "object" && value && "canonicalIndex" in value);
      const index = value.canonicalIndex;
      check(number(index, 0, values.length - 1) && !indices.has(index));
      indices.add(index);
      return Object.freeze(item);
    }),
  );
}
function snapshot(bytes: Uint8Array): Uint8Array {
  check(bytes instanceof Uint8Array && bytes.length > 0 && bytes.length <= 16 * 1024 * 1024);
  return new Uint8Array(bytes);
}
function readBallot(bytes: Uint8Array): Ballot {
  return readPresentation(bytes).ballot;
}
export type PresentationSigner = "hybrid" | { readonly credentialId: string };
export function readPresentation(
  bytes: Uint8Array,
  expected?: { definition: string; election: string },
  signer?: PresentationSigner,
): {
  ballot: Ballot;
  root: string;
  size: number;
} {
  const x: unknown = JSON.parse(
    new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes),
  );
  const platform = typeof signer === "object";
  object(x, platform ? 19 : 17);
  if (platform)
    check(
      x["signer"] === "webauthn-es256" &&
        /^[a-f0-9]{64}$/.test(signer.credentialId) &&
        x["credentialId"] === signer.credentialId,
    );
  else check(!("signer" in x) && !("credentialId" in x));
  if (expected)
    check(x["definitionPin"] === expected.definition && x["electionCode"] === expected.election);
  check(x["version"] === 3 && x["mode"] === "test");
  for (const key of ["definitionPin", "electionCode", "definition", "stateDigest", "root"]) {
    const value = x[key];
    check(typeof value === "string" && /^[a-f0-9]{64}$/.test(value));
  }
  const size = x["size"],
    state = x["state"],
    revision = x["revision"];
  check(number(size, 1, 256) && number(state, 0, size) && decimal(revision, size + 1));
  let remaining = 2048;
  const contests = ordered(x["contests"], 256, (c): Contest => {
    object(c, 7);
    const kind = c["kind"],
      variation = c["variation"];
    check(kind === "measure" || kind === "candidate");
    check(variation === "approval" || variation === "plurality" || variation === "n-of-m");
    const options = ordered(c["options"], Math.min(remaining, 1024), (o): Option => {
      object(o, 5);
      const ref = o["candidateId"];
      if (o["kind"] === "candidate" || o["kind"] === "write-in") {
        check(kind === "candidate");
        id(ref);
      } else
        check(
          ref === null && (o["kind"] === "blank" || (o["kind"] === "choice" && kind === "measure")),
        );
      return { id: id(o["id"]), title: label(o["title"]) };
    });
    remaining -= options.length;
    const votes = c["votesAllowed"];
    check(decimal(votes, options.length));
    return { id: id(c["id"]), title: label(c["title"]), votesAllowed: Number(votes), options };
  });
  const ballot = Object.freeze({
    rules: Object.freeze({
      ...readRules(x["rules"], platform ? "webauthn-es256" : signer),
      review: readAmendmentReview(x, state),
    }),
    title: label(x["title"]),
    styleId: id(x["styleId"]),
    state,
    revision,
    contests,
  });
  const root = x["root"];
  check(typeof root === "string");
  return { ballot, root, size };
}

const blank: State = Object.freeze({
  status: "opening",
  ballot: null,
  selections: Object.freeze([]),
  ready: false,
  updated: false,
  reason: null,
});

function choose(state: State, intent: Extract<Intent, { type: "toggle" | "skip" }>): State {
  const ballot = state.ballot;
  const contest = ballot?.contests.find((c) => c.id === intent.contest);
  if (!ballot?.rules.known || !contest) return state;
  const answers = new Map(state.selections);
  const old = answers.get(contest.id);
  let selected: string[] = [];
  if (intent.type === "toggle") {
    if (!contest.options.some((o) => o.id === intent.option)) return state;
    if (contest.votesAllowed === 1) {
      if (old?.includes(intent.option)) return state;
      selected = [intent.option];
    } else {
      const next = new Set(old);
      if (!next.delete(intent.option)) {
        if (next.size >= contest.votesAllowed) return state;
        next.add(intent.option);
      }
      selected = contest.options.filter((o) => next.has(o.id)).map((o) => o.id);
    }
  } else if (old?.length === 0) return state;
  // Removing the last check is not the explicit decision to skip.
  if (intent.type === "toggle" && !selected.length) answers.delete(contest.id);
  else answers.set(contest.id, Object.freeze(selected));
  const selections: Selection[] = [];
  for (const c of ballot.contests) {
    const ids = answers.get(c.id);
    if (ids) selections.push(Object.freeze([c.id, ids] as const));
  }
  return {
    ...state,
    selections: Object.freeze(selections),
    ready: selections.length === ballot.contests.length,
  };
}

export function createSession(ports: Ports): Session<State, Intent> {
  const listeners = new Set<(state: State) => void>();
  let current = blank;
  let presentation: Uint8Array | null = null;
  let expectsReissue = false;
  let draft: Draft | null = null;
  let active: AbortController | null = null;
  function publish(next: State) {
    if (next === current) return current;
    current = Object.freeze(next);
    for (const listener of listeners) listener(current);
    return current;
  }
  async function discard(old: Draft) {
    // The worker is also aborted. A late or already-consumed token must
    // never replace a state reached after reset, even if its cancel fails.
    try {
      await old.cancel();
    } catch {
      /* already detached */
    }
  }
  function clear(reason: State["reason"] = null) {
    const previous = active,
      old = draft;
    active = null;
    draft = null;
    presentation = null;
    expectsReissue = false;
    previous?.abort();
    if (old) void discard(old);
    return publish(reason ? { ...blank, status: "error", reason } : blank);
  }

  // Cancellation unblocks send even if a host port ignores its signal.
  // The operation identity prevents a late response replacing a later run.
  async function run(
    op: AbortController,
    status: "loading" | "preparing" | "retiring" | "refreshing",
    reason: NonNullable<State["reason"]>,
    work: () => Promise<void>,
  ): Promise<State> {
    active = op;
    const stopped = new Promise<void>((resolve) =>
      op.signal.addEventListener("abort", () => resolve(), { once: true }),
    );
    publish(
      status === "retiring"
        ? { ...blank, status }
        : { ...current, status, reason: null, ready: false },
    );
    if (active !== op && status !== "retiring") return current;
    await Promise.race([
      stopped,
      work().catch(() => {
        if (active === op) clear(reason);
      }),
    ]);
    return current;
  }

  async function send(intent: Intent): Promise<State> {
    switch (intent.type) {
      case "background":
      case "reset":
        return clear();
      case "cancel":
        return active || current.status === "reissued" ? clear() : current;
      case "start":
      case "startUpdate":
      case "startReissue":
      case "useReplacement": {
        if (intent.type === "useReplacement") {
          if (current.status !== "reissued") return current;
        } else if (!["opening", "error", "done"].includes(current.status)) return current;
        const scenario = scenarios[intent.type];
        const op = new AbortController();
        return run(op, "loading", "presentation", async () => {
          const bytes = await ports.present(op.signal, scenario);
          if (active !== op) return;
          presentation = snapshot(bytes);
          const ballot = readBallot(presentation);
          expectsReissue = scenario === "reissue";
          active = null;
          publish({ ...blank, status: "choosing", ballot });
        });
      }
      case "toggle":
      case "skip":
        return current.status === "choosing" ? publish(choose(current, intent)) : current;
      case "prepare": {
        if (current.status !== "choosing" || !current.ready || !presentation) return current;
        const bytes = presentation.slice(),
          selections = current.selections;
        const op = new AbortController();
        return run(op, "preparing", "preparation", async () => {
          const result = await ports.prepare(bytes, selections, op.signal);
          if (active !== op) return discard(result);
          check(result && typeof result.cancel === "function");
          draft = result;
          publish({ ...current, status: "review" });
        });
      }
      case "edit":
      case "confirm": {
        if (current.status !== "review" || !active || !draft || !presentation) return current;
        const op = active,
          old = draft,
          shown = presentation;
        draft = null;
        const resume =
          intent.type === "edit" ? { ...current, status: "choosing" as const, ready: true } : null;
        if (!resume) presentation = null;
        await run(op, "retiring", "retirement", async () => old.cancel());
        if (active !== op) return current;
        active = null;
        op.abort();
        if (resume) return publish(resume);

        // The host verifies continuity. Even a change outside the displayed
        // labels invalidates the entire review, including explicit skips.
        const refresh = new AbortController();
        return run(refresh, "refreshing", "refresh", async () => {
          const bytes = await ports.refresh(shown.slice(), refresh.signal);
          if (active !== refresh) return;
          if (bytes === "reissued") {
            check(expectsReissue);
            expectsReissue = false;
            active = null;
            // Never carry a ballot or answers across credentials. Only an
            // explicit request may load the independently authorized ballot.
            publish({ ...blank, status: "reissued" });
            return;
          }
          check(!expectsReissue);
          const next = snapshot(bytes);
          if (shown.length === next.length && shown.every((byte, i) => byte === next[i])) {
            active = null;
            publish({ ...blank, status: "done" });
            return;
          }
          const ballot = readBallot(next);
          presentation = next;
          active = null;
          publish({ ...blank, status: "choosing", updated: true, ballot });
        });
      }
      default:
        return current;
    }
  }
  return {
    state: () => current,
    send,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}
