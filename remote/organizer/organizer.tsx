// This screen accepts labels as text, keeps invitations out of URL queries and
// sends only the public voting key and proof of possession to the registrar.
import {
  createContext,
  createEffect,
  createMemo,
  createSignal,
  For,
  onCleanup,
  onMount,
  Show,
  useContext,
  type Accessor,
  type Component,
  type JSX,
} from "solid-js";
import { createStore, reconcile } from "solid-js/store";
import { Dynamic, render } from "solid-js/web";
import { Button } from "../../ui/components/button.tsx";
import { Input } from "../../ui/components/input.tsx";
import { Panel } from "../../ui/components/card.tsx";
import { i18n } from "../../ui/i18n/organizer.ts";
import {
  confirmsReview,
  isReviewReply,
  matchesProposal,
  proposalLabel,
  type Proposal,
} from "./logic/review.ts";
import type { ElectionReview as Review, ProposalInput } from "./review-port.ts";
import { OperationHost } from "./operation-host.tsx";
import { readsAsBlank } from "../control/blank.ts";
import type { Credential, CredentialFile } from "../protocol.ts";

declare const SV_REVIEW_ONLY: boolean;
const { t, rich, lookup } = i18n;

type Manifest = { title: string; start: number; stop: number; contests: [string, string[]][] };
type Session = { name: string | null; google: boolean; boundOnly: boolean };
type Invitation = { seatId: string; token: string; bound: boolean; expires: number };
type Preview = Pick<Manifest, "title" | "start" | "stop"> & { expires: number };
type Challenge = Preview & { challenge: string };
type Status = "invited" | "enrolled" | "withdrawn";
type Seat = { id: string; status: Status; label: string; expires: number | null };
type Summary = Manifest & {
  id: string;
  state: "draft" | "frozen";
  revision: number;
  digest: string | null;
  counts: Record<Status, number>;
};
type Roster = { district: string; style: string; digest: string | null; missing: string[] };
type Election = Summary & { seats: Seat[]; roster?: Roster };
type Action = () => unknown;
type Guard<T> = (value: unknown) => value is T;
type Fields = Readonly<Record<string, unknown>>;

// Server replies are checked before use. A reply of the wrong shape stops the
// step with the general failure message.
const isFields = (value: unknown): value is Fields => typeof value === "object" && value !== null;
const isText = (value: unknown): value is string => typeof value === "string";
const isCount = (value: unknown): value is number => typeof value === "number";
const isOptionalText = (value: unknown): value is string | null => value === null || isText(value);
const isList = <T,>(value: unknown, item: Guard<T>): value is T[] =>
  Array.isArray(value) && value.every(item);
const isStatus = (value: unknown): value is Status =>
  value === "invited" || value === "enrolled" || value === "withdrawn";
const isContest = (value: unknown): value is [string, string[]] =>
  Array.isArray(value) && value.length === 2 && isText(value[0]) && isList(value[1], isText);
const isSchedule = (value: Fields): boolean =>
  isText(value["title"]) && isCount(value["start"]) && isCount(value["stop"]);
const isSession = (value: unknown): value is Session =>
  isFields(value) &&
  isOptionalText(value["name"]) &&
  typeof value["google"] === "boolean" &&
  typeof value["boundOnly"] === "boolean";
const isInvitation = (value: unknown): value is Invitation =>
  isFields(value) &&
  isText(value["seatId"]) &&
  isText(value["token"]) &&
  typeof value["bound"] === "boolean" &&
  isCount(value["expires"]);
const isPreview = (value: unknown): value is Preview =>
  isFields(value) && isSchedule(value) && isCount(value["expires"]);
const isChallenge = (value: unknown): value is Challenge =>
  isPreview(value) && "challenge" in value && isText(value.challenge);
const isSeat = (value: unknown): value is Seat =>
  isFields(value) &&
  isText(value["id"]) &&
  isStatus(value["status"]) &&
  isText(value["label"]) &&
  (value["expires"] === null || isCount(value["expires"]));
const isRoster = (value: unknown): value is Roster =>
  isFields(value) &&
  isText(value["district"]) &&
  isText(value["style"]) &&
  isOptionalText(value["digest"]) &&
  isList(value["missing"], isText);
function isSummary(value: unknown): value is Summary {
  if (!isFields(value) || !isSchedule(value)) return false;
  const counts = value["counts"];
  return (
    isList(value["contests"], isContest) &&
    isText(value["id"]) &&
    (value["state"] === "draft" || value["state"] === "frozen") &&
    isCount(value["revision"]) &&
    isOptionalText(value["digest"]) &&
    isFields(counts) &&
    isCount(counts["invited"]) &&
    isCount(counts["enrolled"]) &&
    isCount(counts["withdrawn"])
  );
}
const isSummaries = (value: unknown): value is Summary[] => isList(value, isSummary);
const isElection = (value: unknown): value is Election =>
  isSummary(value) &&
  "seats" in value &&
  isList(value.seats, isSeat) &&
  (!("roster" in value) || value.roster === undefined || isRoster(value.roster));
const isReference = (value: unknown): value is { reference: string } =>
  isFields(value) && isText(value["reference"]);
const isRedirect = (value: unknown): value is { url: string } =>
  isFields(value) && isText(value["url"]);
// The browser’s own WebAuthn parser validates the option fields.
const isCreationOptions = (value: unknown): value is PublicKeyCredentialCreationOptionsJSON =>
  isFields(value);
const isRequestOptions = (value: unknown): value is PublicKeyCredentialRequestOptionsJSON =>
  isFields(value);

function byId(id: string): HTMLElement {
  const element = document.getElementById(id);
  if (!element) throw Error("missing-element: #" + id);
  return element;
}
/** Holds an element once Solid has mounted it. `set` is its `ref`. */
function slot<T extends HTMLElement>() {
  let element: T | undefined;
  return {
    set: (node: T) => {
      element = node;
    },
    get el(): T | undefined {
      return element;
    },
  };
}
const when = (seconds: number) => new Date(seconds * 1000);
const now = () => Date.now() / 1000;
const registration = location.pathname === "/register";
const fragment = new URLSearchParams(location.hash.slice(1));
const bound = fragment.has("member"),
  token = SV_REVIEW_ONLY ? null : fragment.get(bound ? "member" : "join");
const enrollment = bound ? "/manage/join/" : "/join/";
// The voting site saves the same key under the same name.
const keyFile = "safevote-key";
// The page text that is not part of a screen. The markup holds the same
// English for the moment before this script runs.
byId("skip").textContent = t("page.skip");
byId("practice").textContent = t("page.practice");
byId("footer").textContent = t("page.footer");
byId("account").setAttribute("aria-label", t("page.account"));
byId("area").textContent = token
  ? t("area.enrollment")
  : registration
    ? t("area.registration")
    : t("area.workspace");
