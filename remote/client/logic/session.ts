/* What the voter site does. A view hands it what the voter asked for, and it answers with the
   state to show. It reaches the service, the device and the protocol library through the ports
   it is given and through nothing else. docs/interfaces.md has the rules.

   Only the signed envelope leaves this session. The voting key, the passphrase and the openings
   of a sealed ballot stay in here: none of them is put in a state or written to the log. */
import type { Picked, Session } from "../../../ui/session.ts";
import type {
  Credential,
  CredentialFile,
  Draft,
  Election,
  Envelope,
  Receipt,
} from "../../protocol.ts";
import type { RecountSummary } from "../../recount.ts";
import { codeValue, isCode } from "../format.ts";
import type { Address, Box, Count, Log, Ports, Verifier } from "./ports.ts";
import { isErrorCode } from "./shape.ts";
import type {
  Common,
  Contest,
  ErrorCode,
  Failure,
  Field,
  Intent,
  Organizer,
  Problem,
  Progress,
  Question,
  SavedCause,
  Spot,
  State,
  Tally,
  Task,
  Unsaved,
} from "./state.ts";
import { untilStopped } from "./recount.ts";
import { checkedDraft, discardDraft, sameInstance } from "./lifetime.ts";
import { createTrail, type Stop, type Trail } from "./trail.ts";

type Kind = Intent["type"];
type Work = Exclude<Progress["work"], "checking-ballots">;
type Action = () => void | Promise<void>;

/** What the session keeps up to date on every screen. A screen supplies the rest. */
type Kept = Exclude<keyof Common, "task" | "step">;
type Without<Whole, Keys extends PropertyKey> = Whole extends unknown ? Omit<Whole, Keys> : never;
/** What one screen shows: its name, its task and step, and what it alone has. */
type Scene = Without<State, Kept>;

/** One thing the screen in view lets the voter ask for. */
interface Offer {
  readonly type: Kind;
  /** What the progress line says while it is carried out. */
  readonly progress: Progress | null;
  /** The failure to report when the cause has no words of its own. */
  readonly fallback: ErrorCode;
  /** True for a change to a field. It is taken at once and locks nothing. */
  readonly quiet: boolean;
  readonly run: (intent: Intent) => void | Promise<void>;
}

function offer<Type extends Kind>(
  type: Type,
  run: (intent: Extract<Intent, { readonly type: Type }>) => void | Promise<void>,
  options: { progress?: Work; fallback?: ErrorCode; quiet?: boolean } = {},
): Offer {
  const mine = (intent: Intent): intent is Extract<Intent, { readonly type: Type }> =>
    intent.type === type;
  return {
    type,
    progress: options.progress === undefined ? null : { work: options.progress },
    fallback: options.fallback ?? "fallback",
    quiet: options.quiet === true,
    run: (intent) => (mine(intent) ? run(intent) : undefined),
  };
}

/** A failed check on what the voter entered. Each problem names the field it belongs to. */
class Invalid extends Error {
  readonly problems: readonly Problem[];
  constructor(found: readonly Problem[], cause?: unknown) {
    super("invalid-entry", { cause });
    this.problems = found;
  }
}
/** Fail the running action with one problem, shown at its field. */
function invalid(problem: Problem, cause?: unknown): never {
  throw new Invalid([problem], cause);
}
/** This service has published no result yet. `closes` is when voting closes or closed. */
class Unpublished extends Error {
  readonly closed: boolean;
  readonly closes: number;
  constructor(closed: boolean, closes: number) {
    super("unpublished");
    this.closed = closed;
    this.closes = closes;
  }
}

/** Why the voter is looking at a ballot that was saved and has no receipt yet. */
type SendProblem =
  | "saved"
  | "waiting"
  | "retry"
  | "invalid-receipt"
  | "wrong-receipt"
  | "outside-window"
  | "revision-conflict"
  | "busy"
  | "other";
const sendProblems = [
  "retry",
  "invalid-receipt",
  "wrong-receipt",
  "outside-window",
  "revision-conflict",
  "busy",
] as const satisfies readonly SendProblem[];
const outcomes = [
  "counted",
  "superseded",
  "outside-close",
  "slot-conflict",
  "not-requested",
] as const;

/** A value this step cannot run without. Its absence is a programming error. */
function held<T>(value: T | undefined, name: string): T {
  if (value === undefined) throw Error("missing-" + name);
  return value;
}
const list = (value: unknown): value is unknown[] => Array.isArray(value);
const isReceipt = (value: unknown): value is Receipt =>
  list(value) && value.length === 5 && value.every((part) => typeof part === "string");
// The signature check that follows covers the ballot contents.
const isEnvelope = (value: unknown): value is Envelope =>
  list(value) &&
  value.length === 2 &&
  typeof value[1] === "string" &&
  list(value[0]) &&
  value[0].length === 3 &&
  typeof value[0][0] === "string" &&
  typeof value[0][1] === "string" &&
  list(value[0][2]);
const codeOf = (cause: unknown): string => (cause instanceof Error ? cause.message : "");
const within = (index: number, length: number): boolean =>
  Number.isInteger(index) && index >= 0 && index < length;
const contestOf = (race: Election["contests"][number]): Contest => ({
  name: race.name,
  choices: [...race.choices],
});

/** The organizer a directory names, if it is a site a voter can safely be sent to. */
function organizerOf(directory: unknown): Organizer | null {
  const named =
    typeof directory === "object" && directory !== null && "organizerUrl" in directory
      ? directory.organizerUrl
      : undefined;
  if (typeof named !== "string") return null;
  let url: URL;
  try {
    url = new URL(named);
  } catch {
    // Not an address.
    return null;
  }
  const loopback = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  if (
    url.username ||
    url.password ||
    !(url.protocol === "https:" || (loopback && url.protocol === "http:"))
  )
    return null;
  return { site: url.href, registration: new URL("/register", url).href };
}

/** How an unlocked key goes on: what to say, and what is already known of its ballot. */
interface Resumed {
  readonly notice?: "passkey-saved";
  /** True when the service holds a ballot from this key whose receipt is not ready. */
  readonly waiting?: boolean;
  /** True after the close, when the key only fetches a receipt. */
  readonly recover: boolean;
}

/** Use the storage of the device. Whatever it refuses is the same failure to a voter. */
function stored<T>(action: () => T): T {
  try {
    return action();
  } catch (cause) {
    // Storage that is blocked, full or missing.
    throw Error("local-storage", { cause });
  }
}
/** Leaving a screen loses nothing unless the screen says otherwise. */
const nothingAtStake = (): Unsaved | null => null;
/** Nobody follows the work under way. */
const unfollowed = (): void => undefined;

