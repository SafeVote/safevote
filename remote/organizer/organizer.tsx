// The organizer signs in, shares an account code and opens the review or
// operation assigned to that account. No voting keys enter this page.
import {
  createContext,
  createSignal,
  For,
  onCleanup,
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
import { createSetupHost } from "./setup-host.ts";
import { SetupView } from "./setup-view.tsx";
import { OperationHost } from "./operation-host.tsx";

const { t, lookup } = i18n;

type Session = { signedIn: boolean; google: boolean };
type Action = () => unknown;
type Guard<T> = (value: unknown) => value is T;
type Fields = Readonly<Record<string, unknown>>;

// Server replies are checked before use. A reply of the wrong shape stops the
// step with the general failure message.
const isFields = (value: unknown): value is Fields => typeof value === "object" && value !== null;
const isText = (value: unknown): value is string => typeof value === "string";
const isSession = (value: unknown): value is Session =>
  isFields(value) &&
  Object.keys(value).length === 2 &&
  typeof value["signedIn"] === "boolean" &&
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
  readonly kind: "working" | "problem";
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
let lit: Zone | undefined;
async function task(fn: Action, job: Job): Promise<void> {
  if (busy()) return;
  setBusy(true);
  calm();
  unflag(job.zone);
  if (lit !== job.zone) lit?.show(undefined);
  lit = job.zone;
  // A way out that was pressed stays on screen while it runs, so focus stays on it.
  const kept = job.origin?.closest(".recover") ? (job.zone.notice()?.recover ?? []) : [];
  job.zone.show(
    job.progress || kept.length
      ? { kind: "working", text: job.progress ? [job.progress] : [], recover: kept }
      : undefined,
  );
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
    report(error, job);
  } finally {
    setBusy(false);
    unsay(job.progress);
  }
}
/** The words for a failure. An unlisted one is a defect, so its cause stays visible. */
function words(error: unknown): string {
  const known = lookup("error." + codeOf(error));
  if (known === undefined) console.error(error);
  return known ?? t("error.fallback");
}
/** Every failure is shown, next to what caused it. Known codes get their own advice. */
function report(error: unknown, job: Job) {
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
    recover = recovery(codeOf(error));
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
/** A new session starts at its own landing page. Never repeat the old action. */
function recovery(code: string): Recovery[] {
  if (code !== "sign-in-required" && code !== "fresh-sign-in-required") return [];
  if (code === "sign-in-required") setLapsed(true);
  const options: Recovery[] = [];
  const again = async () => {
    try {
      await signIn(false);
    } catch (error) {
      // A closed passkey prompt leaves the same way out on offer.
      throw new Told([words(error)], options);
    }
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
  const signedIn = create && (await api("/manage/session", isSession)).signedIn;
  if (!signedIn) await ceremony(create);
  await home();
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
  if (!active.signedIn)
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
  const { reference } = await api("/manage/account-code", isReference);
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
  const owner = session();
  const current = () => session() === owner && !lapsed();
  const host = createSetupHost({
    current,
    reference: accountReference,
    request: async (path, body): Promise<unknown> => (await send(path, body)).json(),
    focus(selector) {
      const target = byId("screen").querySelector<HTMLElement>(selector);
      if (target)
        queueMicrotask(() => {
          if (target.isConnected && current() && !document.hidden) attend(target);
        });
    },
  });
  return (
    <Show when={current()}>
      <SetupView
        state={host.data()}
        hideUnassigned={props.hideUnassigned}
        form={() => <ProposalForm host={host} />}
        reload={home}
        signIn={() => signIn(false)}
        approve={host.submit}
        action={(testId, label, run, progress) => (
          <Actions>
            <Act testId={testId} run={run} progress={progress}>
              {label}
            </Act>
          </Actions>
        )}
      />
    </Show>
  );
}

function ProposalForm(props: { host: ReturnType<typeof createSetupHost> }) {
  const { draft, validate, submit: propose } = props.host;
  const title = control<HTMLInputElement>();
  const wording = control<HTMLInputElement>();
  const styles = draft.styles.map(() => control<HTMLSelectElement>());
  function submit() {
    const result = validate({
      title: title.el.value,
      question: wording.el.value,
      styles: styles.map((field) => field.el.value),
    });
    if (result.ok) return propose(result.value);
    const errors = result.errors.map((field): Problem => {
      if (field === "title") return [title, t("proposal.invalidTitle")];
      if (field === "question") return [wording, t("proposal.invalidQuestion")];
      const styleControl = styles[field];
      if (!styleControl) throw Error("invalid-proposal");
      return [styleControl, t("proposal.invalidStyle")];
    });
    throw new Invalid(errors);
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
          value={draft.title}
          onInput={(event) => {
            draft.title = event.currentTarget.value;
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
          value={draft.question}
          onInput={(event) => {
            draft.question = event.currentTarget.value;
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
                    draft.styles[i()] = event.currentTarget.value;
                    mend(field);
                  }}
                >
                  <option value="west" selected={draft.styles[i()] === "west"}>
                    {t("proposal.west")}
                  </option>
                  <option value="east" selected={draft.styles[i()] === "east"}>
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

render(
  () => (
    <Show when={session()?.signedIn && !lapsed()}>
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