if (location.hash) history.replaceState(null, "", location.pathname);
window.addEventListener("hashchange", () => {
  if (/^#(member|join)=/.test(location.hash)) location.reload();
});

// Shared state. One action runs at a time.
const [busy, setBusy] = createSignal(false);
const [session, setSession] = createSignal<Session>();
// Set while the service says the session has ended and nobody has signed in again.
const [lapsed, setLapsed] = createSignal(false);
/** Take the session the service reports as the one this page works for. */
function adopt(active: Session) {
  setSession(active);
  setLapsed(false);
}
const [screen, setScreen] = createSignal<Component>(() => null);

/**
 * Two live regions speak for the whole page: `spoken` waits its turn and
 * `alerts` interrupts. The same words are also drawn where the person is
 * looking, by a zone or under a field.
 */
const [spoken, setSpoken] = createSignal("");
const [alerts, setAlerts] = createSignal<readonly string[]>([]);
// The latest announcement and its turn. A later one takes the place of one that still waits.
let turn = 0,
  lastSaid = "";
function announce(text: string) {
  const mine = ++turn;
  lastSaid = text;
  // Emptying the region first makes a repeated message speak again.
  setSpoken("");
  setTimeout(() => {
    if (mine === turn) setSpoken(text);
  }, 60);
}
/** Take back progress that is over, so that nobody finds it on the page afterwards. */
function unsay(progress: string | undefined) {
  if (lastSaid !== progress) return;
  turn++;
  setSpoken("");
}
let alarmed = 0;
function alarm(messages: readonly string[]) {
  const mine = ++alarmed;
  setAlerts([]);
  setTimeout(() => {
    if (mine === alarmed) setAlerts(messages);
  }, 60);
}
/** Problems that were read out are not kept on the page for a screen reader to find later. */
function calm() {
  alarmed++;
  setAlerts([]);
}

/** Move keyboard and screen reader focus, and bring the target into view. */
function attend(target: HTMLElement, block: ScrollLogicalPosition = "center") {
  if (target.tabIndex < 0 && !target.hasAttribute("tabindex")) target.tabIndex = -1;
  target.focus({ preventScroll: true });
  target.scrollIntoView({ block });
}
/** After the next render, focus the first match inside the screen. */
function attendTo(selector: string) {
  queueMicrotask(() => {
    const target = byId("screen").querySelector<HTMLElement>(selector);
    if (target) attend(target);
  });
}
/** The heading of the screen, which takes focus when the screen changes. */
function mainHeading(): HTMLElement | null {
  const target = byId("screen").querySelector<HTMLElement>("h1");
  if (target) target.tabIndex = -1;
  return target;
}
/** Show a screen, name the page after it and put focus on its heading. */
function navigate(next: Component, title: string, focus?: string) {
  pageZone.show(undefined);
  flagged.length = 0;
  calm();
  setScreen(() => next);
  document.title = t("page.title", { title });
  queueMicrotask(() => {
    const result = focus ? byId("screen").querySelector<HTMLElement>(focus) : null;
    if (result) return attend(result);
    mainHeading()?.focus({ preventScroll: true });
    scrollTo(0, 0);
  });
}
byId("skip").addEventListener("click", (event) => {
  const target = mainHeading();
  if (!target) return;
  event.preventDefault();
  attend(target, "start");
});

/** A way out that is offered with a problem, such as signing in again. */
type Recovery = {
  readonly label: string;
  readonly run: Action;
  readonly progress?: string | undefined;
  readonly pins?: Pins | undefined;
};
type Notice = {
  readonly kind: "working" | "done" | "problem";
  readonly text: readonly string[];
  readonly recover: readonly Recovery[];
  /** Set when the text only counts the fields that are marked. */
  readonly summary?: true;
};
/**
 * The place beside a group of buttons where their progress, result and
 * failure are written. Whoever pressed a button is looking there.
 */
type Zone = {
  readonly notice: Accessor<Notice | undefined>;
  readonly show: (next: Notice | undefined) => void;
  /** The element that holds the words, once it is drawn. */
  place: HTMLElement | undefined;
};
function createZone(): Zone {
  const [notice, show] = createSignal<Notice>();
  return { notice, show, place: undefined };
}
const ZoneContext = createContext<Zone>();
/** For buttons outside any group, and for failures while a page opens. */
const pageZone = createZone();

/** What a field needs to be marked invalid, whatever element it is. */
type Marked = {
  readonly id: string;
  readonly el: HTMLElement;
  readonly errors: Accessor<readonly string[]>;
  readonly mark: (messages: readonly string[]) => void;
};
/** A field mounted by Solid. `set` is its `ref`. Reading `el` before mount is a bug. */
type Control<T extends HTMLElement> = Marked & {
  readonly set: (node: T) => void;
  readonly el: T;
};
let controls = 0;
function control<T extends HTMLElement>(): Control<T> {
  let element: T | undefined;
  const [errors, mark] = createSignal<readonly string[]>([]);
  return {
    id: "field-" + ++controls,
    set: (node) => {
      element = node;
    },
    get el(): T {
      if (!element) throw Error("unmounted-field");
      return element;
    },
    errors,
    mark,
  };
}
// Fields that show an error, with the zone whose button found it. Pressing a
// button of that zone again checks them afresh.
const flagged: { zone: Zone; field: Marked }[] = [];
function flag(field: Marked, messages: readonly string[], zone: Zone) {
  field.mark(messages);
  flagged.push({ zone, field });
}
function unflag(zone: Zone) {
  for (const entry of flagged.splice(0)) {
    if (entry.zone === zone) entry.field.mark([]);
    else flagged.push(entry);
  }
}
const tally = (count: number): Notice => ({
  kind: "problem",
  text: [t("form.problems", { count })],
  recover: [],
  summary: true,
});
/**
 * A field that was changed is no longer known to be wrong, so its mark goes at
 * once, or shrinks to what is `still` wrong. The count beside the button that
 * found it follows.
 */
function mend(field: Marked, still: readonly string[] = []) {
  if (!field.errors().length) return;
  field.mark(still);
  calm();
  for (const { zone } of flagged.filter((entry) => entry.field === field)) {
    if (!zone.notice()?.summary) continue;
    const marked = flagged.filter((entry) => entry.zone === zone && entry.field.errors().length);
    zone.show(marked.length ? tally(marked.length) : undefined);
  }
}
/**
 * The attributes that tie an input to its label, help and error text. `recheck`
 * says what is still wrong while a marked field is being edited.
 */
function wire<T extends HTMLElement>(
  field: Control<T>,
  recheck?: () => readonly string[],
): {
  id: string;
  ref: (node: T) => void;
  readonly "aria-invalid": boolean;
  "aria-describedby": string;
  onInput: () => void;
} {
  return {
    id: field.id,
    ref: field.set,
    get "aria-invalid"() {
      return field.errors().length > 0;
    },
    "aria-describedby": field.id + "-help " + field.id + "-error",
    onInput: () => mend(field, recheck?.()),
  };
}

type Problem = readonly [field: Marked, ...messages: string[]];
/** What the person entered cannot be used. Each problem is shown at its field. */
class Invalid extends Error {
  readonly problems: readonly Problem[];
  constructor(problems: readonly Problem[], options?: ErrorOptions) {
    super("invalid", options);
    this.problems = problems;
  }
}
/** A failure that already has its words, and perhaps a way out. */
class Told extends Error {
  readonly text: readonly string[];
  readonly recover: readonly Recovery[];
  constructor(text: readonly string[], recover: readonly Recovery[] = []) {
    super("told");
    this.text = text;
    this.recover = recover;
  }
}

/** Server codes that belong to one field, and the field they belong to. */
type Pins = Readonly<Record<string, Marked>>;
type Job = {
  readonly zone: Zone;
  readonly progress?: string | undefined;
  readonly pins?: Pins | undefined;
  /** The button that was pressed. */
  readonly origin?: HTMLElement | undefined;
  /** Set for a failure nobody asked for, which must not take focus from their work. */
  readonly quiet?: boolean;
};
// The zone of the running action, and the zone that still shows a result.
let running: Zone | undefined, lit: Zone | undefined;
// The progress last said for the running action.
let underWay: string | undefined;
/** Change the progress text of the running action. */
function say(text: string) {
  // The ways out stay in place while one of them is working.
  running?.show({ kind: "working", text: [text], recover: running.notice()?.recover ?? [] });
  underWay = text;
  announce(text);
}
/** Leave a result beside the button once the running action ends. */
function finished(text: string) {
  running?.show({ kind: "done", text: [text], recover: [] });
  announce(text);
}
async function task(fn: Action, job: Job): Promise<void> {
  if (busy()) return;
  setBusy(true);
  calm();
  unflag(job.zone);
  if (lit !== job.zone) lit?.show(undefined);
  lit = running = job.zone;
  // A way out that was pressed stays on screen while it runs, so focus stays on it.
  const kept = job.origin?.closest(".recover") ? (job.zone.notice()?.recover ?? []) : [];
  job.zone.show(
    job.progress || kept.length
      ? { kind: "working", text: job.progress ? [job.progress] : [], recover: kept }
      : undefined,
  );
  underWay = job.progress;
  if (job.progress) announce(job.progress);
  try {
    await fn();
    if (job.zone.notice()?.kind === "working") job.zone.show(undefined);
    // The pressed button can be gone by now. Focus must not fall back to the page top.
    queueMicrotask(() => {
      if (document.activeElement && document.activeElement !== document.body) return;
      const place = job.zone.place;
      if (place?.isConnected) place.focus({ preventScroll: true });
      if (document.activeElement === document.body) mainHeading()?.focus({ preventScroll: true });
    });
  } catch (error) {
    report(error, fn, job);
  } finally {
    running = undefined;
    setBusy(false);
    unsay(underWay);
  }
}
/** The words for a failure. An unlisted one is a defect, so its cause stays visible. */
function words(error: unknown): string {
  const known = lookup("error." + codeOf(error));
  if (known === undefined) console.error(error);
  return known ?? t("error.fallback");
}
/** Every failure is shown, next to what caused it. Known codes get their own advice. */
function report(error: unknown, retry: Action, job: Job) {
  if (error instanceof Invalid) {
    for (const [field, ...messages] of error.problems) flag(field, messages, job.zone);
    const count = error.problems.length;
    const each = error.problems.flatMap(([, ...messages]) => messages);
    const total = count > 1 ? tally(count) : undefined;
    job.zone.show(total);
    alarm([...(total?.text ?? []), ...each]);
    const first = error.problems[0]?.[0];
    if (first) attend(first.el);
    return;
  }
  let text: readonly string[], recover: readonly Recovery[];
  if (error instanceof Told) ({ text, recover } = error);
  else {
    text = [words(error)];
    const field = job.pins?.[codeOf(error)];
    if (field) {
      job.zone.show(undefined);
      flag(field, text, job.zone);
      alarm(text);
      attend(field.el);
      return;
    }
    recover = recovery(codeOf(error), retry, job);
  }
  job.zone.show({ kind: "problem", text, recover });
  alarm(text);
  if (job.quiet) return;
  queueMicrotask(() => {
    let place = job.zone.place;
    if (!place?.isConnected && job.zone !== pageZone) {
      // The buttons went with what they acted on, and their place with them. The words
      // are written at the top of the page instead.
      job.zone.show(undefined);
      lit = pageZone;
      pageZone.show({ kind: "problem", text, recover });
      place = pageZone.place;
    }
    if (!place?.isConnected) return;
    const way = place.querySelector<HTMLElement>(".recover button");
    // Focus goes to the way out when there is one. Otherwise it stays on the
    // button that was pressed, while that button is still there.
    if (way) way.focus({ preventScroll: true });
    else if (!job.origin?.isConnected || document.activeElement !== job.origin)
      place.focus({ preventScroll: true });
    place.scrollIntoView({ block: "nearest" });
  });
}
/** A signed-out or stale session is repaired in place, then the action runs again. */
function recovery(code: string, retry: Action, job: Job): Recovery[] {
  if (code !== "sign-in-required" && code !== "fresh-sign-in-required") return [];
  if (code === "sign-in-required") setLapsed(true);
  const options: Recovery[] = [];
  const again = async () => {
    let same: boolean;
    try {
      same = await reauthenticate();
    } catch (error) {
      // A closed passkey prompt leaves the same way out on offer.
      throw new Told([words(error)], options);
    }
    if (!same) return;
    if (job.progress) say(job.progress);
    await retry();
  };
  options.push({
    label: code === "fresh-sign-in-required" ? t("session.signIn.lock") : t("session.signIn"),
    run: again,
    progress: t("progress.passkey"),
    pins: job.pins,
  });
  if (session()?.google)
    options.push({ label: t("session.google"), run: googleSignIn, progress: t("progress.google") });
  return options;
}

function Feedback(props: { zone: Zone }) {
  const lines = (kind: Notice["kind"]) => {
    const notice = props.zone.notice();
    return notice?.kind === kind ? notice.text : [];
  };
  return (
    <div
      class="feedback"
      tabindex="-1"
      ref={(node) => {
        props.zone.place = node;
      }}
    >
      <p class="working">{lines("working")[0]}</p>
      <p class="done">{lines("done")[0]}</p>
      <div class="problem">
        <For each={lines("problem")}>{(line) => <p>{line}</p>}</For>
      </div>
      <Show when={props.zone.notice()?.recover.length}>
        <div class="actions recover">
          <For each={props.zone.notice()?.recover}>
            {(way) => (
              <Act run={way.run} progress={way.progress} pins={way.pins}>
                {way.label}
              </Act>
            )}
          </For>
        </div>
      </Show>
    </div>
  );
}
/** A group of buttons with the place where their progress and failures are written. */
function Actions(props: { children: JSX.Element; stack?: boolean }) {
  const zone = createZone();
  return (
    <ZoneContext.Provider value={zone}>
      <div class={props.stack ? "stack" : "actions"}>{props.children}</div>
      <Feedback zone={zone} />
    </ZoneContext.Provider>
  );
}
function Act(props: {
  run: Action;
  testId?: string;
  children: JSX.Element;
  tone?: "link" | "secondary" | "danger";
  size?: "sm";
  progress?: string | undefined;
  pins?: Pins | undefined;
  /** The accessible name, when the visible words need the row they sit in. */
  label?: string;
  ref?: (node: HTMLButtonElement) => void;
  describedby?: string;
}) {
  const zone = useContext(ZoneContext) ?? pageZone;
  const [working, setWorking] = createSignal(false);
  return (
    <Button
      type="button"
      ref={props.ref}
      variant={props.tone === "secondary" ? "outline" : (props.tone ?? "default")}
      size={props.size ?? "default"}
      // A busy button keeps focus, so it is marked disabled and not removed from the tab order.
      // Nothing is at work while a question waits for its answer.
      class={
        (props.tone ?? "") +
        " aria-disabled:cursor-progress aria-disabled:opacity-60" +
        (working() && !question() ? " working" : "")
      }
      aria-disabled={busy()}
      data-testid={props.testId}
      aria-label={props.label}
      aria-describedby={props.describedby}
      onClick={(event) => {
        if (busy()) return;
        setWorking(true);
        void task(props.run, {
          zone,
          progress: props.progress,
          pins: props.pins,
          origin: event.currentTarget,
        }).finally(() => setWorking(false));
      }}
    >
      {props.children}
    </Button>
  );
}
function Errors(props: { for: Marked }) {
  return (
    <div class="field-error" id={props.for.id + "-error"}>
      <For each={props.for.errors()}>{(message) => <p>{message}</p>}</For>
    </div>
  );
}
/** A label, its help, the control and the place for its error. */
function Field(props: { for: Marked; label: string; help?: string; children: JSX.Element }) {
  return (
    <div class="field">
      <label for={props.for.id}>{props.label}</label>
      <p class="muted" id={props.for.id + "-help"}>
        {props.help}
      </p>
      {props.children}
      <Errors for={props.for} />
    </div>
  );
}
/** A checkbox whose whole row is the target. */
function Check(props: {
  for?: Control<HTMLInputElement>;
  children: JSX.Element;
  /** Set when an action waits for this box, which then stands out as its own step. */
  confirm?: boolean;
  onChange?: (checked: boolean) => void;
}) {
  const field = props.for ?? control<HTMLInputElement>();
  return (
    <div class="field">
      <label class={props.confirm ? "check confirm" : "check"}>
        <input
          type="checkbox"
          {...wire(field)}
          onChange={(event) => props.onChange?.(event.currentTarget.checked)}
        />
        <span>{props.children}</span>
      </label>
      <p class="muted" id={field.id + "-help"} />
      <Errors for={field} />
    </div>
  );
}

async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch (error) {
    // Clipboard access was refused or is absent on this origin. Offer manual copying.
    if (error instanceof DOMException || error instanceof TypeError) return false;
    throw error;
  }
}
/** Leave the text ready to copy by hand. */
function selectText(node: HTMLElement | undefined) {
  if (node instanceof HTMLInputElement) node.select();
  else if (node) getSelection()?.selectAllChildren(node);
}
/** Copies at once. The label says so for a few seconds, then offers the copy again. */
function Copy(props: {
  text: () => string;
  label: string;
  done: string;
  blocked: string;
  /** Said to a screen reader in place of “Copied.”. */
  said?: string;
  /** The accessible name, when several of these buttons share a list. */
  named?: string;
  tone?: "secondary" | "link";
  onBlocked?: () => void;
}) {
  const [state, setState] = createSignal<"ready" | "copied" | "blocked">("ready");
  let timer: ReturnType<typeof setTimeout> | undefined;
  onCleanup(() => clearTimeout(timer));
  async function copy() {
    clearTimeout(timer);
    if (await copyText(props.text())) {
      setState("copied");
      announce(props.said ?? t("status.copied"));
      timer = setTimeout(() => setState("ready"), 4000);
    } else {
      setState("blocked");
      props.onBlocked?.();
      alarm([props.blocked]);
    }
  }
  return (
    <>
      <Button
        type="button"
        variant={props.tone === "link" ? "link" : "outline"}
        class={props.tone ?? "secondary"}
        aria-label={state() === "copied" ? undefined : props.named}
        onClick={() => void copy()}
      >
        {state() === "copied" ? props.done : props.label}
      </Button>
      <Show when={state() === "blocked"}>
        <p class="muted blocked">{props.blocked}</p>
      </Show>
    </>
  );
}

