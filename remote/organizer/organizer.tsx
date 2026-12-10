// The organizer signs in, shares an account code and opens the review or
// operation assigned to that account. No voting keys enter this page.
import {
  createContext,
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

const { t, lookup } = i18n;

type Session = { name: string | null; google: boolean };
type Action = () => unknown;
type Guard<T> = (value: unknown) => value is T;
type Fields = Readonly<Record<string, unknown>>;

// Server replies are checked before use. A reply of the wrong shape stops the
// step with the general failure message.
const isFields = (value: unknown): value is Fields => typeof value === "object" && value !== null;
const isText = (value: unknown): value is string => typeof value === "string";
const isSession = (value: unknown): value is Session =>
  isFields(value) &&
  (value["name"] === null || isText(value["name"])) &&
  typeof value["google"] === "boolean";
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
const registration = location.pathname === "/register";
const fragment = new URLSearchParams(location.hash.slice(1));
// The page text that is not part of a screen. The markup holds the same
// English for the moment before this script runs.
byId("skip").textContent = t("page.skip");
byId("practice").textContent = t("page.practice");
byId("footer").textContent = t("page.footer");
byId("account").setAttribute("aria-label", t("page.account"));
byId("area").textContent = registration ? t("area.registration") : t("area.workspace");
if (location.hash) history.replaceState(null, "", location.pathname);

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
function navigate(next: Component, title: string) {
  pageZone.show(undefined);
  flagged.length = 0;
  calm();
  setScreen(() => next);
  document.title = t("page.title", { title });
  queueMicrotask(() => {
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
/** Clear a field's mark as it is edited and update the error count. */
function mend(field: Marked) {
  if (!field.errors().length) return;
  field.mark([]);
  calm();
  for (const { zone } of flagged.filter((entry) => entry.field === field)) {
    if (!zone.notice()?.summary) continue;
    const marked = flagged.filter((entry) => entry.zone === zone && entry.field.errors().length);
    zone.show(marked.length ? tally(marked.length) : undefined);
  }
}
/** Tie a proposal field to its label, help and error text. */
function wire<T extends HTMLElement>(
  field: Control<T>,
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
    onInput: () => mend(field),
  };
}

type Problem = readonly [field: Marked, ...messages: string[]];
/** What the person entered cannot be used. Each problem is shown at its field. */
class Invalid extends Error {
  readonly problems: readonly Problem[];
  constructor(problems: readonly Problem[]) {
    super("invalid");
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

type Job = {
  readonly zone: Zone;
  readonly progress?: string | undefined;
  /** The button that was pressed. */
  readonly origin?: HTMLElement | undefined;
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
    recover = recovery(codeOf(error), retry, job);
  }
  job.zone.show({ kind: "problem", text, recover });
  alarm(text);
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
    label: t("session.signIn"),
    run: again,
    progress: t("progress.passkey"),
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
              <Act run={way.run} progress={way.progress}>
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
  tone?: "link" | "secondary";
  progress?: string | undefined;
}) {
  const zone = useContext(ZoneContext) ?? pageZone;
  const [working, setWorking] = createSignal(false);
  return (
    <Button
      type="button"
      variant={props.tone === "secondary" ? "outline" : (props.tone ?? "default")}
      // A busy button keeps focus, so it is marked disabled and not removed from the tab order.
      class={
        (props.tone ?? "") +
        " aria-disabled:cursor-progress aria-disabled:opacity-60" +
        (working() ? " working" : "")
      }
      aria-disabled={busy()}
      data-testid={props.testId}
      onClick={(event) => {
        if (busy()) return;
        setWorking(true);
        void task(props.run, {
          zone,
          progress: props.progress,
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
/** Offer manual selection if clipboard access is unavailable. */
function CopyCode(props: { reference: string; select: () => void }) {
  const [state, setState] = createSignal<"ready" | "copied" | "blocked">("ready");
  let timer: ReturnType<typeof setTimeout> | undefined;
  onCleanup(() => clearTimeout(timer));
  async function copy() {
    clearTimeout(timer);
    if (await copyText(props.reference)) {
      setState("copied");
      announce(t("status.copied"));
      timer = setTimeout(() => setState("ready"), 4000);
    } else {
      setState("blocked");
      props.select();
      alarm([t("code.blocked")]);
    }
  }
  return (
    <>
      <Button type="button" variant="outline" class="secondary" onClick={() => void copy()}>
        {state() === "copied" ? t("code.copied") : t("code.copy")}
      </Button>
      <Show when={state() === "blocked"}>
        <p class="muted blocked">{t("code.blocked")}</p>
      </Show>
    </>
  );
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
  await home();
  pageZone.show({ kind: "done", text: [t("session.switched")], recover: [] });
  announce(t("session.switched"));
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
  dashboard();
}
async function accountReference() {
  return (await api("/manage/reference", isReference)).reference;
}
async function myCode() {
  const reference = await accountReference();
  navigate(() => <AccountCode reference={reference} />, t("code.title"));
}
function AccountCode(props: { reference: string }) {
  let code: HTMLElement | undefined;
  return (
    <div class="narrow">
      <Show when={!registration}>
        <Act tone="link" run={dashboard} progress={t("progress.elections")}>
          {t("nav.allElections")}
        </Act>
      </Show>
      <h1>{t("code.title")}</h1>
      <p>{t("code.lead")}</p>
      <Panel class="panel">
        <code
          ref={(element) => {
            code = element;
          }}
        >
          {props.reference}
        </code>
        <div class="actions">
          <CopyCode
            reference={props.reference}
            select={() => {
              if (code) getSelection()?.selectAllChildren(code);
            }}
          />
        </div>
        <p class="muted">{t("code.note")}</p>
      </Panel>
      <Panel class="panel">
        <h2>{t("code.next.title")}</h2>
        <ol class="plan">
          <li>{t("code.share.organizer")}</li>
          <li>{t("code.next.wait")}</li>
          <li>{t("code.next.open")}</li>
        </ol>
      </Panel>
    </div>
  );
}
function dashboard() {
  // A reload must remount the dashboard with the newly reported session.
  navigate(() => <AssignedDashboard />, t("list.title"));
}

// A review belongs to one mounted dashboard and one authenticated account.
// Refresh on return from another tab. A late GET or POST may never revive
// a previous account's panel or confirm a different list.
function AssignedDashboard() {
  const owner = session();
  const [assigned, setAssigned] = createSignal(false);
  return (
    <>
      <h1>{t("list.title")}</h1>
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
        setData("unassigned");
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

render(
  () => (
    <Show when={session()?.name && !lapsed()}>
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
    </>
  ),
  byId("screen"),
);
/** The page could not be opened. It says why and offers another try. */
function Unopened(props: { text: string }) {
  return (
    <div class="narrow">
      <h1>{t("open.problem.title")}</h1>
      <p>{props.text}</p>
      <Actions>
        <Act run={open} progress={t("progress.opening")}>
          {t("session.retry")}
        </Act>
      </Actions>
    </div>
  );
}
/** Open the page. A failure here leaves nothing else on screen, so it gets a screen of its own. */
async function open() {
  try {
    await home();
  } catch (error) {
    const text = words(error);
    navigate(() => <Unopened text={text} />, t("open.problem.title"));
    alarm([text]);
    return;
  }
  if (fragment.get("signin") === "failed" && session()?.google) {
    fragment.delete("signin");
    throw Error("google-sign-in-failed");
  }
}
void task(open, { zone: pageZone, progress: t("progress.opening") });