/** The archive has the ballot and has not confirmed its copy yet. */
const waiting: unique symbol = Symbol("waiting");

type PlaceKind = "home" | "open" | "unlock" | "ballot" | "after" | "check" | "key";
/** A screen the voter can return to. Back, a swipe or a phone's back key moves between them. */
interface Place extends Stop {
  readonly kind: PlaceKind;
  /** Shows the screen. */
  readonly show: Action;
  /** A screen that only leads onward. The next screen takes its entry in history. */
  readonly passing: boolean;
  /** What the progress line says while the voter is taken there. */
  readonly progress: Progress | null;
}
function place(
  kind: PlaceKind,
  show: Action,
  options: { alive?: () => boolean; address?: Address; passing?: boolean; progress?: Work } = {},
): Place {
  return {
    kind,
    show,
    passing: options.passing === true,
    alive: options.alive ?? (() => true),
    address: options.address ?? null,
    progress: options.progress === undefined ? null : { work: options.progress },
  };
}
/** Only the active screen may hold a credential or passphrase for retry. Leave a
 * position in the trail, with no way to re-enter it or retain its actions. */
function thisVisitOnly(kind: "unlock" | "after"): Place {
  return place(kind, () => undefined, { alive: () => false, passing: true });
}
/** The address without an election, and with one. A reload opens what the address names. */
const bare: Address = { election: null };
const linkTo = (code: string): Address => ({ election: code });