type Question = {
  readonly title: string;
  readonly body: readonly string[];
  readonly yes: string;
  readonly no: string;
  /** Set when saying yes takes something away from a voter. */
  readonly grave?: true;
  readonly settle: (answer: boolean) => void;
};
const [question, setQuestion] = createSignal<Question>();
/** Ask before an act that cannot be taken back. Resolves to the answer. */
function ask(asked: Omit<Question, "settle">): Promise<boolean> {
  return new Promise((resolve) => setQuestion({ ...asked, settle: resolve }));
}
function Confirmation() {
  const dialog = slot<HTMLDialogElement>(),
    keep = slot<HTMLButtonElement>();
  function settle(answer: boolean) {
    const asked = question();
    // Closing returns focus to the button that opened the dialog.
    dialog.el?.close();
    setQuestion(undefined);
    asked?.settle(answer);
  }
  createEffect(() => {
    if (!question() || !dialog.el || dialog.el.open) return;
    dialog.el.showModal();
    // The safe answer has focus, so Enter does not carry out the act.
    keep.el?.focus();
  });
  return (
    <dialog
      ref={dialog.set}
      aria-labelledby="ask-title"
      aria-describedby="ask-body"
      onCancel={(event) => {
        event.preventDefault();
        settle(false);
      }}
    >
      <Show when={question()} keyed>
        {(asked) => (
          <>
            <h2 id="ask-title">{asked.title}</h2>
            <div id="ask-body">
              <For each={asked.body}>{(line) => <p>{line}</p>}</For>
            </div>
            <div class="actions">
              <Button
                type="button"
                variant={asked.grave ? "destructive" : "default"}
                onClick={() => settle(true)}
              >
                {asked.yes}
              </Button>
              <Button type="button" variant="outline" ref={keep.set} onClick={() => settle(false)}>
                {asked.no}
              </Button>
            </div>
          </>
        )}
      </Show>
    </dialog>
  );
}