export function createSession(ports: Ports): Session<State, Intent> {
  // An assertion of the library can only be called through a name whose type is written out.
  const box: Box = ports.box,
    verifier: Verifier = ports.verifier,
    count: Count = ports.count;
  const offline = ports.history.offline;
  /** The log of the host. One that fails has nowhere left to say so, and the voter does not pay for it. */
  const log: Log = {
    defect(cause) {
      try {
        ports.log.defect(cause);
      } catch {
        // Nowhere left to say so.
      }
    },
    refusal(cause) {
      try {
        ports.log.refusal(cause);
      } catch {
        // Nowhere left to say so.
      }
    },
  };

  let e: Election | undefined,
    credential: Credential | undefined,
    revision = 1;
  let marks: number[] | undefined, draft: Draft | undefined, ticket: Receipt | undefined;
  /** The election this session has checked against its code, once there is one. */
  let known: Election | undefined;
  /** The code a form starts with: the one in use, or the one last entered. */
  let fingerprint = "";
  /** The service clock minus this device's clock in milliseconds, from the last election reply. */
  let skew = 0;
  /** Counts ballots handed over for sending, so Back cannot return into a finished one. */
  let journey = 0;
  const savedReceipts = new WeakSet<Receipt>();
  /** What the marking screen shows when the voter returns to it from the review. */
  let returning: { notice?: "draft-matched"; contest?: number } = {};

  function clear(): void {
    credential = undefined;
    draft = discardDraft(draft);
    marks = undefined;
  }
  const election = (): Election => held(e, "election");
  /** The code in the address, if it is one. */
  function linkedCode(): string | undefined {
    const code = ports.history.linked()?.toLowerCase();
    return code !== undefined && isCode(code) ? code : undefined;
  }

  /* The state, and how it changes. */

  const homeScene = (code: string, codeOpen: boolean): Scene => ({
    screen: "home",
    task: "vote",
    step: null,
    offline,
    code,
    codeOpen,
  });
  const checkScene = (code: string): Scene => ({
    screen: "check",
    task: "verify",
    step: null,
    offline,
    code,
    selected: ticket !== undefined,
  });
  // Until the host says that the page has opened, the first screen is shown with everything locked.
  const linked = offline ? undefined : linkedCode();
  const firstScene: Scene = offline
    ? checkScene("")
    : linked === undefined
      ? homeScene("", false)
      : { screen: "opening", task: "vote", step: null };
  let state: State = {
    ...firstScene,
    visit: 0,
    busy: true,
    progress: linked === undefined ? null : { work: "checking-link" },
    problems: [],
    failure: null,
    question: null,
    attention: { turn: 0, to: { part: "heading" } },
    unsaved: null,
    organizer: null,
  };
  /** What the screen in view lets the voter ask for. */
  let offers: readonly Offer[] = [];
  /** What leaving the screen in view would lose, apart from the marks of a ballot. */
  let atStake: () => Unsaved | null = nothingAtStake;
  const listeners = new Set<(state: State) => void>();

  function emit(next: State): void {
    state = next;
    for (const listener of listeners) {
      try {
        listener(next);
      } catch (cause) {
        log.defect(cause);
      }
    }
  }
  const unsaved = (): Unsaved | null =>
    atStake() ?? (marks?.some((choice) => choice >= 0) ? "ballot" : null);
  /**
   * Change what every screen has. What leaving would lose stays as the screen last said, since
   * it goes with what the screen alone has.
   */
  function change(part: Partial<Pick<Common, Exclude<Kept, "visit" | "unsaved">>>): void {
    emit({ ...state, ...part });
  }
  /** Show a screen afresh: nothing is wrong yet, and attention goes to its heading or to `to`. */
  function show(
    scene: Scene,
    offered: readonly Offer[] = [],
    stake: () => Unsaved | null = nothingAtStake,
    to: Spot = { part: "heading" },
  ): void {
    offers = offered;
    atStake = stake;
    emit({
      ...scene,
      visit: state.visit + 1,
      busy: state.busy,
      progress: state.progress,
      problems: [],
      failure: null,
      question: null,
      attention: { turn: state.attention.turn + 1, to },
      unsaved: unsaved(),
      organizer: state.organizer,
    });
  }
  /**
   * The screen in view has changed what it alone has. Everything else stays as it is, but for
   * the problems when a changed field withdraws one.
   */
  function redraw(scene: Scene, problems: readonly Problem[] = state.problems): void {
    emit({
      ...scene,
      visit: state.visit,
      busy: state.busy,
      progress: state.progress,
      problems,
      failure: state.failure,
      question: state.question,
      attention: state.attention,
      unsaved: unsaved(),
      organizer: state.organizer,
    });
  }
  /** The fields of a screen. A problem at one of them is withdrawn when the voter changes it. */
  const edits = (...fields: readonly Field[]): Offer =>
    offer(
      "field.edit",
      (intent) => {
        if (!fields.includes(intent.field)) return;
        const left = state.problems.filter((one) => one.field !== intent.field);
        if (left.length !== state.problems.length) change({ problems: left });
      },
      { quiet: true },
    );

  /* One thing at a time. */

  /** True while an intent is being carried out or the voter is moving through history. */
  let active = false;
  let checking: AbortController | undefined;
  let started = false;
  let job: Promise<void> = Promise.resolve();
  /** Tells whoever follows the job that it waits for an answer. */
  let pause: () => void = unfollowed;
  let answer: ((proceed: boolean) => void) | null = null;

  const settled = (): Promise<State> => Promise.resolve(state);
  /**
   * Resolves with the state when the work is done or asks a question, whichever is first. The
   * work is started here, after the way to say that it waits is in place: it may ask at once.
   */
  function follow(start: () => Promise<void>): Promise<State> {
    return new Promise((resolve) => {
      const release = (): void => resolve(state);
      pause = release;
      void start().then(release);
    });
  }
  function begin(work: () => Promise<void>): Promise<State> {
    active = true;
    const run = async (): Promise<void> => {
      try {
        await work();
      } catch (cause) {
        // Every action reports its own failures. Anything that escapes is a defect.
        log.defect(cause);
        if (state.busy) change({ busy: false, progress: null });
      }
      active = false;
    };
    return follow(() => {
      job = run();
      return job;
    });
  }
  /** Put a question to the voter. The intent that raised it resolves now, and the answer goes on. */
  function ask(question: Question): Promise<boolean> {
    return new Promise((resolve) => {
      answer = resolve;
      change({ question });
      pause();
    });
  }
  /** What a failure leaves on screen: the problems at their fields, or its message, and where to look. */
  function failed(
    cause: unknown,
    intent: Kind | null,
    fallback: ErrorCode,
  ): Pick<Common, "problems" | "failure" | "attention"> {
    const turn = state.attention.turn + 1;
    if (cause instanceof Invalid) {
      const [only] = cause.problems;
      const to: Spot =
        cause.problems.length !== 1 || only === undefined
          ? { part: "problems" }
          : only.field === "contest"
            ? { part: "contest", contest: only.contest }
            : { part: "field", field: only.field };
      return { problems: cause.problems, failure: null, attention: { turn, to } };
    }
    let failure: Failure;
    if (cause instanceof Unpublished)
      failure = {
        intent,
        code: cause.closed ? "result-after-close" : "result-before-close",
        closes: cause.closes,
      };
    else {
      const code = codeOf(cause);
      // An unlisted failure is a defect or an unexpected reply. Keep its cause for whoever looks.
      if (!isErrorCode(code)) log.defect(cause);
      failure = { intent, code: isErrorCode(code) ? code : fallback };
    }
    return { problems: [], failure, attention: { turn, to: { part: "failure" } } };
  }
  /** Carry out one intent. The controls are locked until it is done, and what fails is shown. */
  async function perform(
    type: Kind,
    progress: Progress | null,
    fallback: ErrorCode,
    action: Action,
  ): Promise<void> {
    const visit = state.visit;
    if (type === "result.check") checking = new AbortController();
    change({ busy: true, progress, problems: [], failure: null });
    let outcome: Partial<Pick<Common, "problems" | "failure" | "attention">> = {};
    try {
      if (checking) await untilStopped(checking.signal, async () => action());
      else await action();
    } catch (cause) {
      // The control that failed may have left with its screen.
      outcome = failed(cause, state.visit === visit ? type : null, fallback);
    }
    checking = undefined;
    change({ busy: false, progress: null, ...outcome });
  }
  /** Show the screen of a place from inside an action, as an action of its own would. */
  async function display(stop: Place): Promise<void> {
    change({ progress: stop.progress, problems: [], failure: null });
    try {
      await stop.show();
    } catch (cause) {
      change(failed(cause, null, "fallback"));
    }
  }
  /** Say what the action under way is doing now. */
  function working(work: Progress): void {
    change({ progress: work });
  }

  /* The service and the device. */

  /**
   * Resolves to the reply, or to `waiting` while an archive copy is outstanding, and to the time
   * the service put on the reply.
   */
  async function exchange(
    path: "/election" | "/directory" | "/status" | "/cast",
    data?: unknown,
    signal?: AbortSignal,
  ): Promise<[value: unknown, served: number | null]> {
    const reply = await ports.service.ask(path, data, signal);
    const fields = typeof reply.value === "object" && reply.value !== null ? reply.value : {};
    if (reply.status === 202) {
      if (
        (path === "/cast" || path === "/status") &&
        "state" in fields &&
        fields.state === "pending"
      )
        return [waiting, reply.served];
      throw Error(path === "/cast" ? "retry" : "invalid-status");
    }
    if (reply.status < 200 || reply.status > 299)
      throw Error("error" in fields && typeof fields.error === "string" ? fields.error : "");
    return [reply.value, reply.served];
  }
  async function request(
    path: "/directory" | "/status" | "/cast",
    data?: unknown,
  ): Promise<unknown> {
    const [value] = await exchange(path, data);
    return value;
  }
  /** The content of a small file the voter picked, as JSON. A problem is reported at its field. */
  async function load(file: Picked, problem: Problem, signal?: AbortSignal): Promise<unknown> {
    if (file.size > 16384) invalid(problem);
    try {
      return JSON.parse(await ports.files.text(file, signal));
    } catch (cause) {
      // The file is not JSON, or the device could no longer read it.
      if (cause instanceof SyntaxError || codeOf(cause) === "unreadable-file")
        invalid(problem, cause);
      throw cause;
    }
  }
  /**
   * A receipt file is named after its election and the day the ballot was received, so it can be
   * found again. The host chooses the name and says what it was.
   */
  function saveReceipt(vote: Election, r: Receipt): string {
    const name = ports.files.save({
      kind: "receipt",
      election: vote.title,
      received: Number(r[2]),
      content: r,
    });
    savedReceipts.add(r);
    return name;
  }
  /* The copy of one voter's authorized ballot that is kept for sending again. */
  const readPending = (vote: Election, voter: string): string | null =>
    stored(() => ports.saved.read(vote.pin, voter));
  const writePending = (vote: Election, voter: string, packet: Envelope): void =>
    stored(() => ports.saved.write(vote.pin, voter, JSON.stringify(packet)));
  const removePending = (vote: Election, voter: string): void =>
    stored(() => ports.saved.remove(vote.pin, voter));
  const vaultAvailable = (): boolean => !offline && ports.vault.available();

  /* History. Every screen the voter can return to is a place. */

  /** True until the next ballot is handed over for sending. */
  function sameJourney(): () => boolean {
    const mine = journey;
    return () => journey === mine;
  }
  /** True while the voting key that is unlocked now stays unlocked. */
  function sameKey(): () => boolean {
    return sameInstance(() => credential);
  }
  /** True while the ballot being marked now is still the one in hand. */
  function sameBallot(): () => boolean {
    const keyOpen = sameKey(),
      chosen = sameInstance(() => marks);
    return () => keyOpen() && chosen();
  }
  const places = {
    home: (expand = false): Place => place("home", () => home(expand), { address: bare }),
    open: (code: string): Place =>
      place("open", () => reopen(code), { address: linkTo(code), progress: "checking-link" }),
    unlock: (vote: Election, recover: boolean): Place =>
      place(
        "unlock",
        () => {
          e = vote;
          return unlock({ recover });
        },
        { alive: sameJourney(), address: linkTo(vote.pin) },
      ),
    marking: (): Place =>
      place(
        "ballot",
        () => {
          const options = returning;
          returning = {};
          mark(options);
        },
        { alive: sameBallot() },
      ),
    review: (): Place => {
      const current = sameBallot(),
        prepared = sameInstance(() => draft);
      return place("ballot", review, {
        alive: () => current() && prepared(),
      });
    },
    /** A saved ballot that still has no receipt. */
    saved: (packet: Envelope, vote: Election): Place =>
      place(
        "after",
        () => {
          e = vote;
          retry(packet, "saved");
        },
        { passing: true },
      ),
    receipt: (r: Receipt, vote: Election): Place =>
      place(
        "after",
        () => {
          e = vote;
          receiptPage(r, { origin: "sent" });
        },
        { alive: () => ticket === r },
      ),
    verify: (): Place => place("check", verify, { address: bare }),
    enroll: (): Place => place("key", enroll, { address: bare }),
  };
  /** The screen the address names: the check from disk, a linked election, or the start. */
  function stray(): Place {
    if (offline) return places.verify();
    const code = linkedCode();
    return code === undefined ? places.home() : places.open(code);
  }
  const trail: Trail<Place> = createTrail<Place>({
    history: ports.history,
    log,
    // Moving between marking and review keeps every mark, so nothing is asked.
    mayLeave: (target) =>
      trail.current()?.kind === "ballot" && target.kind === "ballot"
        ? Promise.resolve(true)
        : mayLeave(),
    stray,
    enter: (stop) => perform("history.moved", stop.progress, "fallback", stop.show),
  });
  /** Go on to the next screen. It takes the entry of a passing screen and follows any other. */
  function forward(next: Place): void {
    if (trail.current()?.passing) trail.replace(next);
    else trail.push(next);
  }
  /** Take the voter back to the nearest earlier place that is wanted, or to `fallback`. */
  async function back(wanted: PlaceKind, fallback: Place): Promise<void> {
    await display(await trail.back((earlier) => earlier.kind === wanted, fallback));
  }
  /** Ask first when leaving now would lose something. False when the voter chooses to stay. */
  async function mayLeave(): Promise<boolean> {
    const lost = state.unsaved;
    if (lost === null) return true;
    return ask(
      lost === "files" ? "leave-files" : lost === "receipt" ? "leave-receipt" : "leave-ballot",
    );
  }
  /** Leave for another task, unless the voter chooses to stay with what is unsaved. */
  async function depart(next: Place): Promise<void> {
    if (!(await mayLeave())) return;
    forward(next);
    await next.show();
  }
  function choose(task: Task): Place | undefined {
    if (task === "vote") return known && !offline ? places.open(known.pin) : places.home();
    if (task === "verify") return places.verify();
    if (task === "enroll") return places.enroll();
    return undefined;
  }

  /* Finding the election. */

  /** Read an election code from a file the voter picked, for the form to show. */
  async function importCode(file: Picked, filled: (code: string) => void): Promise<void> {
    if (file.size > 512) invalid({ field: "code", reason: "bad-code" });
    const code = codeValue(await ports.files.text(file));
    if (!isCode(code)) invalid({ field: "code", reason: "bad-code" });
    filled(code);
  }
  function home(expand = false): void {
    clear();
    ticket = undefined;
    show(
      homeScene(fingerprint, expand || fingerprint !== ""),
      offline
        ? []
        : [
            offer(
              "election.find",
              (intent) => {
                const code = codeValue(intent.code);
                redraw(homeScene(code, true));
                return find(code);
              },
              { progress: "checking-code", fallback: "election-pin-mismatch" },
            ),
            offer(
              "code.import",
              (intent) => importCode(intent.file, (code) => redraw(homeScene(code, true))),
              { progress: "reading-code", fallback: "bad-code" },
            ),
            edits("code"),
          ],
    );
  }
  /**
   * Load the election this service runs and accept it only under the given code. The reply also
   * says what time the service thinks it is.
   */
  async function adopt(code: string, signal?: AbortSignal): Promise<void> {
    const [reply, served] = await exchange("/election", undefined, signal);
    signal?.throwIfAborted();
    const [provided, config] = list(reply) ? reply : [];
    if (provided !== code) throw Error("election-pin-mismatch");
    const adopted = await box.election(code, config);
    signal?.throwIfAborted();
    e = known = adopted;
    fingerprint = code;
    skew = served === null ? 0 : served - ports.clock.now();
  }
  async function find(code: string): Promise<void> {
    if (!isCode(code)) invalid({ field: "code", reason: "bad-code" });
    try {
      await adopt(code);
    } catch (cause) {
      if (codeOf(cause) === "election-pin-mismatch")
        invalid({ field: "code", reason: "election-pin-mismatch" }, cause);
      throw cause;
    }
    forward(places.open(code));
    openScreen();
  }
  /** Show the election a link or an earlier screen names, loading it first if this session has not. */
  async function reopen(code: string): Promise<void> {
    if (known?.pin === code) {
      e = known;
      fingerprint = code;
      return openScreen();
    }
    clear();
    ticket = undefined;
    show({ screen: "opening", task: "vote", step: null });
    try {
      await adopt(code);
    } catch (cause) {
      return openFailed(code, cause);
    }
    openScreen();
  }
  function openFailed(code: string, cause: unknown): void {
    const reason = codeOf(cause);
    // The same link gives the same answer, so trying again is offered for other failures only.
    const mismatch = reason === "election-pin-mismatch";
    // Anything else is a defect or an unexpected reply. Keep its cause for whoever looks.
    if (!mismatch && reason !== "connection") log.defect(cause);
    fingerprint = code;
    show(
      {
        screen: "open-failed",
        task: "vote",
        step: null,
        reason: mismatch ? "mismatch" : reason === "connection" ? "connection" : "other",
      },
      [
        ...(mismatch
          ? []
          : [offer("election.reload", () => reopen(code), { progress: "checking-link" })]),
        offer("code.enter", () => {
          forward(places.home(true));
          home(true);
        }),
      ],
    );
  }
  /** Forget the election in hand and return to the first screen. */
  function startOver(): void {
    forward(places.home());
    known = undefined;
    fingerprint = "";
    home();
  }
  /** Where the service clock stands in the voting window. Intake decides for itself when a ballot arrives. */
  function phase(vote: Election): "early" | "open" | "closed" {
    const now = (ports.clock.now() + skew) / 1000;
    return now < vote.start ? "early" : now < vote.stop ? "open" : "closed";
  }
  function openScreen(notice: "still-early" | "saved-ballot-deleted" | null = null): void {
    clear();
    ticket = undefined;
    const vote = election(),
      when = phase(vote);
    const deleted = notice === "saved-ballot-deleted" ? notice : null;
    async function again(): Promise<void> {
      await adopt(vote.pin);
      openScreen("still-early");
    }
    async function proceed(recover: boolean): Promise<void> {
      forward(places.unlock(vote, recover));
      await unlock({ recover });
    }
    const different = offer("election.leave", startOver);
    if (when === "early")
      return show(
        {
          screen: "early",
          task: "vote",
          step: null,
          election: vote.title,
          opens: vote.start,
          closes: vote.stop,
          notice,
        },
        [
          offer("election.reload", again, {
            progress: "checking-code",
            fallback: "election-pin-mismatch",
          }),
          different,
        ],
      );
    if (when === "closed")
      return show(
        {
          screen: "closed",
          task: "vote",
          step: null,
          election: vote.title,
          closes: vote.stop,
          notice: deleted,
        },
        [offer("receipt.recover", () => proceed(true)), different],
      );
    show(
      {
        screen: "open",
        task: "vote",
        step: 1,
        election: vote.title,
        closes: vote.stop,
        code: vote.pin,
        notice: deleted,
      },
      [offer("election.confirm", () => proceed(false)), different],
    );
  }

  /* The voting key. */

  /**
   * Ask for the voting key. In recovery the election has closed and the key only fetches the
   * receipt of a ballot that was sent.
   */
  async function unlock(options: {
    notice?: "saved-key-removed";
    recover: boolean;
  }): Promise<void> {
    clear();
    const vote = election(),
      { recover } = options;
    let saved = false,
      notice: "saved-key-unchecked" | "saved-key-removed" | null = options.notice ?? null;
    if (vaultAvailable()) {
      try {
        saved = await ports.vault.has(vote.pin);
      } catch (cause) {
        // The voter can continue with the key file, so say so instead of stopping.
        log.refusal(cause);
        notice = "saved-key-unchecked";
      }
    }
    async function openFile(intent: Extract<Intent, { readonly type: "key.open" }>): Promise<void> {
      const chosen = intent.file,
        phrase = intent.passphrase;
      const missing: Problem[] = [];
      if (chosen === null) missing.push({ field: "key-file", reason: "key-file" });
      if (!phrase) missing.push({ field: "passphrase", reason: "short-pass" });
      if (chosen === null || missing.length > 0) throw new Invalid(missing);
      const file = await load(chosen, { field: "key-file", reason: "key-file" });
      if (!list(file) || file[0] !== "sv-key-1") invalid({ field: "key-file", reason: "key-file" });
      let opened: Credential;
      try {
        opened = await box.unlock(file, phrase);
      } catch (cause) {
        // A wrong passphrase and a damaged file both fail to unwrap the key.
        invalid({ field: "passphrase", reason: "bad-key" }, cause);
      }
      await unlocked(opened, recover, saved ? undefined : { file, phrase });
    }
    async function remove(): Promise<void> {
      if (!(await ask("remove-saved-key"))) return;
      // Nothing is removed until the voter has answered, so the progress line waits as well.
      working({ work: "removing-saved-key" });
      await ports.vault.forget(vote.pin);
      await unlock({ notice: "saved-key-removed", recover });
    }
    show(
      {
        screen: "unlock",
        task: "vote",
        step: recover ? null : 2,
        purpose: recover ? "receipt" : "vote",
        election: vote.title,
        passkey: saved ? "saved" : vaultAvailable() && !recover ? "offered" : "none",
        notice,
      },
      [
        offer("key.open", openFile, { progress: "checking-key", fallback: "bad-key" }),
        ...(saved
          ? [
              offer(
                "passkey.use",
                async () => unlocked(await ports.vault.unlock(vote.pin), recover),
                { progress: "waiting-passkey", fallback: "passkey-unavailable" },
              ),
              offer("passkey.forget", remove, { fallback: "passkey-unavailable" }),
            ]
          : []),
        offer("election.return", () => back("open", places.open(vote.pin))),
        edits("key-file", "passphrase"),
      ],
    );
  }
  /** The voting key is open. See what the service already holds from it, then go on. */
  async function unlocked(
    access: Credential,
    recover: boolean,
    keep?: { file: unknown[]; phrase: string },
  ): Promise<void> {
    credential = access;
    const vote = election();
    if (!(await checkReturn(access, recover))) return;
    if (keep && vaultAvailable() && !readPending(vote, access.voter)) {
      forward(thisVisitOnly("unlock"));
      return offerPasskey(keep.file, keep.phrase, recover);
    }
    await resume({ recover });
  }
  /** Accept what the service says it holds from this key only if the key signed it and the receipt holds. */
  async function confirmStatus(voter: string, last: unknown): Promise<void> {
    const vote = election();
    try {
      const [envelope, r] = list(last) ? last : [];
      box.need(isEnvelope(envelope) && isReceipt(r));
      const [body, signature] = envelope,
        id = await box.tracker(vote, body);
      box.need(body[0] === voter && (await verifier.signed(voter, id, signature)));
      await box.receipt(vote, r, verifier.hex(id));
      ticket = r;
      revision = box.number(body[1]) + 1;
    } catch (cause) {
      throw Error("invalid-status", { cause });
    }
  }
  async function checkReturn(access: Credential, recover: boolean): Promise<boolean> {
    const last = await request("/status", await box.statusRequest(election(), access));
    ticket = undefined;
    revision = 1;
    if (last === waiting) {
      await resume({ waiting: true, recover });
      return false;
    }
    if (last) await confirmStatus(access.voter, last);
    return true;
  }
  /** The service holds a ballot from this key that has no receipt yet, and this device has no copy. */
  function pendingElsewhere(access: Credential, again = false): void {
    clear();
    const vote = election();
    async function check(): Promise<void> {
      const last = await request("/status", await box.statusRequest(vote, access));
      if (last === waiting) return pendingElsewhere(access, true);
      if (!last) throw Error("invalid-status");
      await confirmStatus(access.voter, last);
      const r = held(ticket, "receipt");
      forward(places.receipt(r, vote));
      receiptPage(r, { origin: "sent" });
    }
    show({ screen: "pending", task: "vote", step: 5, election: vote.title, again }, [
      offer("receipt.fetch", check, { progress: "fetching-receipt" }),
    ]);
  }
  function offerPasskey(file: unknown[], phrase: string, recover: boolean): void {
    const vote = election();
    async function saveKey(): Promise<void> {
      await ports.vault.save(vote.pin, file, phrase);
      await resume({ notice: "passkey-saved", recover });
    }
    show({ screen: "passkey", task: "vote", step: recover ? null : 2, election: vote.title }, [
      offer("passkey.save", saveKey, {
        progress: "waiting-passkey",
        fallback: "passkey-unavailable",
      }),
      offer("passkey.skip", () => resume({ recover })),
    ]);
  }
  /**
   * Continue with an unlocked key: finish a ballot that was saved for sending, show the receipt
   * of one the service holds, or start marking.
   */
  async function resume(options: Resumed): Promise<void> {
    const access = held(credential, "credential");
    const vote = election();
    const pending = readPending(vote, access.voter);
    if (pending) {
      let packet: Envelope;
      try {
        const saved: unknown = JSON.parse(pending);
        box.need(isEnvelope(saved));
        box.need(
          saved[0][0] === access.voter &&
            (await verifier.signed(access.voter, await box.tracker(vote, saved[0]), saved[1])),
        );
        packet = saved;
      } catch (cause) {
        // The words of a failed parse can quote the saved ballot, so they are not written down.
        log.refusal(cause instanceof SyntaxError ? Error("corrupt-pending") : cause);
        forward(place("after", () => damaged(options), { alive: sameKey(), passing: true }));
        return damaged(options);
      }
      forward(places.saved(packet, vote));
      return retry(packet, options.waiting ? "waiting" : "saved");
    }
    if (options.waiting) {
      forward(thisVisitOnly("after"));
      return pendingElsewhere(access);
    }
    const r = ticket;
    if (r) {
      // The key has been used. Show what the service holds before anything else.
      const origin = options.recover ? "recovered" : "returning";
      forward(
        place("after", () => receiptPage(r, { origin }), {
          alive: options.recover ? () => ticket === r : sameKey(),
        }),
      );
      return receiptPage(r, { origin, notice: options.notice });
    }
    if (options.recover) {
      forward(place("after", nothingSent, { passing: true }));
      return nothingSent();
    }
    startMarking(options.notice);
  }
  function startMarking(notice?: "passkey-saved"): void {
    marks = election().contests.map(() => -1);
    forward(places.marking());
    mark({ notice });
  }
  /** The copy kept for sending again cannot be read, so it can never be sent. */
  function damaged(options: Resumed): void {
    const access = held(credential, "credential");
    const vote = election();
    async function remove(): Promise<void> {
      if (!(await ask("delete-saved-ballot"))) return;
      removePending(vote, access.voter);
      await resume(options);
    }
    show({ screen: "damaged", task: "vote", step: null, election: vote.title }, [
      offer("ballot.forget", remove),
    ]);
  }
  /** Voting has closed and the service holds no ballot from this key. */
  function nothingSent(): void {
    clear();
    const vote = election();
    show({ screen: "no-ballot", task: "vote", step: null, election: vote.title }, [
      offer("election.return", () => back("open", places.open(vote.pin))),
    ]);
  }

  /* The ballot. */

  function mark(
    options: { notice?: "passkey-saved" | "draft-matched" | undefined; contest?: number } = {},
  ): void {
    draft = discardDraft(draft);
    const chosen = held(marks, "marks"),
      access = held(credential, "credential"),
      vote = election();
    const replaces = ticket !== undefined;
    const scene = (): Scene => ({
      screen: "mark",
      task: "vote",
      step: 3,
      election: vote.title,
      closes: vote.stop,
      contests: vote.contests.map(contestOf),
      marks: chosen.map((choice) => (choice < 0 ? null : choice)),
      replaces,
      notice: options.notice ?? null,
    });
    async function prepare(): Promise<void> {
      const skipped = chosen.flatMap((choice, index): Problem[] =>
        choice === -1 ? [{ field: "contest", contest: index, reason: "missing-choice" }] : [],
      );
      if (skipped.length) throw new Invalid(skipped);
      const prepared = await box.prepare(vote, access.voter, revision, chosen);
      draft = await checkedDraft(box, vote, access.voter, revision, prepared);
      forward(places.review());
      review();
    }
    show(
      scene(),
      [
        offer(
          "ballot.mark",
          (intent) => {
            const race = vote.contests[intent.contest];
            if (!within(intent.contest, vote.contests.length) || !race) return;
            if (!within(intent.choice, race.choices.length)) return;
            chosen[intent.contest] = intent.choice;
            // A contest that is marked is no longer skipped.
            redraw(
              scene(),
              state.problems.filter(
                (one) => !(one.field === "contest" && one.contest === intent.contest),
              ),
            );
          },
          { quiet: true },
        ),
        offer("ballot.review", prepare, { progress: "sealing" }),
      ],
      undefined,
      options.contest === undefined ? undefined : { part: "contest", contest: options.contest },
    );
  }
  /** Return from the review to marking with every mark kept. The sealed draft is dropped there. */
  async function edit(options: { notice?: "draft-matched"; contest?: number } = {}): Promise<void> {
    returning = options;
    await back("ballot", places.marking());
  }
  function review(): void {
    const chosen = held(marks, "marks"),
      access = held(credential, "credential");
    const vote = election();
    async function cast(): Promise<void> {
      const packet = await box.authorize(vote, access, held(draft, "draft").body);
      // Persist the exact authorized bytes before any network send.
      writePending(vote, access.voter, packet);
      journey++;
      // If the page is left while sending, the way back is the saved ballot.
      trail.replace(places.saved(packet, vote));
      await deliver(packet);
    }
    async function challenge(): Promise<void> {
      const old = held(draft, "draft");
      draft = undefined;
      try {
        await box.challengeDraft(vote, old, chosen);
      } catch (cause) {
        log.defect(cause);
        journey++;
        trail.replace(place("after", draftFailed, { passing: true }));
        return draftFailed();
      } finally {
        discardDraft(old);
      }
      await edit({ notice: "draft-matched" });
    }
    show(
      {
        screen: "review",
        task: "vote",
        step: 4,
        election: vote.title,
        contests: vote.contests.map(contestOf),
        marks: [...chosen],
        replaces: revision > 1,
      },
      [
        offer("ballot.edit", (intent) => {
          if (intent.contest === null) return edit();
          if (!within(intent.contest, vote.contests.length)) return undefined;
          return edit({ contest: intent.contest });
        }),
        offer("ballot.cast", cast, { progress: "sending", fallback: "retry" }),
        offer("draft.check", challenge, { progress: "checking-draft" }),
      ],
    );
  }
  /** A draft that did not open to the voter's choices. Nothing was sent. */
  function draftFailed(): void {
    clear();
    const vote = election();
    show({ screen: "draft-failed", task: "vote", step: null, election: vote.title }, [
      offer("election.return", () => back("open", places.open(vote.pin))),
    ]);
  }
  /** The ballot is saved and on its way. Nothing here can be pressed. */
  function sending(): void {
    clear();
    show({ screen: "sending", task: "vote", step: 4, election: election().title });
  }
  /**
   * Send a saved ballot and show what came of it: a receipt, a wait for the archive, or the
   * reason there is no receipt and a way to send again.
   */
  async function deliver(packet: Envelope, quiet = false): Promise<void> {
    if (!quiet) sending();
    try {
      await post(packet, quiet);
    } catch (cause) {
      const reason = sendProblems.find((listed) => listed === codeOf(cause));
      // An unlisted failure is a defect or an unexpected reply. Keep its cause for whoever looks.
      if (reason === undefined) log.defect(cause);
      retry(packet, reason ?? "other");
    }
  }
  /** A saved ballot without a receipt: why, and what the voter can do about it. */
  function retry(packet: Envelope, cause: SendProblem, again = false): void {
    clear();
    const vote = election();
    // A different ballot holds this revision, so this one can never be accepted.
    const stuck = cause === "revision-conflict";
    async function forget(): Promise<void> {
      if (!(await ask("delete-saved-ballot"))) return;
      removePending(vote, packet[0][0]);
      e = vote;
      trail.replace(places.open(vote.pin));
      openScreen("saved-ballot-deleted");
    }
    const why: SavedCause =
      cause === "waiting"
        ? { code: "waiting", again }
        : cause === "outside-window" && phase(vote) === "closed"
          ? { code: "closed", closes: vote.stop }
          : { code: cause };
    show(
      {
        screen: "saved",
        task: "vote",
        step: cause === "waiting" ? 5 : 4,
        election: vote.title,
        cause: why,
      },
      cause === "waiting"
        ? [offer("receipt.fetch", () => deliver(packet, true), { progress: "fetching-receipt" })]
        : [
            ...(stuck
              ? []
              : [offer("ballot.resend", () => deliver(packet), { progress: "sending" })]),
            offer("ballot.forget", forget),
          ],
    );
  }
  async function post(packet: Envelope, again = false): Promise<void> {
    const vote = election();
    const id = verifier.hex(await box.tracker(vote, packet[0]));
    let r: unknown;
    try {
      r = await request("/cast", packet);
    } catch (cause) {
      if (codeOf(cause) === "connection") throw Error("retry", { cause });
      throw cause;
    }
    if (r === waiting) return retry(packet, "waiting", again);
    await box.receipt(vote, r, id);
    if (!isReceipt(r)) throw Error("invalid-receipt");
    ticket = r;
    let copyKept = false;
    try {
      removePending(vote, packet[0][0]);
    } catch (cause) {
      // The receipt is valid. Only the stored copy could not be removed.
      if (codeOf(cause) !== "local-storage") throw cause;
      copyKept = true;
    }
    trail.replace(places.receipt(r, vote));
    receiptPage(r, { origin: "sent", copyKept });
  }

  /* The receipt. */

  /**
   * The signed receipt. A voter sees it straight after sending, again when unlocking a key that
   * has been used, and when fetching it after the close.
   */
  function receiptPage(
    r: Receipt,
    options: {
      origin: "sent" | "returning" | "recovered";
      copyKept?: boolean;
      notice?: "passkey-saved" | undefined;
    },
  ): void {
    const returned = options.origin === "returning";
    // A returning voter keeps the key unlocked to mark a new ballot.
    if (returned) marks = draft = discardDraft(draft);
    else clear();
    const vote = election();
    const markNew = returned && phase(vote) === "open";
    let savedAs: string | null = null;
    const scene = (): Scene => ({
      screen: "receipt",
      task: "vote",
      // Only a ballot sent in this visit ends the five steps. A receipt fetched again stands alone.
      step: options.origin === "sent" ? 5 : null,
      election: vote.title,
      origin: options.origin,
      received: Number(r[2]),
      tracker: r[3],
      savedAs,
      markNew,
      notice: options.notice ?? null,
      copyKept: options.copyKept === true,
    });
    show(
      scene(),
      [
        offer("receipt.save", () => {
          savedAs = saveReceipt(vote, r);
          redraw(scene());
        }),
        ...(markNew ? [offer("ballot.begin", () => startMarking())] : []),
        offer("election.leave", async () => {
          if (await mayLeave()) startOver();
        }),
      ],
      // Until it is saved, leaving this screen asks first. A returning voter may have it already.
      () => (!returned && !savedReceipts.has(r) ? "receipt" : null),
    );
  }

  /* Checking the count. */

  /** The record this service publishes, or the reason there is none to read yet. */
  async function publishedRecord(
    code: string,
    signal: AbortSignal,
  ): Promise<AsyncIterable<string>> {
    const record = await ports.service.record(signal);
    signal.throwIfAborted();
    if (record !== null) return record;
    // Say when voting closes if this service runs the election the code names.
    try {
      if (known?.pin !== code) await adopt(code, signal);
    } catch (cause) {
      if (codeOf(cause) === "election-pin-mismatch")
        invalid({ field: "code", reason: "election-pin-mismatch" }, cause);
      throw Error("unavailable", { cause });
    }
    const vote = election();
    throw new Unpublished(phase(vote) === "closed", vote.stop);
  }
  async function checkResult(
    intent: Extract<Intent, { readonly type: "result.check" }>,
    expected: string,
    signal: AbortSignal,
  ): Promise<void> {
    signal.throwIfAborted();
    if (!isCode(expected)) invalid({ field: "code", reason: "bad-code" });
    const r =
      intent.receipt === null
        ? ticket
        : await load(intent.receipt, { field: "receipt-file", reason: "receipt-file" }, signal);
    signal.throwIfAborted();
    if (intent.receipt !== null && !(list(r) && r.length === 5))
      invalid({ field: "receipt-file", reason: "receipt-file" });
    const file = intent.record;
    if (file === null && offline) invalid({ field: "record-file", reason: "record-file" });
    const source =
      file === null ? await publishedRecord(expected, signal) : ports.files.pieces(file, signal);
    signal.throwIfAborted();
    let config: unknown;
    async function* lines(): AsyncGenerator<string, void, void> {
      let received = 0;
      for await (const line of count.lines(source)) {
        signal.throwIfAborted();
        if (config === undefined) {
          const first: unknown = JSON.parse(line);
          if (list(first)) config = first[1];
        }
        if (line.startsWith('["cast",') && ++received % 25 === 0)
          working({ work: "checking-ballots", checked: received });
        yield line;
      }
    }
    const result = await count.recount(expected, lines(), r, signal);
    signal.throwIfAborted();
    const ballot = await box.election(expected, config);
    signal.throwIfAborted();
    fingerprint = expected;
    ticket = isReceipt(r) ? r : undefined;
    // The result keeps the receipt it was checked with, whatever is checked after it.
    const checked = ticket;
    forward(place("check", () => showResult(result, ballot, file !== null, checked)));
    showResult(result, ballot, file !== null, checked);
  }
  function verify(): void {
    clear();
    show(checkScene(fingerprint), [
      offer(
        "result.check",
        (intent) => {
          const code = codeValue(intent.code);
          redraw(checkScene(code));
          return checkResult(intent, code, held(checking, "recount").signal);
        },
        { progress: "checking-record", fallback: "record" },
      ),
      offer(
        "code.import",
        (intent) => importCode(intent.file, (code) => redraw(checkScene(code))),
        { progress: "reading-code", fallback: "bad-code" },
      ),
      ...(ticket
        ? [
            offer("receipt.deselect", (intent) => {
              fingerprint = codeValue(intent.code);
              ticket = undefined;
              verify();
            }),
          ]
        : []),
      edits("code", "receipt-file", "record-file"),
    ]);
  }
  function showResult(
    result: RecountSummary,
    ballot: Election,
    fromFile: boolean,
    checked: Receipt | undefined,
  ): void {
    // A voter who comes back to a result has left the ballot they were marking.
    clear();
    const outcome = held(
      outcomes.find((status) => status === result.receipt),
      "outcome",
    );
    // The receipt and the record disagree. That is for the organizer, and the voter keeps both.
    const dispute = outcome === "outside-close" || outcome === "slot-conflict";
    let offset = 0;
    const contests = ballot.contests.map((race): Tally => ({
      ...contestOf(race),
      votes: race.choices.map(() => held(result.totals[offset++], "total")),
    }));
    let savedAs: string | null = null;
    const scene = (): Scene => ({
      screen: "result",
      savedAs,
      task: "verify",
      step: null,
      outcome,
      saveReceipt: dispute && checked !== undefined,
      election: ballot.title,
      voters: result.turnout,
      ballots: result.admissions,
      contests,
      closing: result.close,
      record: !fromFile && !offline ? "/record" : null,
    });
    show(scene(), [
      ...(dispute && checked
        ? [
            offer("receipt.save", () => {
              savedAs = saveReceipt(ballot, checked);
              redraw(scene());
            }),
          ]
        : []),
      offer("result.another", () => {
        ticket = undefined;
        forward(places.verify());
        verify();
      }),
    ]);
  }

  /* A new key. */

  function enroll(): void {
    clear();
    ticket = undefined;
    async function createKey(
      intent: Extract<Intent, { readonly type: "key.create" }>,
    ): Promise<void> {
      const wrong: Problem[] = [];
      if (intent.passphrase.length < 12)
        wrong.push({ field: "new-passphrase", reason: "passphrase-too-short" });
      if (intent.passphrase !== intent.repeat)
        wrong.push({ field: "repeat-passphrase", reason: "different-passphrases" });
      if (wrong.length) throw new Invalid(wrong);
      const file = await box.register(intent.passphrase);
      // The new key exists only on this screen, so it has no entry to come back to.
      forward(place("key", enroll, { passing: true }));
      backups(file);
    }
    show({ screen: "enroll", task: "enroll", step: null }, [
      offer("key.create", createKey, { progress: "creating-key" }),
      edits("new-passphrase", "repeat-passphrase"),
    ]);
  }
  function backups(file: CredentialFile): void {
    const passkeyLater = vaultAvailable();
    let keySavedAs: string | null = null,
      publicKeySavedAs: string | null = null;
    const scene = (): Scene => ({
      screen: "backup",
      task: "enroll",
      step: null,
      publicKey: file[1],
      keySavedAs,
      publicKeySavedAs,
      passkeyLater,
    });
    show(
      scene(),
      [
        offer("key.save", (intent) => {
          if (intent.part === "key") keySavedAs = ports.files.save({ kind: "key", content: file });
          else if (intent.part === "public-key")
            publicKeySavedAs = ports.files.save({ kind: "public-key", content: file[1] });
          else return;
          redraw(scene());
        }),
      ],
      // The key exists nowhere else until both files are saved.
      () => (keySavedAs === null || publicKeySavedAs === null ? "files" : null),
    );
  }
  /** Show the organizer's site once the service names one a voter can safely be sent to. */
  async function findOrganizer(): Promise<void> {
    let directory: unknown;
    try {
      directory = await request("/directory");
    } catch {
      // The directory is optional. Without it the organizer is not named.
      return;
    }
    const organizer = organizerOf(directory);
    if (organizer !== null) change({ organizer });
  }

  /* What the voter asked for. */

  function take(intent: Intent): Promise<State> {
    if (intent.type === "question.stay" || intent.type === "question.proceed") {
      const resolve = answer;
      if (resolve === null) return settled();
      answer = null;
      change({ question: null });
      return follow(() => {
        resolve(intent.type === "question.proceed");
        return job;
      });
    }
    if (intent.type === "start") {
      if (started) return settled();
      const first = stray();
      trail.reset(first);
      // A start that failed outright has opened nothing, and can be asked for again.
      started = true;
      const shown = begin(() => perform("start", first.progress, "fallback", first.show));
      if (offline) return shown;
      const directory = findOrganizer().catch((cause: unknown) => log.defect(cause));
      return Promise.all([shown, directory]).then(() => state);
    }
    if (!started) return settled();
    if (intent.type === "history.moved") {
      // A move made while something is under way is undone. Nothing is lost to it.
      if (active)
        return trail.undo().then(
          () => state,
          (cause: unknown) => {
            log.defect(cause);
            return state;
          },
        );
      return begin(() => trail.traverse());
    }
    if (intent.type === "result.cancel" && checking && state.screen === "check") {
      checking.abort();
      // A subscriber may send this synchronously while begin() is assigning job.
      return Promise.resolve()
        .then(() => job)
        .then(() => state);
    }
    if (active) return settled();
    if (intent.type === "task.choose") {
      const next = choose(intent.task);
      if (!next) return settled();
      return begin(() => perform("task.choose", null, "fallback", () => depart(next)));
    }
    const found = offers.find((one) => one.type === intent.type);
    if (!found) return settled();
    if (found.quiet) {
      void found.run(intent);
      return settled();
    }
    return begin(() =>
      perform(intent.type, found.progress, found.fallback, () => found.run(intent)),
    );
  }

  return {
    state: () => state,
    send(intent) {
      try {
        return take(intent);
      } catch (cause) {
        // Nothing here should fail. If it does, the voter still has the state they had.
        log.defect(cause);
        return settled();
      }
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}