function download(name: string, value: unknown): string {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([JSON.stringify(value)], { type: "application/json" }));
  a.download = name + ".json";
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 30000);
  return a.download;
}
/** Download a server document and say which file the browser is saving. */
async function fetchAndSave(name: string, path: string, body: unknown) {
  finished(t("status.downloaded", { file: download(name, await fetchDocument(path, body)) }));
}
/** The JSON in a chosen file. A missing or unreadable file is a problem with that field. */
async function upload(field: Control<HTMLInputElement>, missing: string): Promise<unknown> {
  const file = field.el.files?.[0];
  if (!file || file.size > 1048576) throw new Invalid([[field, missing]]);
  let parsed: unknown;
  try {
    parsed = JSON.parse(await file.text());
  } catch (cause) {
    // An unreadable file or malformed JSON.
    throw new Invalid([[field, missing]], { cause });
  }
  return parsed;
}
async function failure(res: Response): Promise<string> {
  let data: unknown;
  try {
    data = await res.json();
  } catch (error) {
    // A proxy or crash can answer without a JSON body. WebKit reports that with a
    // DOMException of the same name, which is not a SyntaxError object.
    if (
      error instanceof SyntaxError ||
      (error instanceof DOMException && error.name === "SyntaxError")
    )
      return "failed";
    throw error;
  }
  if (!isFields(data)) return "failed";
  if (isText(data["error"]) && data["error"]) return data["error"];
  if (isText(data["code"]) && data["code"]) return data["code"];
  return "failed";
}
async function send(path: string, body?: unknown): Promise<Response> {
  const init: RequestInit = { cache: "no-store", credentials: "same-origin" };
  if (body !== undefined)
    Object.assign(init, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
  let res: Response;
  try {
    res = await fetch(path, init);
  } catch (cause) {
    // No reply at all: the device is offline or the service is down.
    if (cause instanceof TypeError) throw Error("connection", { cause });
    throw cause;
  }
  // The portal answers its own limits with this code. A proxy in front of it can
  // answer 429 by itself, with no code at all.
  if (res.status === 429) throw Error("slow-down");
  if (!res.ok) throw Error(await failure(res));
  return res;
}
/** A request whose reply carries nothing this page reads. */
async function post(path: string, body: unknown): Promise<void> {
  await send(path, body);
}
/** A reply saved to a file as received. */
async function fetchDocument(path: string, body: unknown): Promise<unknown> {
  const parsed: unknown = await (await send(path, body)).json();
  return parsed;
}
async function api<T>(path: string, expect: Guard<T>, body?: unknown): Promise<T> {
  const parsed: unknown = await (await send(path, body)).json();
  if (!expect(parsed)) throw Error("invalid-response");
  return parsed;
}
const codeOf = (error: unknown): string => (error instanceof Error ? error.message : "");

/**
 * A password manager can answer a passkey request with an object of its own,
 * so ask for the one member used here and not for the browser’s class.
 */
const serializable = (credential: object): credential is { toJSON: () => unknown } =>
  "toJSON" in credential && typeof credential.toJSON === "function";
/** Create or use a passkey and let the server open a session for it. */
async function ceremony(create: boolean) {
  const PK = globalThis.PublicKeyCredential;
  if (!PK?.parseCreationOptionsFromJSON || !PK?.parseRequestOptionsFromJSON || !PK.prototype.toJSON)
    throw Error("no-passkeys");
  const prefix = "/manage/auth/passkey/";
  let credential;
  try {
    credential = create
      ? await navigator.credentials.create({
          publicKey: PK.parseCreationOptionsFromJSON(
            await api(prefix + "generate-register-options", isCreationOptions),
          ),
        })
      : await navigator.credentials.get({
          publicKey: PK.parseRequestOptionsFromJSON(
            await api(prefix + "generate-authenticate-options", isRequestOptions),
          ),
        });
  } catch (cause) {
    // The person closed the prompt, or no passkey for this site is at hand.
    if (cause instanceof DOMException && cause.name === "NotAllowedError")
      throw Error(create ? "cancelled-create" : "cancelled", { cause });
    throw cause;
  }
  if (credential === null) throw Error(create ? "cancelled-create" : "cancelled");
  if (!serializable(credential)) throw Error("no-passkeys");
  const serialized: unknown = credential.toJSON();
  if (!isFields(serialized)) throw Error("no-passkeys");
  const { clientExtensionResults: _, ...proof } = serialized;
  await post(
    prefix + (create ? "verify-registration" : "verify-authentication"),
    create ? { response: proof, createSession: true } : { response: proof },
  );
}
async function signIn(create: boolean) {
  // A browser that signed in from another tab goes to that account. The service
  // does not make a second account for a session that already has one.
  const signedIn = create && (await api("/manage/session", isSession)).name;
  if (!signedIn) await ceremony(create);
  if (!SV_REVIEW_ONLY && bound && token) return join();
  await home();
}
/**
 * Sign in again without leaving the screen. Resolves to false when a
 * different account answered, because nothing on screen belongs to it.
 */
async function reauthenticate(): Promise<boolean> {
  const before = session()?.name;
  await ceremony(false);
  const active = await api("/manage/session", isSession);
  adopt(active);
  if (before == null || active.name === before) return true;
  if (!SV_REVIEW_ONLY && token) await join();
  else {
    await home();
    pageZone.show({ kind: "done", text: [t("session.switched")], recover: [] });
    announce(t("session.switched"));
  }
  return false;
}
async function googleSignIn() {
  const response = await api("/manage/auth/sign-in/social", isRedirect, {
    provider: "google",
    callbackURL: location.origin + location.pathname,
    errorCallbackURL: location.origin + "/manage/auth/error" + (registration ? "/register" : ""),
  });
  let url: URL;
  try {
    url = new URL(response.url);
  } catch {
    throw Error("invalid-redirect");
  }
  if (url.origin !== "https://accounts.google.com" || url.username || url.password)
    throw Error("invalid-redirect");
  location.assign(url.href);
}
function Welcome() {
  const steps = registration
    ? [t("welcome.voter.step.signIn"), t("welcome.voter.step.share"), t("welcome.voter.step.wait")]
    : [
        t("welcome.organizer.step.ballot"),
        t("welcome.organizer.step.invite"),
        t("welcome.organizer.step.lock"),
      ];
  return (
    <div class="intro">
      <div>
        <p class="eyebrow" id="eyebrow">
          {registration ? t("welcome.voter.eyebrow") : t("welcome.organizer.eyebrow")}
        </p>
        <h1 aria-describedby="eyebrow">
          {registration ? t("welcome.voter.title") : t("welcome.organizer.title")}
        </h1>
        <p>{registration ? t("welcome.voter.lead") : t("welcome.organizer.lead")}</p>
        <ol class="steps">
          <For each={steps}>{(step) => <li>{step}</li>}</For>
        </ol>
      </div>
      <Panel class="panel">
        <h2>
          {registration ? t("welcome.voter.panel.title") : t("welcome.organizer.panel.title")}
        </h2>
        <p>{registration ? t("welcome.voter.panel.body") : t("welcome.organizer.panel.body")}</p>
        <Actions stack>
          <Act run={() => signIn(true)} progress={t("progress.passkey")}>
            {t("welcome.createAccount")}
          </Act>
          <Act tone="secondary" run={() => signIn(false)} progress={t("progress.passkey")}>
            {t("welcome.signIn")}
          </Act>
          <Show when={session()?.google}>
            <Act tone="secondary" run={googleSignIn} progress={t("progress.google")}>
              {t("welcome.google")}
            </Act>
          </Show>
        </Actions>
        <p class="muted">{registration ? t("welcome.voter.recovery") : t("welcome.recovery")}</p>
      </Panel>
    </div>
  );
}
async function home() {
  const active = await api("/manage/session", isSession);
  adopt(active);
  if (!active.name)
    return navigate(
      Welcome,
      registration ? t("welcome.voter.title") : t("welcome.organizer.title"),
    );
  if (registration) return myCode();
  await elections();
}
async function accountReference() {
  return (await api("/manage/reference", isReference)).reference;
}
async function myCode() {
  const reference = await accountReference();
  navigate(() => <AccountCode reference={reference} />, t("code.title"));
}
function AccountCode(props: { reference: string }) {
  const code = slot<HTMLElement>();
  return (
    <div class="narrow">
      <Show when={!registration}>
        <Act tone="link" run={elections} progress={t("progress.elections")}>
          {t("nav.allElections")}
        </Act>
      </Show>
      <h1>{t("code.title")}</h1>
      <p>{t("code.lead")}</p>
      <Panel class="panel">
        <code ref={code.set}>{props.reference}</code>
        <div class="actions">
          <Copy
            text={() => props.reference}
            label={t("code.copy")}
            done={t("code.copied")}
            blocked={t("code.blocked")}
            onBlocked={() => selectText(code.el)}
          />
        </div>
        <p class="muted">{t("code.note")}</p>
      </Panel>
      <Panel class="panel">
        <h2>{t("code.next.title")}</h2>
        <ol class="plan">
          <li>{session()?.boundOnly ? t("code.share.issuer") : t("code.share.organizer")}</li>
          <li>{t("code.next.wait")}</li>
          <li>{t("code.next.open")}</li>
        </ol>
      </Panel>
    </div>
  );
}
/** Where an election stands. An unlocked list is of no use once voting was due to open. */
const stage = (e: Pick<Summary, "state" | "start">, at: number): "frozen" | "draft" | "ended" =>
  e.state === "frozen" ? "frozen" : e.start > at ? "draft" : "ended";
function Badge(props: { election: Pick<Summary, "state" | "start">; at: number }) {
  const state = () => stage(props.election, props.at);
  return (
    <span
      class={
        state() === "frozen"
          ? "status"
          : state() === "draft"
            ? "status invited"
            : "status withdrawn"
      }
    >
      {state() === "frozen"
        ? t("state.frozen")
        : state() === "draft"
          ? t("state.draft")
          : t("state.ended")}
    </span>
  );
}
async function elections() {
  if (SV_REVIEW_ONLY)
    return navigate(
      () => (
        <>
          <h1>{t("list.title")}</h1>
          <AssignedDashboard />
        </>
      ),
      t("list.title"),
    );
  else {
    const list = await api("/manage/elections", isSummaries);
    navigate(() => <ElectionList list={list} />, t("list.title"));
  }
}
const newElection = () => navigate(Editor, t("editor.title"));
// A review belongs to one mounted dashboard and one authenticated account.
// Refresh on return from another tab. A late GET or POST may never revive
// a previous account's panel or confirm a different list.
function AssignedDashboard() {
  const owner = session();
  const [assigned, setAssigned] = createSignal(false);
  return (
    <>
      <Show when={session() === owner && !lapsed()}>
        <OperationHost reference={accountReference} assigned={setAssigned} />
      </Show>
      <AssignedReview hideUnassigned={assigned()} />
    </>
  );
}
function AssignedReview(props: { hideUnassigned: boolean }) {
  type ProblemCode =
    | "unassigned"
    | "unavailable"
    | "stale"
    | "forbidden"
    | "signin"
    | "unconfirmed"
    | "proposalFailed";
  const owner = session();
  const [data, setData] = createSignal<Review | "propose" | ProblemCode | null>(null);
  // Preserve edits across tab changes only while the same account still
  // holds the proposal assignment. Nothing is persisted between sessions.
  const draftProposal: Proposal = { title: "", question: "", styles: ["west", "west", "east"] };
  let generation = 0;
  let account: string | undefined;
  const current = (ticket: number) => ticket === generation && session() === owner && !lapsed();

  function problem(error: unknown, fallback: ProblemCode): ProblemCode {
    switch (codeOf(error)) {
      case "sign-in-required":
      case "fresh-sign-in-required":
        return "signin";
      case "review-forbidden":
        return "forbidden";
      case "stale-review":
        return "stale";
      default:
        return fallback;
    }
  }
  async function load() {
    const mine = ++generation;
    setData(null);
    try {
      const { review, canPropose } = await api("/manage/review", isReviewReply);
      if (!current(mine)) return;
      if (!review && !canPropose) {
        if (SV_REVIEW_ONLY) setData("unassigned");
        return;
      }
      const actor = await accountReference();
      if (!current(mine)) return;
      if (account !== undefined && actor !== account) {
        setData("forbidden");
        return;
      }
      account = actor;
      setData(review ?? "propose");
    } catch (error) {
      if (current(mine) && codeOf(error) !== "not-found") setData(problem(error, "unavailable"));
    }
  }
  async function submit(shown: Review | ProposalInput) {
    const approval = "registrations" in shown;
    if (!current(generation)) return;
    if (approval ? shown.approved || shown !== data() : data() !== "propose") return;
    const mine = ++generation;
    try {
      const actor = await accountReference();
      if (!current(mine)) return;
      if (actor !== account) throw Error("review-forbidden");
      const { review } = approval
        ? await api("/manage/approve", isReviewReply, {
            definition: shown.definition,
            roll: shown.roll,
            code: shown.code,
          })
        : await api("/manage/propose", isReviewReply, shown);
      if (!current(mine)) return;
      if (approval ? !confirmsReview(shown, review) : !matchesProposal(shown, review))
        throw Error("stale-review");
      if ((await accountReference()) !== account) throw Error("review-forbidden");
      if (!current(mine)) return;
      setData(review);
      attendTo(approval ? "#review-approved" : "#review-title");
    } catch (error) {
      if (!current(mine)) return;
      // No automatic replay after signing in or after an ambiguous response.
      setData(problem(error, approval ? "unconfirmed" : "proposalFailed"));
      attendTo("#review-problem");
    }
  }
  const suspend = () => {
    generation++;
    setData(null);
  };
  const resumed = () => {
    if (document.hidden) suspend();
    else void load();
  };
  onMount(() => {
    void load();
    document.addEventListener("visibilitychange", resumed);
    onCleanup(() => {
      generation++;
      document.removeEventListener("visibilitychange", resumed);
    });
  });
  return (
    <Show
      when={
        session() === owner &&
        !lapsed() &&
        !(props.hideUnassigned && data() === "unassigned") &&
        data()
      }
      keyed
    >
      {(value) => (
        <Panel class="panel assigned-review" data-testid="review.panel">
          {value === "propose" ? (
            <ProposalForm draft={draftProposal} propose={submit} />
          ) : typeof value === "string" ? (
            <>
              <h2 id="review-problem">
                {value === "stale"
                  ? t("error.stale-review")
                  : value === "forbidden"
                    ? t("error.review-forbidden")
                    : t(`review.${value}` as const)}
              </h2>
              <Actions>
                <Act testId="review.reload" run={value === "signin" ? () => signIn(false) : home}>
                  {value === "signin" ? t("session.signIn") : t("review.reload")}
                </Act>
              </Actions>
            </>
          ) : (
            <ReviewDetails review={value} approve={() => submit(value)} />
          )}
        </Panel>
      )}
    </Show>
  );
}

function ProposalForm(props: {
  draft: Proposal;
  propose: (value: ProposalInput) => Promise<void>;
}) {
  const title = control<HTMLInputElement>();
  const wording = control<HTMLInputElement>();
  const styles = props.draft.styles.map(() => control<HTMLSelectElement>());
  function submit() {
    const errors: Problem[] = [];
    const name = proposalLabel(title.el.value);
    const text = proposalLabel(wording.el.value);
    if (!name) errors.push([title, t("proposal.invalidTitle")]);
    if (!text) errors.push([wording, t("proposal.invalidQuestion")]);
    const selected: Proposal["styles"] = [];
    for (const field of styles) {
      const style = field.el.value;
      if (style === "west" || style === "east") selected.push(style);
      else errors.push([field, t("proposal.invalidStyle")]);
    }
    if (!name || !text || errors.length) throw new Invalid(errors);
    return props.propose({ title: name, question: text, styles: selected });
  }
  return (
    <>
      <p class="eyebrow">{t("proposal.eyebrow")}</p>
      <h2>{t("proposal.heading")}</h2>
      <p>{t("proposal.lead")}</p>
      <Field for={title} label={t("proposal.title")}>
        <Input
          {...wire(title)}
          data-testid="field.proposal.title"
          autocomplete="off"
          readOnly={busy()}
          value={props.draft.title}
          onInput={(event) => {
            props.draft.title = event.currentTarget.value;
            mend(title);
          }}
        />
      </Field>
      <Field for={wording} label={t("proposal.question")} help={t("proposal.answers")}>
        <Input
          {...wire(wording)}
          data-testid="field.proposal.question"
          autocomplete="off"
          readOnly={busy()}
          value={props.draft.question}
          onInput={(event) => {
            props.draft.question = event.currentTarget.value;
            mend(wording);
          }}
        />
      </Field>
      <fieldset>
        <legend>{t("proposal.styles")}</legend>
        <div class="proposal-styles">
          <For each={styles}>
            {(field, i) => (
              <Field for={field} label={t("proposal.voter", { number: i() + 1 })}>
                <select
                  {...wire(field)}
                  data-testid={"field.proposal.style/" + i()}
                  disabled={busy()}
                  onChange={(event) => {
                    const style = event.currentTarget.value;
                    if (style === "east" || style === "west") props.draft.styles[i()] = style;
                    mend(field);
                  }}
                >
                  <option value="west" selected={props.draft.styles[i()] === "west"}>
                    {t("proposal.west")}
                  </option>
                  <option value="east" selected={props.draft.styles[i()] === "east"}>
                    {t("proposal.east")}
                  </option>
                </select>
              </Field>
            )}
          </For>
        </div>
      </fieldset>
      <Actions>
        <Act testId="review.propose" run={submit} progress={t("proposal.preparing")}>
          {t("proposal.submit")}
        </Act>
      </Actions>
    </>
  );
}

function ReviewDetails(props: { review: Review; approve: Action }) {
  const review = props.review;
  return (
    <>
      <p class="eyebrow">{t("review.heading")}</p>
      <h2 id="review-title">
        <bdi>{review.title}</bdi>
      </h2>
      <p class="review-question">
        <bdi>{review.question}</bdi>
      </p>
      <div class="review-columns">
        <div>
          <h3>{t("review.voters")}</h3>
          <p class="muted">{t("review.handles")}</p>
          <ol>
            <For each={review.registrations}>
              {(voter) => (
                <li>
                  {t("review.style", { style: voter.style })}
                  <code dir="ltr">{voter.handle}</code>
                </li>
              )}
            </For>
          </ol>
        </div>
        <div>
          <h3>{t("review.codes")}</h3>
          <p class="muted">{t("review.compare")}</p>
          <dl>
            <dt>{t("review.definition")}</dt>
            <dd>
              <code dir="ltr">{review.definition}</code>
            </dd>
            <dt>{t("review.roll")}</dt>
            <dd>
              <code dir="ltr">{review.roll}</code>
            </dd>
            <dt>{t("review.code")}</dt>
            <dd>
              <code dir="ltr">{review.code}</code>
            </dd>
          </dl>
        </div>
      </div>
      <Show
        when={!review.approved}
        fallback={
          <p class="done" data-testid="review.approved" id="review-approved">
            {t("review.approved")}
          </p>
        }
      >
        <Actions>
          <Act testId="review.approve" run={props.approve} progress={t("review.approving")}>
            {t("review.approve")}
          </Act>
        </Actions>
      </Show>
    </>
  );
}

function ElectionList(props: { list: Summary[] }) {
  return (
    <>
      <div class="strip">
        <h1>{t("list.title")}</h1>
        <Show when={props.list.length}>
          <Act run={newElection}>{t("list.new")}</Act>
        </Show>
      </div>
      <Panel class={props.list.length ? "panel" : "panel empty py-14"}>
        <Show when={!props.list.length}>
          <h2>{t("list.empty.title")}</h2>
          <p>{t("list.empty.body")}</p>
          <Act run={newElection}>{t("list.create")}</Act>
        </Show>
        <ul class="seats">
          <For each={props.list}>
            {(e) => (
              <li class="seat">
                <div class="who">
                  <strong>{e.title}</strong>
                  <p class="muted">
                    {rich(
                      "list.row.summary",
                      { line: (text) => <span class="block">{text}</span> },
                      { start: when(e.start), count: e.counts.enrolled },
                    )}
                  </p>
                </div>
                <Badge election={e} at={now()} />
                <Actions>
                  <Act
                    tone="secondary"
                    run={() => view(e.id)}
                    progress={t("progress.election")}
                    label={t("list.row.openNamed", { title: e.title })}
                  >
                    {t("list.row.open")}
                  </Act>
                </Actions>
              </li>
            )}
          </For>
        </ul>
      </Panel>
    </>
  );
}
function Schedule(props: { data: Pick<Manifest, "start" | "stop"> }) {
  return (
    <>
      <p>{t("ballot.opens", { when: when(props.data.start) })}</p>
      <p>{t("ballot.closes", { when: when(props.data.stop) })}</p>
    </>
  );
}
function Ballot(props: { contests: Manifest["contests"] }) {
  return (
    <For each={props.contests}>
      {([name, choices]) => (
        <>
          <h3>{name}</h3>
          <ul>
            <For each={[...choices, t("ballot.blank")]}>{(choice) => <li>{choice}</li>}</For>
          </ul>
        </>
      )}
    </For>
  );
}
function localTime(days: number) {
  const date = new Date(Date.now() + days * 86400000);
  return new Date(+date - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
}
/** The time zone of this device as people name it, such as “Pacific Time”. */
function timeZone(): string {
  const named = new Intl.DateTimeFormat(i18n.formatLocale, { timeZoneName: "longGeneric" })
    .formatToParts()
    .find((part) => part.type === "timeZoneName");
  return named?.value ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
}
type Draft = { name: Control<HTMLInputElement>; choices: Control<HTMLTextAreaElement> };
const draft = (): Draft => ({ name: control(), choices: control() });
// The registrar accepts printable ASCII only. Saying so here names the field.
const plain = (text: string) => /^[ -~]{1,308}$/.test(text);
function Editor() {
  const [drafts, setDrafts] = createSignal([draft()]);
  const [review, setReview] = createSignal<Manifest>();
  const title = control<HTMLInputElement>(),
    start = control<HTMLInputElement>(),
    stop = control<HTMLInputElement>();
  /** Read the form. Every problem is collected, so all of them show at once. */
  function preview() {
    const problems: Problem[] = [];
    const name = title.el.value.trim();
    if (!name) problems.push([title, t("editor.name.missing")]);
    else if (!plain(name)) problems.push([title, t("editor.name.plain")]);
    const opens = Date.parse(start.el.value) / 1000,
      closes = Date.parse(stop.el.value) / 1000;
    if (!Number.isFinite(opens)) problems.push([start, t("editor.opens.missing")]);
    else if (opens <= now()) problems.push([start, t("editor.opens.past")]);
    if (!Number.isFinite(closes)) problems.push([stop, t("editor.closes.missing")]);
    else if (Number.isFinite(opens) && closes <= opens)
      problems.push([stop, t("editor.closes.early")]);
    const names = new Set<string>();
    let width = 0;
    const contests = drafts().map((entry, index): [string, string[]] => {
      const number = index + 1;
      const wording = entry.name.el.value.trim();
      if (!wording) problems.push([entry.name, t("editor.question.missing", { number })]);
      else if (!plain(wording)) problems.push([entry.name, t("editor.question.plain", { number })]);
      else if (names.has(wording))
        problems.push([entry.name, t("editor.question.repeated", { number })]);
      names.add(wording);
      const choices = entry.choices.el.value
        .split("\n")
        .map((line) => line.trim())
        .filter(Boolean);
      const repeated = choices.find((choice, at) => choices.indexOf(choice) !== at);
      if (choices.length < 2) problems.push([entry.choices, t("editor.choices.few", { number })]);
      else if (choices.length > 31)
        problems.push([entry.choices, t("editor.choices.many", { number })]);
      else if (choices.some(readsAsBlank))
        problems.push([entry.choices, t("editor.choices.blank", { number })]);
      else if (repeated !== undefined)
        problems.push([entry.choices, t("editor.choices.repeated", { number, choice: repeated })]);
      else if (!choices.every(plain))
        problems.push([entry.choices, t("editor.choices.plain", { number })]);
      width += choices.length + 1;
      return [wording, choices];
    });
    const last = drafts().at(-1);
    if (width > 128 && !problems.length && last)
      problems.push([last.choices, t("editor.choices.total")]);
    if (problems.length) throw new Invalid(problems);
    setReview({ title: name, start: opens, stop: closes, contests });
    attendTo("#preview");
  }
  function addQuestion() {
    if (drafts().length >= 16) throw new Told([t("editor.question.limit")]);
    const added = draft();
    setDrafts((old) => [...old, added]);
    added.name.el.focus();
  }
  async function create(data: Manifest) {
    try {
      detail(await api("/manage/create", isElection, data));
    } catch (error) {
      // The registrar refused what was entered. Show the form again with its fields.
      if (/^(invalid-(title|window|contests)|blank-choice)$/.test(codeOf(error)))
        setReview(undefined);
      throw error;
    }
  }
  const pins = (): Pins => {
    const first = drafts()[0];
    return {
      "invalid-title": title,
      "invalid-window": start,
      ...(first && { "invalid-contests": first.name }),
    };
  };
  return (
    <div class="narrow">
      <Act tone="link" run={elections} progress={t("progress.elections")}>
        {t("nav.backToElections")}
      </Act>
      <h1>{t("editor.title")}</h1>
      <p>{t("editor.lead")}</p>
      <Panel class="panel" hidden={!!review()}>
        <Field for={title} label={t("editor.name.label")} help={t("editor.name.help")}>
          <Input {...wire(title)} autocomplete="off" />
        </Field>
        <div class="dates">
          <Field for={start} label={t("editor.opens.label")}>
            <Input {...wire(start)} type="datetime-local" value={localTime(3)} />
          </Field>
          <Field for={stop} label={t("editor.closes.label")}>
            <Input {...wire(stop)} type="datetime-local" value={localTime(4)} />
          </Field>
        </div>
        <p class="muted">{t("editor.timeZone", { zone: timeZone() })}</p>
        <For each={drafts()}>
          {(entry, index) => (
            <fieldset>
              <legend>{t("editor.question.legend", { number: index() + 1 })}</legend>
              <Field
                for={entry.name}
                label={t("editor.question.label")}
                help={t("editor.question.help")}
              >
                <Input {...wire(entry.name)} autocomplete="off" />
              </Field>
              <Field
                for={entry.choices}
                label={t("editor.choices.label")}
                help={t("editor.choices.help")}
              >
                <textarea {...wire(entry.choices)} rows={3} />
              </Field>
              <Show when={drafts().length > 1}>
                <Act
                  tone="link"
                  run={() => setDrafts((old) => old.filter((item) => item !== entry))}
                >
                  {t("editor.question.remove", { number: index() + 1 })}
                </Act>
              </Show>
            </fieldset>
          )}
        </For>
        <p class="muted">{t("editor.blankNote")}</p>
        <Actions>
          <Act tone="link" run={addQuestion}>
            {t("editor.question.add")}
          </Act>
        </Actions>
        <Actions>
          <Act run={preview}>{t("editor.review")}</Act>
        </Actions>
      </Panel>
      <Show when={review()} keyed>
        {(data) => (
          <Panel class="panel">
            <h2 id="preview" tabindex="-1">
              {t("editor.check.title")}
            </h2>
            <p class="lead">
              <strong>{data.title}</strong>
            </p>
            <Schedule data={data} />
            <Ballot contests={data.contests} />
            <p>{t("editor.fixedNote")}</p>
            <Actions>
              <Act run={() => create(data)} progress={t("progress.creating")} pins={pins()}>
                {t("editor.create")}
              </Act>
              <Act
                tone="secondary"
                run={() => {
                  setReview(undefined);
                  title.el.focus();
                }}
              >
                {t("editor.edit")}
              </Act>
            </Actions>
          </Panel>
        )}
      </Show>
    </div>
  );
}

async function view(id: string) {
  detail(await api("/manage/view", isElection, { id }));
}
function detail(e: Election, focus?: string) {
  navigate(() => <ElectionDetail data={e} />, e.title, focus);
}
const linkOf = (link: Invitation) =>
  location.origin + (link.bound ? "/#member=" : "/#join=") + link.token;

type Entry = { line: number; label: string; code: string; text: string };
const accountCode = /^[A-Za-z0-9_-]{43}$/;
/** A long unbroken run of account-code letters, whatever its length. */
const codeLike = (text: string) => /^[A-Za-z0-9_-]{30,}$/.test(text);
/**
 * A voter label as the registrar will store it. Pasted text can carry marks
 * nobody can see, which the registrar refuses, so they are dropped here.
 */
const tidy = (label: string) =>
  label
    .normalize("NFKC")
    .replace(/[\p{Cf}\p{Cs}]/gu, "")
    .replace(/\p{Cc}/gu, " ")
    .normalize("NFKC")
    .trim()
    .replace(/\s+/g, " ");
/**
 * Read pasted voters, one per line: a label, then optionally the voter’s
 * account code after a comma, semicolon, space or spreadsheet tab. Every
 * problem names its line, and nothing is sent while there is one.
 */
function parseVoters(
  text: string,
  taken: ReadonlySet<string>,
): { entries: Entry[]; problems: string[] } {
  const entries: Entry[] = [],
    problems: string[] = [];
  const labels = new Map<string, number>(),
    codes = new Map<string, number>();
  for (const [index, raw] of text.split(/\r?\n/).entries()) {
    const line = index + 1;
    const cells = raw
      .split("\t")
      .map((cell) => cell.trim())
      .filter(Boolean);
    if (!cells.length) continue;
    const whole = cells.join(" ");
    const tail = /^(.*?)[\s,;]+([A-Za-z0-9_-]+)$/.exec(whole);
    let label = whole,
      code = "";
    if (tail && codeLike(tail[2] ?? "")) [, label = "", code = ""] = tail;
    else if (codeLike(whole)) {
      problems.push(t("invite.problem.noLabel", { line }));
      continue;
    }
    label = tidy(label.replace(/[,;]+$/, ""));
    if (!label) {
      problems.push(t("invite.problem.noLabel", { line }));
      continue;
    }
    if (label.length > 128) {
      problems.push(t("invite.problem.long", { line }));
      continue;
    }
    if (code && !accountCode.test(code)) {
      problems.push(t("invite.problem.code", { line, label }));
      continue;
    }
    const key = label.toLowerCase();
    const first = labels.get(key),
      firstCode = code ? codes.get(code) : undefined;
    if (first !== undefined) problems.push(t("invite.problem.repeated", { first, line, label }));
    else if (firstCode !== undefined)
      problems.push(t("invite.problem.repeatedCode", { first: firstCode, line }));
    else if (taken.has(key)) problems.push(t("invite.problem.taken", { line, label }));
    else entries.push({ line, label, code, text: code ? label + ", " + code : label });
    labels.set(key, first ?? line);
    if (code) codes.set(code, firstCode ?? line);
  }
  const shown = problems.slice(0, 5);
  if (problems.length > shown.length)
    shown.push(t("invite.problem.more", { count: problems.length - shown.length }));
  return { entries, problems: shown };
}
/** Why the registrar refused one voter, in words that name the voter. */
function refusal(code: string, label: string): string {
  if (code === "duplicate-label") return t("invite.fail.duplicate", { label });
  if (code === "invalid-label") return t("invite.fail.label", { label });
  if (code === "invalid-reference") return t("invite.fail.code", { label });
  return lookup("error." + code) ?? t("invite.fail.other", { label });
}
/**
 * Create invitations one after another, so each failure names its voter and
 * what was already created is kept. Returns what was made and where it stopped.
 */
async function inviteEach(
  id: string,
  voters: readonly { label: string; code: string }[],
): Promise<{ made: Invitation[]; stopped: { label: string; cause: unknown } | undefined }> {
  const made: Invitation[] = [];
  for (const [index, voter] of voters.entries()) {
    say(t("progress.inviting", { done: index + 1, total: voters.length }));
    try {
      made.push(
        await api("/manage/invite", isInvitation, {
          id,
          label: voter.label,
          reference: voter.code,
        }),
      );
    } catch (cause) {
      return { made, stopped: { label: voter.label, cause } };
    }
  }
  return { made, stopped: undefined };
}
function AddVoters(props: {
  id: string;
  field: Control<HTMLTextAreaElement>;
  taken: () => ReadonlySet<string>;
  onMade: (made: readonly Invitation[]) => Promise<void>;
}) {
  const lines = props.field;
  const registrationURL = location.origin + "/register";
  const wired = wire(lines, () => parseVoters(lines.el.value, props.taken()).problems);
  // The box grows with a pasted list, so the lines a problem names can be seen.
  const [rows, setRows] = createSignal(3);
  const fit = () => {
    const box = lines.el;
    let count = Math.min(14, Math.max(3, box.value.split("\n").length));
    box.rows = count;
    // A long line wraps on a narrow screen and takes rows of its own.
    while (count < 14 && box.scrollHeight > box.clientHeight) box.rows = ++count;
    setRows(count);
  };
  // Turning a phone moves the places where the lines wrap.
  addEventListener("resize", fit);
  onCleanup(() => removeEventListener("resize", fit));
  async function create() {
    const { entries, problems } = parseVoters(lines.el.value, props.taken());
    if (problems.length) throw new Invalid([[lines, ...problems]]);
    if (!entries.length) throw new Invalid([[lines, t("invite.problem.empty")]]);
    const { made, stopped } = await inviteEach(props.id, entries);
    // What was not created stays in the box, ready to be sent again.
    lines.el.value = entries
      .slice(made.length)
      .map((entry) => entry.text)
      .join("\n");
    fit();
    if (made.length) await props.onMade(made);
    if (!stopped) return finished(t("invite.created", { count: made.length }));
    const code = codeOf(stopped.cause);
    if (code === "sign-in-required") throw stopped.cause;
    const partial = made.length ? [t("invite.partial", { count: made.length })] : [];
    throw new Invalid([[lines, refusal(code, stopped.label), ...partial]]);
  }
  return (
    <section class="add">
      <h3>{t("invite.title")}</h3>
      <Field for={lines} label={t("invite.lines.label")} help={t("invite.lines.help")}>
        <textarea
          {...wired}
          onInput={() => {
            wired.onInput();
            fit();
          }}
          rows={rows()}
          autocomplete="off"
          spellcheck={false}
        />
      </Field>
      <p class="muted">{t("invite.code.help")}</p>
      <div class="actions">
        <Copy
          tone="link"
          text={() => registrationURL}
          label={t("invite.signUp.copy")}
          done={t("invite.signUp.copied")}
          said={t("invite.signUp.copied")}
          blocked={t("invite.signUp.blocked", { url: registrationURL })}
        />
      </div>
      <Actions>
        <Act run={create}>{t("invite.create")}</Act>
      </Actions>
    </section>
  );
}
function SignedInvite(props: {
  id: string;
  roster: Roster;
  onImported: (next: Election) => void;
  onMade: (made: readonly Invitation[]) => Promise<void>;
}) {
  const file = control<HTMLInputElement>();
  const id = props.id;
  async function importRoster() {
    const signed = await upload(file, t("roster.file.missing"));
    try {
      props.onImported(await api("/manage/import-roster", isElection, { id, signed }));
    } catch (error) {
      // Another window imported it first. Show what the election now holds.
      if (codeOf(error) !== "roster-already-set") throw error;
      props.onImported(await api("/manage/view", isElection, { id }));
      announce(t("error.roster-already-set"));
    }
    attendTo("#to-invite");
  }
  async function invite(labels: readonly string[]) {
    const { made, stopped } = await inviteEach(
      id,
      labels.map((label) => ({ label, code: "" })),
    );
    if (made.length) await props.onMade(made);
    if (!stopped) return finished(t("invite.created", { count: made.length }));
    throw stopped.cause;
  }
  return (
    <section class="add">
      <h3>{t("roster.title")}</h3>
      <p class="muted">
        {t("roster.scope", { district: props.roster.district, style: props.roster.style })}
      </p>
      <details>
        <summary>{t("roster.who.summary")}</summary>
        <ul>
          <li>{t("roster.who.organizer")}</li>
          <li>{t("roster.who.issuer")}</li>
          <li>{t("roster.who.reviewer")}</li>
          <li>{t("roster.who.team")}</li>
        </ul>
      </details>
      <Show
        when={props.roster.digest}
        fallback={
          <>
            <p>{t("roster.request.body")}</p>
            <Actions>
              <Act
                tone="secondary"
                run={() => fetchAndSave("safevote-request", "/manage/roster-request", { id })}
                progress={t("progress.request")}
              >
                {t("roster.request.download")}
              </Act>
            </Actions>
            <p class="muted">
              {t("roster.request.register", { url: location.origin + "/register" })}
            </p>
            <Field for={file} label={t("roster.file.label")} help={t("roster.file.help")}>
              <Input {...wire(file)} type="file" accept=".json,application/json" />
            </Field>
            <Actions>
              <Act
                run={importRoster}
                progress={t("progress.importing")}
                pins={{
                  "invalid-roster": file,
                  "invalid-roster-signature": file,
                  "wrong-roster-scope": file,
                  "wrong-ballot-style": file,
                }}
              >
                {t("roster.import")}
              </Act>
            </Actions>
          </>
        }
      >
        <p>{t("roster.verified")}</p>
        <Show when={props.roster.missing.length}>
          <h3 id="to-invite" tabindex="-1">
            {t("roster.missing.title")}
          </h3>
          <ul class="seats">
            <For each={props.roster.missing}>
              {(label) => (
                <li class="seat">
                  <div class="who">
                    <strong class="font-mono text-sm">{label}</strong>
                  </div>
                  <Actions>
                    <Act run={() => invite([label])} label={t("roster.invite.named", { label })}>
                      {t("roster.invite.one")}
                    </Act>
                  </Actions>
                </li>
              )}
            </For>
          </ul>
          <Show when={props.roster.missing.length > 1}>
            <Actions>
              <Act tone="secondary" run={() => invite([...props.roster.missing])}>
                {t("roster.invite.all")}
              </Act>
            </Actions>
          </Show>
        </Show>
      </Show>
    </section>
  );
}
function SeatRow(props: {
  id: string;
  seat: Seat;
  link: Invitation | undefined;
  editable: boolean;
  signed: boolean;
  at: number;
  onChange: (next: Election) => void;
  onLink: (link: Invitation) => void;
}) {
  const label = () => props.seat.label;
  const pending = () => props.seat.status === "invited";
  const transition = () => ({ id: props.id, seatId: props.seat.id });
  const name = slot<HTMLElement>(),
    field = slot<HTMLInputElement>();
  /** Take the voter list as the service now holds it. */
  const latest = async () =>
    props.onChange(await api("/manage/view", isElection, { id: props.id }));
  async function reissue() {
    const sure = await ask({
      title: t("seat.reissue.title", { label: label() }),
      body: [t("seat.reissue.body", { label: label() })],
      yes: t("seat.reissue.yes"),
      no: t("seat.reissue.no"),
    });
    if (!sure) return;
    say(t("progress.reissuing", { label: label() }));
    try {
      props.onLink(await api("/manage/reissue", isInvitation, transition()));
    } catch (error) {
      if (codeOf(error) !== "seat-unavailable") throw error;
      // Someone else changed this voter first. Show the list as it now is, and say who it was.
      await latest();
      throw new Told([t("seat.reissue.late", { label: label() })]);
    }
    finished(t("seat.reissue.done", { label: label() }));
    if (field.el) attend(field.el);
  }
  async function withdraw() {
    const who = label();
    const sure = await ask({
      title: t("seat.withdraw.title", { label: who }),
      body: [
        pending()
          ? t("seat.withdraw.body.invited", { label: who })
          : t("seat.withdraw.body.enrolled", { label: who }),
        t("seat.withdraw.body.undo", { label: who }),
        ...(props.signed ? [t("seat.withdraw.body.signed", { label: who })] : []),
      ],
      yes: t("seat.withdraw.yes", { label: who }),
      no: t("seat.withdraw.no", { label: who }),
      grave: true,
    });
    if (!sure) return;
    say(t("progress.withdrawing", { label: who }));
    try {
      props.onChange(await api("/manage/withdraw", isElection, transition()));
    } catch (error) {
      if (codeOf(error) !== "seat-unavailable") throw error;
      // Someone else withdrew this voter first, which is the result that was asked for.
      await latest();
      if (props.seat.status !== "withdrawn") throw error;
    }
    announce(t("seat.withdraw.done", { label: who }));
    // The buttons of a withdrawn voter are gone, so focus moves to the name.
    if (name.el) attend(name.el, "nearest");
  }
  return (
    <li class="seat">
      <div class="who">
        <strong ref={name.set} tabindex="-1">
          {label()}
        </strong>
      </div>
      <span class={"status " + props.seat.status}>
        {pending()
          ? (props.seat.expires ?? 0) < props.at
            ? t("seat.expired")
            : t("seat.waiting")
          : props.seat.status === "enrolled"
            ? t("seat.enrolled")
            : t("seat.withdrawn")}
      </span>
      <Show when={props.editable && props.seat.status !== "withdrawn"}>
        <Actions>
          <Show when={pending()}>
            <Act
              tone="secondary"
              size="sm"
              run={reissue}
              label={t("seat.reissue.named", { label: label() })}
            >
              {t("seat.reissue")}
            </Act>
          </Show>
          <Act
            tone="danger"
            size="sm"
            run={withdraw}
            label={t("seat.withdraw.named", { label: label() })}
          >
            {t("seat.withdraw")}
          </Act>
        </Actions>
      </Show>
      <Show when={props.link} keyed>
        {(link) => (
          <div class="link">
            <label for={"link-" + props.seat.id}>
              {t("invite.link.label", { label: label() })}
            </label>
            <p class="muted" id={"link-" + props.seat.id + "-help"}>
              {link.bound
                ? t("invite.link.bound", { expires: when(link.expires) })
                : t("invite.link.open", { expires: when(link.expires) })}
            </p>
            <div class="copy">
              <Input
                id={"link-" + props.seat.id}
                ref={field.set}
                readOnly
                value={linkOf(link)}
                aria-describedby={"link-" + props.seat.id + "-help"}
                onFocus={(event) => event.currentTarget.select()}
              />
              <Copy
                text={() => linkOf(link)}
                label={t("invite.link.copy")}
                named={t("invite.link.copyNamed", { label: label() })}
                done={t("invite.link.copied")}
                blocked={t("invite.link.blocked")}
                onBlocked={() => selectText(field.el)}
              />
            </div>
          </div>
        )}
      </Show>
    </li>
  );
}
/** Everyone invited has enrolled, so the list can be reviewed and locked. */
const ready = (e: Election) =>
  !e.counts.invited && e.counts.enrolled > 0 && !e.roster?.missing.length;
function ElectionDetail(props: { data: Election }) {
  const [e, setE] = createStore<Election>(props.data);
  // Invitation links are returned once. They are kept only while this screen is open.
  const [links, setLinks] = createSignal<ReadonlyMap<string, Invitation>>(new Map());
  const [at, setAt] = createSignal(now());
  const [offline, setOffline] = createSignal(false);
  const lines = control<HTMLTextAreaElement>();
  const id = props.data.id;
  const editable = () => stage(e, at()) === "draft";
  const ended = () => stage(e, at()) === "ended";
  const taken = () =>
    new Set(
      e.seats.filter((s) => s.status !== "withdrawn").map((s) => tidy(s.label).toLowerCase()),
    );
  /** Take a newer copy of the election without disturbing focus or typed text. */
  function apply(next: Election) {
    if (next.revision < e.revision) return;
    const waiting = new Set(e.seats.filter((s) => s.status === "invited").map((s) => s.id));
    setE(reconcile(next, { key: "id" }));
    const pending = new Set(next.seats.filter((s) => s.status === "invited").map((s) => s.id));
    // A link that was used or withdrawn is of no further use.
    if ([...links().keys()].some((key) => !pending.has(key))) {
      setLinks(new Map([...links()].filter(([key]) => pending.has(key))));
      // Once the last link is gone, a result that points to the links is out of date.
      if (!links().size && lit?.notice()?.kind === "done") lit.show(undefined);
    }
    const joined = next.seats
      .filter((s) => s.status === "enrolled" && waiting.has(s.id))
      .map((s) => s.label);
    if (joined.length)
      announce(t("detail.live.enrolled", { count: joined.length, labels: joined }));
  }
  const remember = (list: readonly Invitation[]) =>
    setLinks(
      new Map([...links(), ...list.map((link): [string, Invitation] => [link.seatId, link])]),
    );
  async function created(list: readonly Invitation[]) {
    remember(list);
    apply(await api("/manage/view", isElection, { id }));
    const first = list[0];
    if (first) attendTo("#link-" + CSS.escape(first.seatId));
  }
  // The list keeps itself current while voters can still enroll.
  let asking = false,
    misses = 0,
    signedOut = false;
  async function load() {
    apply(await api("/manage/view", isElection, { id }));
    misses = 0;
    setOffline(false);
    signedOut = false;
  }
  async function refresh() {
    setAt(now());
    if (asking || busy() || document.hidden || !editable()) return;
    asking = true;
    try {
      const told = signedOut;
      await load();
      // The session came back by itself, for example after a sign-in in another tab.
      if (told) pageZone.show(undefined);
    } catch (error) {
      if (codeOf(error) !== "sign-in-required") {
        if (++misses > 1) setOffline(true);
      } else if (!signedOut && !busy()) {
        // Say so once, at the top of the page, and leave focus where the person is working.
        // After a new sign-in the list is fetched at once.
        signedOut = true;
        report(error, load, { zone: pageZone, quiet: true });
      }
    } finally {
      asking = false;
    }
  }
  const wake = () => void refresh();
  onMount(() => {
    const timer = setInterval(wake, 4000);
    document.addEventListener("visibilitychange", wake);
    onCleanup(() => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", wake);
    });
  });
  async function review() {
    const fresh = await api("/manage/view", isElection, { id });
    apply(fresh);
    if (ready(fresh) && stage(fresh, now()) === "draft")
      navigate(() => <Lock data={fresh} />, t("lock.title"));
  }
  const next = (): { title: string; body: string } => {
    const missing = e.roster?.missing.length ?? 0;
    if (e.roster && !e.roster.digest)
      return { title: t("detail.next.roster"), body: t("detail.before.signed.roster") };
    if (missing)
      return {
        title: t("detail.next.invite", { count: missing }),
        body: t("detail.before.signed.waiting"),
      };
    if (e.counts.invited)
      return {
        title: t("detail.next.waiting", { count: e.counts.invited }),
        body: e.roster ? t("detail.before.signed.waiting") : t("detail.before.invited"),
      };
    if (!e.counts.enrolled) return { title: t("detail.next.add"), body: t("detail.before.empty") };
    return {
      title: t("detail.next.lock"),
      body: e.roster ? t("detail.before.signed.ready") : t("detail.before.ready"),
    };
  };
  /** The links that still work. One that has expired is not offered for copying. */
  const usable = createMemo(() => new Map([...links()].filter(([, link]) => link.expires > at())));
  const allLinks = () =>
    e.seats
      .flatMap((seat) => {
        const link = usable().get(seat.id);
        return link ? [seat.label + "\t" + linkOf(link)] : [];
      })
      .join("\n");
  const digest = slot<HTMLElement>();
  return (
    <>
      <Act tone="link" run={elections} progress={t("progress.elections")}>
        {t("nav.allElections")}
      </Act>
      <div class="strip">
        <h1>{e.title}</h1>
        <Badge election={e} at={at()} />
      </div>
      <p class="lead">
        {ended()
          ? t("detail.ended.schedule", { start: when(e.start) })
          : t("detail.schedule", { start: when(e.start), stop: when(e.stop) })}
      </p>
      <div class="aside next">
        <Show
          when={e.state === "frozen"}
          fallback={
            <Show
              when={editable()}
              fallback={
                <>
                  <h2>{t("detail.ended.title")}</h2>
                  <p>{t("detail.ended.body")}</p>
                  <Actions>
                    <Act run={newElection}>{t("list.new")}</Act>
                  </Actions>
                </>
              }
            >
              <p class="eyebrow" id="next-eyebrow">
                {t("detail.before.title")}
              </p>
              <h2 aria-describedby="next-eyebrow">{next().title}</h2>
              <p>{next().body}</p>
              <p class="muted">{t("detail.before.deadline", { start: when(e.start) })}</p>
              <Show when={ready(e)}>
                <Actions>
                  <Act run={review} progress={t("progress.review")}>
                    {t("detail.before.review")}
                  </Act>
                </Actions>
              </Show>
            </Show>
          }
        >
          <h2 id="handoff" tabindex="-1">
            {t("detail.frozen.title")}
          </h2>
          <p>{t("detail.frozen.body", { count: e.counts.enrolled })}</p>
          <ol class="plan">
            <li>
              <p>{t("detail.frozen.steps.download")}</p>
              <Actions>
                <Act
                  run={() => fetchAndSave("safevote-election", "/manage/export", { id })}
                  progress={t("progress.package")}
                >
                  {t("detail.frozen.download")}
                </Act>
              </Actions>
            </li>
            <li>
              <p>{t("detail.frozen.steps.give")}</p>
            </li>
            <li>
              <p>{t("detail.frozen.steps.code")}</p>
              <code ref={digest.set}>{e.digest}</code>
              <div class="actions">
                <Copy
                  text={() => e.digest ?? ""}
                  label={t("detail.frozen.code.copy")}
                  done={t("detail.frozen.code.copied")}
                  blocked={t("detail.frozen.code.blocked")}
                  onBlocked={() => selectText(digest.el)}
                />
              </div>
            </li>
            <li>
              <p>{t("detail.frozen.steps.team")}</p>
            </li>
          </ol>
          <p class="muted">{t("detail.frozen.note")}</p>
          <Show when={e.roster}>
            <p class="muted">{t("detail.frozen.note.reviewed")}</p>
          </Show>
        </Show>
      </div>
      <div class="board">
        <Panel class="panel">
          <div class="strip">
            <h2>{t("detail.voters.title")}</h2>
            <Show when={editable() && !e.roster && e.seats.length}>
              <Act tone="link" run={() => attend(lines.el)}>
                {t("detail.voters.add")}
              </Act>
            </Show>
          </div>
          <ul class="summary">
            <li>
              <strong>{e.counts.enrolled}</strong> <span>{t("seat.enrolled")}</span>
            </li>
            <li>
              {/* Once enrollment has ended, nobody is waiting. Their links have expired. */}
              <strong>{e.counts.invited}</strong>{" "}
              <span>{ended() ? t("seat.expired") : t("seat.waiting")}</span>
            </li>
            <li>
              <strong>{e.counts.withdrawn}</strong> <span>{t("seat.withdrawn")}</span>
            </li>
          </ul>
          <Show when={editable() && (offline() || e.counts.invited > 0)}>
            <p class="muted">
              {offline() ? t("detail.voters.offline") : t("detail.voters.updates")}
            </p>
          </Show>
          <Show when={!e.seats.length}>
            <p>{t("detail.voters.empty")}</p>
          </Show>
          <ul class="seats">
            <For each={e.seats}>
              {(seat) => (
                <SeatRow
                  id={id}
                  seat={seat}
                  link={usable().get(seat.id)}
                  editable={editable()}
                  signed={!!e.roster}
                  at={at()}
                  onChange={apply}
                  onLink={(link) => remember([link])}
                />
              )}
            </For>
          </ul>
          {/* Someone who comes back finds no links, and is told how a voter gets one again. */}
          <Show when={editable() && !usable().size && e.counts.invited > 0}>
            <p class="muted">{t("invite.link.gone")}</p>
          </Show>
          <Show when={usable().size}>
            <p class="muted">{t("invite.link.once")}</p>
            <Show when={usable().size > 1}>
              <div class="actions">
                <Copy
                  text={allLinks}
                  label={t("invite.copyAll")}
                  done={t("invite.link.copied")}
                  said={t("invite.copyAll.done", { count: usable().size })}
                  blocked={t("invite.copyAll.blocked")}
                />
              </div>
            </Show>
          </Show>
          <Show when={editable()}>
            <Show
              when={e.roster}
              keyed
              fallback={<AddVoters id={id} field={lines} taken={taken} onMade={created} />}
            >
              {(roster) => (
                <SignedInvite id={id} roster={roster} onImported={apply} onMade={created} />
              )}
            </Show>
          </Show>
        </Panel>
        <div class="aside">
          <h2>{t("detail.preview.title")}</h2>
          <Ballot contests={e.contests} />
        </div>
      </div>
    </>
  );
}
function Lock(props: { data: Election }) {
  const e = props.data,
    reviewed = { id: e.id, revision: e.revision };
  const approval = control<HTMLInputElement>(),
    agree = control<HTMLInputElement>();
  const voters = e.seats.filter((s) => s.status === "enrolled");
  const back = () => view(e.id);
  async function lock() {
    const problems: Problem[] = [];
    let signed: unknown;
    if (e.roster)
      try {
        signed = await upload(approval, t("lock.approval.missing"));
      } catch (error) {
        if (!(error instanceof Invalid)) throw error;
        problems.push(...error.problems);
      }
    if (!agree.el.checked) problems.push([agree, t("lock.agree.missing")]);
    if (problems.length) throw new Invalid(problems);
    say(t("progress.locking"));
    let locked: Election;
    try {
      locked = await api("/manage/freeze", isElection, { ...reviewed, approval: signed });
    } catch (error) {
      // What was reviewed is no longer the list. Offer the list as it now is.
      if (codeOf(error) !== "stale-revision") throw error;
      throw new Told(
        [t("error.stale-revision")],
        [{ label: t("lock.stale"), run: back, progress: t("progress.election") }],
      );
    }
    detail(locked, "#handoff");
    announce(t("lock.done", { title: e.title }));
  }
  return (
    <div class="narrow">
      <Act tone="link" run={back} progress={t("progress.election")}>
        {t("lock.back")}
      </Act>
      <h1>{t("lock.title")}</h1>
      <p>{t("lock.lead")}</p>
      <div class="warning">
        <h2>{t("lock.final.title")}</h2>
        <p>{t("lock.final.body")}</p>
      </div>
      <Panel class="panel">
        <p class="lead">
          <strong>{t("lock.summary", { title: e.title, count: voters.length })}</strong>
        </p>
        <Schedule data={e} />
        <h2>{t("lock.ballot.title")}</h2>
        <Ballot contests={e.contests} />
        <h2>{t("lock.enrolled.title", { count: voters.length })}</h2>
        <ul class="voters">
          <For each={voters}>{(seat) => <li>{seat.label}</li>}</For>
        </ul>
        <Show when={e.counts.withdrawn}>
          <p class="muted">{t("lock.withdrawn", { count: e.counts.withdrawn })}</p>
        </Show>
        <Show when={e.roster} keyed>
          {(roster) => (
            <>
              <h2>{t("lock.review.title")}</h2>
              <p class="muted">
                {t("lock.review.scope", {
                  district: roster.district,
                  style: roster.style,
                  // A revision is an identifier, so it is not digit-grouped.
                  revision: String(e.revision),
                })}
              </p>
              <p>{t("lock.review.body")}</p>
              <Actions>
                <Act
                  tone="secondary"
                  run={() => fetchAndSave("safevote-review", "/manage/review", reviewed)}
                  progress={t("progress.packet")}
                >
                  {t("lock.review.download")}
                </Act>
              </Actions>
              <Field for={approval} label={t("lock.approval.label")} help={t("lock.approval.help")}>
                <Input {...wire(approval)} type="file" accept=".json,application/json" />
              </Field>
            </>
          )}
        </Show>
        <h2>{t("lock.next.title")}</h2>
        <ol class="plan">
          <li>{t("lock.next.download")}</li>
          <li>{t("lock.next.give")}</li>
          <li>{t("lock.next.team")}</li>
        </ol>
        <Check for={agree} confirm>
          {t("lock.agree", { count: voters.length })}
        </Check>
        <Actions>
          <Act
            run={lock}
            pins={
              e.roster ? { "approval-required": approval, "invalid-approval": approval } : undefined
            }
          >
            {t("lock.confirm")}
          </Act>
          <Act tone="secondary" run={back} progress={t("progress.election")}>
            {t("lock.back")}
          </Act>
        </Actions>
      </Panel>
    </div>
  );
}

async function join() {
  if (bound) {
    const active = await api("/manage/session", isSession);
    adopt(active);
    if (!active.name) return navigate(SignInForInvite, t("join.signIn.title"));
  }
  let info: Preview;
  try {
    info = await api(enrollment + "preview", isPreview, { token });
  } catch (error) {
    // An invitation that cannot be used gets a screen of its own, which says why.
    const code = codeOf(error);
    if (code === "invalid-invite" || code === "invite-expired" || code === "enrollment-closed")
      return navigate(() => <InvitationProblem code={code} />, problemTitle(code));
    throw error;
  }
  navigate(() => <Enrollment info={info} />, info.title);
}
const problemTitle = (code: string) =>
  code === "invite-expired"
    ? t("join.problem.expired.title")
    : code === "enrollment-closed"
      ? t("join.problem.closed.title")
      : t("join.problem.invalid.title");
function InvitationProblem(props: { code: string }) {
  const unusable = props.code === "invalid-invite";
  return (
    <div class="narrow">
      <h1>{problemTitle(props.code)}</h1>
      <p>
        {props.code === "invite-expired"
          ? t("join.problem.expired.body")
          : props.code === "enrollment-closed"
            ? t("join.problem.closed.body")
            : t("join.problem.invalid.body")}
      </p>
      <Show when={unusable}>
        <p>{t("join.problem.used")}</p>
      </Show>
      {/* Only a different account can change the answer. Otherwise the organizer must act. */}
      <Show when={unusable && bound}>
        <p>{t("join.problem.account")}</p>
        <Actions>
          <Act
            run={async () => {
              await post("/manage/auth/sign-out", {});
              await join();
            }}
            progress={t("progress.signingOut")}
          >
            {t("join.problem.switch")}
          </Act>
          <Act tone="secondary" run={join} progress={t("progress.invitation")}>
            {t("join.problem.retry")}
          </Act>
        </Actions>
      </Show>
    </div>
  );
}
/** Carry on with the invitation once a sign-in in another tab has taken effect. */
async function resume() {
  if (document.hidden || busy()) return;
  let active: Session;
  try {
    active = await api("/manage/session", isSession);
  } catch {
    // Nothing was asked for, so a failed look is not reported. The button still works.
    return;
  }
  if (active.name) await task(join, { zone: pageZone, progress: t("progress.invitation") });
}
const resumed = () => void resume();
function SignInForInvite() {
  onMount(() => {
    document.addEventListener("visibilitychange", resumed);
    onCleanup(() => document.removeEventListener("visibilitychange", resumed));
  });
  return (
    <div class="narrow">
      <h1>{t("join.signIn.title")}</h1>
      <p>{t("join.signIn.body")}</p>
      <Actions>
        <Act run={() => signIn(false)} progress={t("progress.passkey")}>
          {t("join.signIn.action")}
        </Act>
      </Actions>
      {/* Signing in with Google leaves this page, and the invitation with it. So that
          sign-in happens in another tab, and only where the service offers it. */}
      <Show when={session()?.google}>
        <p class="muted">{t("join.signIn.other")}</p>
        <p>
          <a class="standalone" href="/register" target="_blank" rel="noopener">
            {t("join.signIn.otherTab")}
          </a>
        </p>
        <Actions>
          <Act tone="secondary" run={join} progress={t("progress.invitation")}>
            {t("join.signIn.check")}
          </Act>
        </Actions>
      </Show>
    </div>
  );
}
function Enrollment(props: { info: Preview }) {
  const [step, setStep] = createSignal<"key" | "save" | "done">("key");
  const [made, setMade] = createSignal<{ file: CredentialFile; credential?: Credential }>();
  const [saved, setSaved] = createSignal(""),
    [shown, setShown] = createSignal(false);
  const pass = control<HTMLInputElement>(),
    repeat = control<HTMLInputElement>(),
    kept = control<HTMLInputElement>(),
    saver = control<HTMLButtonElement>();
  const dates = () => ({ start: when(props.info.start), stop: when(props.info.stop) });
  // A key that is made but not yet enrolled is gone once the page is left, so the
  // browser asks first. Chrome before 119 reads the older property.
  const guard = (event: BeforeUnloadEvent) => {
    if (step() !== "save") return;
    event.preventDefault();
    event.returnValue = true;
  };
  onMount(() => {
    addEventListener("beforeunload", guard);
    onCleanup(() => removeEventListener("beforeunload", guard));
  });
  async function makeKey() {
    if (pass.el.value.length < 12) throw new Invalid([[pass, t("error.passphrase-too-short")]]);
    if (pass.el.value !== repeat.el.value)
      throw new Invalid([[repeat, t("error.password-mismatch")]]);
    const file = await SafeVotePlatform.register(pass.el.value);
    const credential = await SafeVotePlatform.unlock(file, pass.el.value);
    pass.el.value = repeat.el.value = "";
    setMade({ file, credential });
    setStep("save");
    attendTo("#step");
  }
  function save(file: CredentialFile) {
    setSaved(download(keyFile, file));
    mend(saver);
    announce(t("enroll.backup.saved", { file: saved() }));
  }
  async function enroll() {
    const credential = made()?.credential;
    if (!credential) throw Error("missing-key");
    const problems: Problem[] = [];
    if (!saved()) problems.push([saver, t("error.no-backup")]);
    if (!kept.el.checked) problems.push([kept, t("enroll.backup.unconfirmed")]);
    if (problems.length) throw new Invalid(problems);
    say(t("progress.enrolling"));
    const proof = await api(enrollment + "challenge", isChallenge, {
      token,
      voter: credential.voter,
    });
    if (
      proof.title !== props.info.title ||
      proof.start !== props.info.start ||
      proof.stop !== props.info.stop
    )
      throw Error("invalid-invite");
    const message = SafeVoteWeb.cat(
      SafeVotePlatform.utf8("SafeVote/control-1/enrollment-proof\0"),
      SafeVoteWeb.raw(proof.challenge, 32),
    );
    const signature = SafeVoteWeb.hex(
      new Uint8Array(
        await crypto.subtle.sign({ name: "RSA-PSS", saltLength: 32 }, credential.key, message),
      ),
    );
    await post(enrollment + "enroll", { token, voter: credential.voter, signature });
    setStep("done");
    // The unlocked key has done its work. Only the encrypted file stays, to save again.
    setMade((old) => (old ? { file: old.file } : old));
    document.title = t("page.title", { title: t("enroll.done.title") });
    mainHeading()?.focus({ preventScroll: true });
    scrollTo(0, 0);
  }
  return (
    <div class="narrow">
      <Show
        when={step() !== "done"}
        fallback={
          <>
            <p class="eyebrow" id="eyebrow">
              {props.info.title}
            </p>
            <h1 aria-describedby="eyebrow">{t("enroll.done.title")}</h1>
            <p>{t("enroll.done.body", { title: props.info.title })}</p>
            <Panel class="panel">
              <h2>{t("enroll.done.hold.title")}</h2>
              <ul class="plan">
                <li>{t("enroll.done.hold.file", { file: saved() })}</li>
                <li>{t("enroll.done.hold.pass")}</li>
              </ul>
              <p>{t("enroll.done.hold.both")}</p>
              <Show when={made()} keyed>
                {(entry) => (
                  <Actions>
                    <Act
                      tone="secondary"
                      run={() =>
                        finished(t("status.downloaded", { file: download(keyFile, entry.file) }))
                      }
                    >
                      {t("enroll.done.again")}
                    </Act>
                  </Actions>
                )}
              </Show>
            </Panel>
            <Panel class="panel">
              <h2>{t("enroll.done.next.title")}</h2>
              <ol class="plan">
                <li>{t("enroll.done.next.lock")}</li>
                <li>{t("enroll.done.next.notice")}</li>
                <li>{t("enroll.done.next.vote", dates())}</li>
              </ol>
              <p class="notice">{t("enroll.done.lost")}</p>
              <p class="muted">{t("enroll.done.close")}</p>
            </Panel>
          </>
        }
      >
        <p class="eyebrow" id="eyebrow">
          {t("enroll.eyebrow")}
        </p>
        <h1 aria-describedby="eyebrow">{props.info.title}</h1>
        <p>{t("enroll.schedule", { ...dates(), expires: when(props.info.expires) })}</p>
        <Panel class="panel">
          <Show
            when={step() === "save" && made()}
            keyed
            fallback={
              <>
                <p class="eyebrow" id="step-count">
                  {t("enroll.step.key")}
                </p>
                <h2 id="step" tabindex="-1" aria-describedby="step-count">
                  {t("enroll.key.title")}
                </h2>
                <p>{t("enroll.key.body")}</p>
                <Field for={pass} label={t("enroll.pass.label")} help={t("enroll.pass.help")}>
                  <Input
                    {...wire(pass)}
                    type={shown() ? "text" : "password"}
                    autocomplete="new-password"
                    autocapitalize="off"
                    spellcheck={false}
                  />
                </Field>
                <Field for={repeat} label={t("enroll.repeat.label")}>
                  <Input
                    {...wire(repeat)}
                    type={shown() ? "text" : "password"}
                    autocomplete="new-password"
                    autocapitalize="off"
                    spellcheck={false}
                  />
                </Field>
                <Check onChange={setShown}>{t("enroll.show")}</Check>
                <Actions>
                  <Act run={makeKey} progress={t("progress.creatingKey")}>
                    {t("enroll.key.create")}
                  </Act>
                </Actions>
              </>
            }
          >
            {(entry) => (
              <>
                <p class="eyebrow" id="step-count">
                  {t("enroll.step.save")}
                </p>
                <h2 id="step" tabindex="-1" aria-describedby="step-count">
                  {t("enroll.backup.title")}
                </h2>
                <p>{t("enroll.backup.body")}</p>
                <p class="muted">{t("enroll.backup.private")}</p>
                <Actions>
                  <Act
                    tone="secondary"
                    ref={saver.set}
                    describedby={saver.id + "-error"}
                    run={() => save(entry.file)}
                  >
                    {t("enroll.backup.download")}
                  </Act>
                </Actions>
                <Errors for={saver} />
                <Show when={saved()}>
                  <p class="done">{t("enroll.backup.saved", { file: saved() })}</p>
                </Show>
                <Check for={kept} confirm>
                  {t("enroll.backup.confirm")}
                </Check>
                <Actions>
                  <Act run={enroll}>{t("enroll.finish")}</Act>
                </Actions>
              </>
            )}
          </Show>
        </Panel>
      </Show>
    </div>
  );
}

render(
  () => (
    <Show when={session()?.name && !token && !lapsed()}>
      <Show when={!registration}>
        <Act tone="link" run={myCode} progress={t("progress.code")}>
          {t("account.myCode")}
        </Act>
      </Show>
      <Act
        tone="link"
        run={async () => {
          await post("/manage/auth/sign-out", {});
          await home();
        }}
        progress={t("progress.signingOut")}
      >
        {t("account.signOut")}
      </Act>
    </Show>
  ),
  byId("account"),
);
render(
  () => (
    <>
      <output class="sr-only">{spoken()}</output>
      <div class="sr-only" role="alert">
        <For each={alerts()}>{(message) => <p>{message}</p>}</For>
      </div>
      <div class="page-zone">
        <Feedback zone={pageZone} />
      </div>
      <Dynamic component={screen()} />
      <Confirmation />
    </>
  ),
  byId("screen"),
);
const opening = () => (token ? t("progress.invitation") : t("progress.opening"));
/** The page could not be opened. It says why and offers another try. */
function Unopened(props: { text: string }) {
  return (
    <div class="narrow">
      <h1>{t("open.problem.title")}</h1>
      <p>{props.text}</p>
      <Actions>
        <Act run={open} progress={opening()}>
          {t("session.retry")}
        </Act>
      </Actions>
    </div>
  );
}
/** Open the page. A failure here leaves nothing else on screen, so it gets a screen of its own. */
async function open() {
  try {
    await (!SV_REVIEW_ONLY && token ? join() : home());
  } catch (error) {
    const text = words(error);
    navigate(() => <Unopened text={text} />, t("open.problem.title"));
    alarm([text]);
    return;
  }
  if (fragment.get("signin") === "failed" && !token && session()?.google) {
    fragment.delete("signin");
    throw Error("google-sign-in-failed");
  }
}
void task(open, { zone: pageZone, progress: opening() });
