/* Only the signed envelope leaves this voter interface. The credential,
   ballot openings and recovery phrase stay in the browser. */
import {
  createContext,
  createEffect,
  createSignal,
  For,
  Show,
  useContext,
  type JSX,
} from "solid-js";
import { servedMillis } from "./intake-time.ts";
import { Dynamic, render } from "solid-js/web";
import { Button } from "../ui/components/button.tsx";
import { ask, type Question } from "../ui/components/confirm.tsx";
import { Input } from "../ui/components/input.tsx";
import { PasswordInput } from "../ui/components/password-input.tsx";
import { i18n } from "../ui/i18n/voter.ts";
import {
  caretAfter,
  charactersBefore,
  choiceName,
  codeValue,
  dayStamp,
  fileStem,
  grouped,
  isCode,
} from "./client/format.ts";
import {
  Callout,
  CodeText,
  Guide,
  Icon,
  Intro,
  stepCount,
  Steps,
  Totals,
  type StepNumber,
} from "./client/parts.tsx";
import { untilStopped } from "./client/logic/recount.ts";
import { checkedDraft, discardDraft, sameInstance } from "./client/logic/lifetime.ts";
import { createTrail, type Stop, type Trail } from "./client/trail.ts";
import type {
  BoxProtocol,
  Contest,
  Credential,
  CredentialFile,
  Draft,
  Election,
  Envelope,
  Receipt,
} from "./protocol.ts";

const B: BoxProtocol = SafeVoteBox,
  C = SafeVoteCount,
  W = SafeVoteWeb,
  V = SafeVoteVault;
const { t, rich, lookup } = i18n;
type Result = Awaited<ReturnType<typeof C.recount>>;
type Action = () => void | Promise<void>;
const tabs = ["vote", "verify", "enroll"] as const;
type Tab = (typeof tabs)[number];
/** Wire and local error codes that an action may name as its default message. */
type Fallback =
  | "bad-code"
  | "bad-key"
  | "election-pin-mismatch"
  | "passkey-unavailable"
  | "record"
  | "retry";
/** Error codes that belong to one field of a form. */
type FieldReason =
  | "bad-code"
  | "bad-key"
  | "different-passphrases"
  | "election-pin-mismatch"
  | "key-file"
  | "passphrase-too-short"
  | "receipt-file"
  | "record-file"
  | "short-pass";
type Screen = {
  tab: Tab;
  /** The task, as the heading. */
  title: string;
  description?: string;
  /** Which of the five voting steps this screen is. Absent outside them. */
  step?: StepNumber | undefined;
  /** The election this screen is about, named under the heading. */
  election?: string;
  home?: boolean;
  /** Show the protection guide below the panel. */
  guide?: boolean;
  /** Where focus goes in place of the heading. */
  focus?: (() => HTMLElement | null) | undefined;
  body: () => JSX.Element;
};
/** Something the voter entered that has to change. It is shown beside its field. */
type Problem = { field: string; message: string; label: string };
/** An action that could not finish. It is shown beside the button that started it. */
type Failure = { message: string; slot: symbol | undefined };
/** Why the voter is looking at a ballot that was saved but has no receipt yet. */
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

function el(id: string): HTMLElement {
  const node = document.getElementById(id);
  if (!node) throw Error("missing-element-" + id);
  return node;
}
function field<T extends HTMLElement>(id: string, kind: new () => T): T {
  const node = el(id);
  if (!(node instanceof kind)) throw Error("unexpected-element-" + id);
  return node;
}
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
const desk = el("desk");
const offline = location.protocol === "file:";
const [page, setPage] = createSignal<Screen>();
const [busy, setBusy] = createSignal(false);
const [checking, setChecking] = createSignal<AbortController>();
const [organizer, setOrganizer] = createSignal<string>();
const [problems, setProblems] = createSignal<readonly Problem[]>([]);
const [failure, setFailure] = createSignal<Failure>();
let e: Election, credential: Credential | undefined, revision: number;
let marks: number[] | undefined, draft: Draft | undefined, ticket: Receipt | undefined;
/** The election this page has checked against its code, once there is one. */
let known: Election | undefined;
/** The code a form starts with: the one in use, or the one last entered. */
let fingerprint = "";
/** The service clock minus this device’s clock in milliseconds, from the last election reply. */
let skew = 0;
/** Counts ballots handed over for sending, so Back cannot return into a finished one. */
let journey = 0;
/** What leaving this screen would lose. */
let unsavedReceipt: Receipt | undefined;
let unsavedFiles = false;
const savedReceipts = new WeakSet<Receipt>();
/** What the marking screen shows when the voter returns to it from the review. */
let returning: { notice?: string; contest?: number } = {};

function clear() {
  credential = undefined;
  draft = discardDraft(draft);
  marks = undefined;
}
function show(screen: Screen) {
  unsavedReceipt = undefined;
  unsavedFiles = false;
  setProblems([]);
  setFailure(undefined);
  setPage(screen);
}
function focusScreen(screen: Screen) {
  const target = screen.focus?.() ?? document.getElementById("heading");
  if (!target) return;
  target.focus({ preventScroll: true });
  if (target.id === "heading") window.scrollTo(0, 0);
  else target.scrollIntoView({ block: "center" });
}
function Desk() {
  createEffect(() => {
    const screen = page();
    if (!screen) return;
    el("intro").hidden = !screen.home;
    el("guide").hidden = !screen.home && !screen.guide;
    document.title = t("page.title", { title: screen.title });
    for (const tab of tabs) {
      if (tab === screen.tab) el(tab).setAttribute("aria-current", "page");
      else el(tab).removeAttribute("aria-current");
    }
    queueMicrotask(() => {
      if (screen === page()) focusScreen(screen);
    });
  });
  createEffect(() => {
    const url = organizer();
    const link = field("organizer", HTMLAnchorElement);
    link.hidden = !url;
    if (url) link.href = url;
  });
  return (
    <Show when={page()} keyed>
      {(screen) => (
        <>
          <Show when={screen.step} keyed>
            {(step) => <Steps current={step} />}
          </Show>
          {/* The step is part of the heading, so a screen reader hears it when focus arrives. */}
          <Dynamic component={screen.home ? "h2" : "h1"} id="heading" tabindex="-1">
            <Show when={screen.step} keyed>
              {(step) => (
                <span class="caption">
                  {t("steps.caption", { number: step, total: stepCount })}
                </span>
              )}
            </Show>
            <span class="title">{screen.title}</span>
          </Dynamic>
          <Show when={screen.election}>
            <p class="election">{screen.election}</p>
          </Show>
          <Show when={screen.description}>
            <p class="description">{screen.description}</p>
          </Show>
          <Show when={problems().length > 1}>
            <div id="problems" class="problems" role="alert" tabindex="-1">
              <h2>
                <Icon name="problem" />
                {t("problems.title", { count: problems().length })}
              </h2>
              <ul>
                <For each={problems()}>
                  {(entry) => (
                    <li>
                      <Button variant="link" class="text" onClick={() => focusField(entry.field)}>
                        {entry.label}
                      </Button>
                    </li>
                  )}
                </For>
              </ul>
            </div>
          </Show>
          <FailureText slot={undefined} />
          {screen.body()}
        </>
      )}
    </Show>
  );
}

/** A failed check on what the voter entered. Each problem names the field it belongs to. */
class Invalid extends Error {
  readonly problems: readonly Problem[];
  constructor(found: readonly Problem[], cause?: unknown) {
    super("invalid-entry", { cause });
    this.problems = found;
  }
}
/** A failure whose words depend on more than its code. */
class Explained extends Error {
  readonly words: string;
  constructor(words: string, cause?: unknown) {
    super("explained", { cause });
    this.words = words;
  }
}
function problem(id: string, reason: FieldReason): Problem {
  const message = t(`error.${reason}`);
  return { field: id, message, label: message };
}
/** Fail the running action with a catalogue error code shown at one field. */
function invalid(id: string, reason: FieldReason, cause?: unknown): never {
  throw new Invalid([problem(id, reason)], cause);
}
const flagged = (id: string): boolean => problems().some((found) => found.field === id);
/** The ids that describe a field: its hint, then its problem. */
function describes(id: string, hint: boolean): string | undefined {
  const ids = [hint ? id + "-hint" : "", flagged(id) ? id + "-error" : ""].filter(Boolean);
  return ids.length ? ids.join(" ") : undefined;
}
/** The voter has changed this field, so its problem no longer describes it. */
function forgive(id: string) {
  if (flagged(id)) setProblems(problems().filter((found) => found.field !== id));
}
/** Move to a field, opening whatever disclosure hides it. A group of options takes focus on its first. */
function focusField(id: string) {
  const node = document.getElementById(id);
  if (!node) return;
  for (
    let fold = node.closest("details");
    fold;
    fold = fold.parentElement?.closest("details") ?? null
  )
    fold.open = true;
  const target = node instanceof HTMLFieldSetElement ? (node.querySelector("input") ?? node) : node;
  target.focus({ preventScroll: true });
  node.scrollIntoView({ block: "center" });
}
function FieldError(props: { field: string }) {
  const found = () => problems().find((one) => one.field === props.field);
  return (
    <Show when={found()} keyed>
      {(one) => (
        // One problem is announced where it stands. Several are announced by the summary.
        <p
          class="field-error"
          id={props.field + "-error"}
          role={problems().length === 1 ? "alert" : undefined}
        >
          <Icon name="problem" label={t("icon.problem")} />
          <span>{one.message}</span>
        </p>
      )}
    </Show>
  );
}
function FailureText(props: { slot: symbol | undefined }) {
  const mine = () => {
    const found = failure();
    return found && found.slot === props.slot ? found : undefined;
  };
  return (
    <Show when={mine()} keyed>
      {(found) => (
        <div id="error" class="callout problem" role="alert" tabindex="-1">
          <Icon name="problem" label={t("icon.problem")} />
          <p>{found.message}</p>
        </div>
      )}
    </Show>
  );
}
function focusFailure() {
  const found = problems();
  const [only] = found;
  if (found.length === 1 && only) return focusField(only.field);
  const target = document.getElementById(found.length > 1 ? "problems" : "error");
  target?.focus({ preventScroll: true });
  target?.scrollIntoView({ block: "center" });
}
/** Settles when no action is running. */
let idle: Promise<void> = Promise.resolve();
const nothing = (): void => undefined;
/** Run one action at a time. A second one that starts while the first runs is dropped. */
function run(
  message: string,
  action: Action,
  options: { fallback?: Fallback | undefined; slot?: symbol | undefined } = {},
): Promise<void> {
  if (busy()) return Promise.resolve();
  const done = perform(message, action, options);
  idle = done.then(nothing, nothing);
  return done;
}
async function perform(
  message: string,
  action: Action,
  options: { fallback?: Fallback | undefined; slot?: symbol | undefined },
) {
  const previousPage = page();
  const active = document.activeElement;
  setBusy(true);
  desk.setAttribute("aria-busy", "true");
  el("progress").textContent = message;
  setProblems([]);
  setFailure(undefined);
  let failed = false;
  try {
    await action();
  } catch (err) {
    failed = true;
    if (err instanceof Invalid) setProblems(err.problems);
    else {
      const words = err instanceof Explained ? err.words : lookup("error." + codeOf(err));
      // An unlisted failure is a defect or an unexpected reply. Keep its cause visible.
      if (words === undefined) console.error(err);
      setFailure({
        message: words ?? (options.fallback ? t(`error.${options.fallback}`) : t("error.fallback")),
        // The button that failed may have left with its screen.
        slot: page() === previousPage ? options.slot : undefined,
      });
    }
  } finally {
    setBusy(false);
    desk.removeAttribute("aria-busy");
    el("progress").textContent = "";
    const screen = page();
    if (failed) focusFailure();
    else if (screen !== previousPage) {
      // A chosen option cannot take focus until the busy state releases the inputs.
      if (screen?.focus) focusScreen(screen);
    } else if (
      active instanceof HTMLElement &&
      active.isConnected &&
      document.activeElement === document.body
    )
      active.focus({ preventScroll: true });
  }
}
const Slot = createContext<symbol>();
/** A row of buttons. A failure of one of them is reported just above the row. */
function Actions(props: { children: JSX.Element }) {
  const slot = Symbol("actions");
  return (
    <Slot.Provider value={slot}>
      <FailureText slot={slot} />
      <div class="actions">{props.children}</div>
    </Slot.Provider>
  );
}
function Do(props: {
  action: Action;
  children: JSX.Element;
  id?: string;
  progress?: string;
  fallback?: Fallback;
  kind?: "primary" | "secondary" | "text";
  label?: string;
}) {
  const slot = useContext(Slot);
  const kind = () => props.kind ?? "primary";
  return (
    <Button
      id={props.id}
      disabled={busy()}
      class={kind()}
      variant={kind() === "primary" ? "default" : kind() === "text" ? "link" : "outline"}
      aria-label={props.label}
      onClick={() =>
        void run(props.progress ?? "", props.action, { fallback: props.fallback, slot })
      }
    >
      {props.children}
    </Button>
  );
}
/** Enter in a field presses the button that completes its form. */
function enter(ev: KeyboardEvent, submit: string | undefined) {
  if (submit === undefined || ev.key !== "Enter" || ev.shiftKey || ev.isComposing) return;
  ev.preventDefault();
  document.getElementById(submit)?.click();
}
function FileField(props: { id: string; label: string; hint?: string }) {
  return (
    <>
      <label for={props.id}>{props.label}</label>
      <Show when={props.hint}>
        <p class="hint" id={props.id + "-hint"}>
          {props.hint}
        </p>
      </Show>
      <FieldError field={props.id} />
      <Input
        id={props.id}
        type="file"
        autocomplete="off"
        disabled={busy()}
        aria-invalid={flagged(props.id) ? "true" : undefined}
        aria-describedby={describes(props.id, props.hint !== undefined)}
        onChange={() => forgive(props.id)}
      />
    </>
  );
}
function SecretField(props: {
  id: string;
  label: string;
  hint?: string;
  kind: "new-password" | "current-password";
  submit?: string;
}) {
  return (
    <>
      <label for={props.id}>{props.label}</label>
      <Show when={props.hint}>
        <p class="hint" id={props.id + "-hint"}>
          {props.hint}
        </p>
      </Show>
      <FieldError field={props.id} />
      <PasswordInput
        id={props.id}
        autocomplete={props.kind}
        disabled={busy()}
        aria-invalid={flagged(props.id) ? "true" : undefined}
        aria-describedby={describes(props.id, props.hint !== undefined)}
        show={t("secret.show")}
        hide={t("secret.hide")}
        showLabel={t("secret.showLabel")}
        hideLabel={t("secret.hideLabel")}
        onInput={() => forgive(props.id)}
        onKeyDown={(ev) => enter(ev, props.submit)}
      />
    </>
  );
}
/** The election code as a notice prints it: groups of four, four groups to a line. */
function PinField(props: { submit?: string }) {
  const [count, setCount] = createSignal(codeValue(fingerprint).length);
  let file: HTMLInputElement | undefined;
  /** Regroup what was typed or pasted and keep the caret after the same character. */
  function regroup(input: HTMLTextAreaElement) {
    const before = charactersBefore(input.value, input.selectionStart);
    const code = codeValue(input.value);
    const text = grouped(code);
    if (input.value !== text) {
      input.value = text;
      const caret = caretAfter(text, before);
      input.setSelectionRange(caret, caret);
    }
    setCount(code.length);
  }
  async function importCode() {
    const chosen = file?.files?.[0];
    if (!chosen) return;
    if (chosen.size > 512) invalid("pin", "bad-code");
    const code = codeValue(await chosen.text());
    if (!isCode(code)) invalid("pin", "bad-code");
    field("pin", HTMLTextAreaElement).value = grouped(code);
    setCount(code.length);
  }
  return (
    <>
      <label for="pin">{t("code.label")}</label>
      <p class="hint" id="pin-hint">
        {t("code.hint")}
      </p>
      <FieldError field="pin" />
      <textarea
        id="pin"
        rows={4}
        // A code reads from left to right in every language.
        dir="ltr"
        spellcheck={false}
        autocapitalize="off"
        autocomplete="off"
        disabled={busy()}
        aria-invalid={flagged("pin") ? "true" : undefined}
        aria-describedby={describes("pin", true)}
        value={grouped(codeValue(fingerprint))}
        onInput={(ev) => {
          forgive("pin");
          // Rewriting the text would break a word the keyboard is still composing.
          if (!ev.isComposing) regroup(ev.currentTarget);
        }}
        onCompositionEnd={(ev) => regroup(ev.currentTarget)}
        onKeyDown={(ev) => enter(ev, props.submit)}
      />
      <div class="code-tools">
        <output aria-live="off">{t("code.length", { count: count() })}</output>
        <Button variant="link" class="text" disabled={busy()} onClick={() => file?.click()}>
          {t("code.chooseFile")}
        </Button>
        <input
          ref={(node) => {
            file = node;
          }}
          id="code-file"
          hidden
          type="file"
          accept=".txt,text/plain"
          aria-label={t("code.fileLabel")}
          onChange={() => void run(t("code.reading"), importCode, { fallback: "bad-code" })}
        />
      </div>
    </>
  );
}
function PinHelp() {
  return (
    <details>
      <summary>{t("code.help.summary")}</summary>
      <p>{t("code.help.notice")}</p>
      <p>{t("code.help.fingerprint")}</p>
    </details>
  );
}
function pin() {
  const code = codeValue(field("pin", HTMLTextAreaElement).value);
  if (!isCode(code)) invalid("pin", "bad-code");
  return code;
}
/** The line that confirms a file was handed to the browser to save. */
function SavedAs(props: { words: string }) {
  return (
    <>
      <Icon name="done" />
      <span>{props.words}</span>
    </>
  );
}
/** A screen with nothing to do but wait. The heading and the progress line say what for. */
function Waiting() {
  return (
    <div class="waiting" aria-hidden="true">
      <span />
      <span />
      <span />
    </div>
  );
}
async function load(id: string, reason: FieldReason): Promise<unknown> {
  const input = field(id, HTMLInputElement),
    f = input.files?.[0];
  if (!f || f.size > 16384) invalid(id, reason);
  try {
    return JSON.parse(await f.text());
  } catch (cause) {
    // The file is not JSON, or the browser could no longer read it.
    if (cause instanceof SyntaxError || cause instanceof DOMException) invalid(id, reason, cause);
    throw cause;
  }
}
const pendingArchive = Symbol("pending-archive");
/**
 * Resolves to the JSON reply, or `pendingArchive` while an archive copy is
 * outstanding, and to the time the service stamped on the reply.
 */
async function exchange(
  path: string,
  data?: unknown,
  signal?: AbortSignal,
): Promise<[value: unknown, served: number | null]> {
  const task = new AbortController();
  signal?.throwIfAborted();
  const stop = (): void => task.abort();
  signal?.addEventListener("abort", stop, { once: true });
  const timeout = setTimeout(stop, 60000);
  let response: Response | undefined;
  let value: unknown;
  try {
    response = await fetch(path, {
      cache: "no-store",
      signal: task.signal,
      ...(data === undefined
        ? {}
        : {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(data),
          }),
    });
    value = await response.json();
  } catch (cause) {
    // No reply at all, or the 60 second limit cut the reply short.
    if (!response || (cause instanceof DOMException && cause.name === "AbortError"))
      throw Error("connection", { cause });
    throw cause;
  } finally {
    clearTimeout(timeout);
    signal?.removeEventListener("abort", stop);
  }
  const reply = typeof value === "object" && value !== null ? value : {};
  const served = servedMillis(response.headers);
  if (response.status === 202) {
    if ((path === "/cast" || path === "/status") && "state" in reply && reply.state === "pending")
      return [pendingArchive, served];
    throw Error(path === "/cast" ? "retry" : "invalid-status");
  }
  if (!response.ok)
    throw Error("error" in reply && typeof reply.error === "string" ? reply.error : "");
  return [value, served];
}
async function request(path: string, data?: unknown): Promise<unknown> {
  const [value] = await exchange(path, data);
  return value;
}
/** Hand a file to the browser to save and return the name it was given. */
function save(name: string, content: unknown): string {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([JSON.stringify(content)], { type: "application/json" }));
  a.download = name + ".json";
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 30000);
  return a.download;
}
/**
 * A receipt file is named after its election and the day the ballot was
 * accepted, so it can be found again. The name holds nothing from the tracker.
 */
function saveReceipt(vote: Election, r: Receipt): string {
  const name = save(
    t("receipt.file", {
      election: fileStem(vote.title),
      date: dayStamp(new Date(Number(r[2]) * 1000)),
    }),
    r,
  );
  savedReceipts.add(r);
  if (unsavedReceipt === r) unsavedReceipt = undefined;
  return name;
}
/** The retry copy of one voter’s authorized ballot. Storage failures become `local-storage`. */
const pendingKey = (voter: string) => "sv.pending." + e.pin + "." + voter;
function stored<T>(action: () => T): T {
  try {
    return action();
  } catch (cause) {
    // Blocked or full site storage raises SecurityError or QuotaExceededError.
    // A web view without site storage raises TypeError. All mean the same to a voter.
    throw Error("local-storage", { cause });
  }
}
const readPending = (voter: string) => stored(() => localStorage.getItem(pendingKey(voter)));
const writePending = (voter: string, packet: Envelope) =>
  stored(() => localStorage.setItem(pendingKey(voter), JSON.stringify(packet)));
const removePending = (voter: string) => stored(() => localStorage.removeItem(pendingKey(voter)));

/* History. Every screen the voter can return to is a place. Back, a swipe or a
   phone’s back key moves between them without reloading the page. */
type Kind = "home" | "open" | "unlock" | "ballot" | "after" | "check" | "key";
type Place = Stop & {
  readonly kind: Kind;
  /** Shows the screen from inside a running action. `enter` is the same as an action of its own. */
  readonly show: Action;
  /** A screen that only leads onward. The next screen takes its entry in history. */
  readonly passing: boolean;
};
function place(
  kind: Kind,
  display: Action,
  options: { alive?: () => boolean; url?: string; passing?: boolean; progress?: string } = {},
): Place {
  return {
    kind,
    show: display,
    passing: options.passing === true,
    alive: options.alive ?? (() => true),
    url: options.url,
    // Back can be pressed, or asked for by a button, while an action still runs.
    enter: async () => {
      await idle;
      await run(options.progress ?? "", display);
    },
  };
}
/** Only the active screen may hold a credential or passphrase for retry. Leave a
 * position in the trail, with no way to re-enter it or retain its actions. */
function thisVisitOnly(kind: "unlock" | "after"): Place {
  return place(kind, () => undefined, { alive: () => false, passing: true });
}
/** The page address without an election, and with one. A reload opens what the address names. */
const bare = location.pathname + location.search;
const linkTo = (code: string): string => bare + "#pin=" + code;
const linkedCode = (): string | undefined => {
  const code = new URLSearchParams(location.hash.slice(1)).get("pin");
  return code && isCode(code.toLowerCase()) ? code.toLowerCase() : undefined;
};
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
  home: (expand = false): Place => place("home", () => home(expand), { url: bare }),
  open: (code: string): Place =>
    place("open", () => reopen(code), { url: linkTo(code), progress: t("code.checkingLink") }),
  unlock: (vote: Election, recover: boolean): Place =>
    place(
      "unlock",
      () => {
        e = vote;
        return unlock({ recover });
      },
      { alive: sameJourney(), url: linkTo(vote.pin) },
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
  verify: (): Place => place("check", verify, { url: bare }),
  enroll: (): Place => place("key", enroll, { url: bare }),
};
/** The screen the page address names: the check from disk, a linked election, or the start. */
function stray(): Place {
  if (offline) return places.verify();
  const code = linkedCode();
  return code === undefined ? places.home() : places.open(code);
}
const trail: Trail<Place> = createTrail<Place>({
  // Moving between marking and review keeps every mark, so nothing is asked.
  mayLeave: (target) =>
    trail.current()?.kind === "ballot" && target.kind === "ballot"
      ? Promise.resolve(true)
      : mayLeave(),
  stray,
  busy,
});
/** Go on to the next screen. It takes the entry of a passing screen and follows any other. */
function forward(next: Place) {
  if (trail.current()?.passing) trail.replace(next);
  else trail.push(next);
}
/** What the voter would lose by leaving now, as a question to ask first. */
function leaving(): Question | undefined {
  if (unsavedFiles)
    return {
      title: t("leave.files.title"),
      body: t("leave.files.body"),
      stay: t("leave.files.stay"),
      proceed: t("leave.files.leave"),
    };
  if (unsavedReceipt)
    return {
      title: t("leave.receipt.title"),
      body: t("leave.receipt.body"),
      stay: t("leave.receipt.stay"),
      proceed: t("leave.receipt.leave"),
    };
  if (marks?.some((choice) => choice >= 0))
    return {
      title: t("leave.ballot.title"),
      body: t("leave.ballot.body"),
      stay: t("leave.ballot.stay"),
      proceed: t("leave.ballot.leave"),
    };
  return undefined;
}
async function mayLeave(): Promise<boolean> {
  const question = leaving();
  return question === undefined || ask(question);
}
/** Leave for another task, unless the voter chooses to stay with what is unsaved. */
async function depart(next: Place) {
  if (!(await mayLeave())) return;
  forward(next);
  await next.show();
}

function home(expand = false) {
  clear();
  ticket = undefined;
  show({
    tab: "vote",
    title: t("start.title"),
    description: offline ? t("start.offline") : t("start.description"),
    home: true,
    body: () =>
      offline ? (
        <Actions>
          <Do action={() => depart(places.verify())}>{t("start.checkRecord")}</Do>
          <Do kind="secondary" action={() => depart(places.enroll())}>
            {t("nav.enroll")}
          </Do>
        </Actions>
      ) : (
        <details open={expand || fingerprint !== ""}>
          <summary>{t("start.codeInstead")}</summary>
          <PinField submit="find" />
          <Actions>
            <Do
              id="find"
              progress={t("code.checking")}
              action={find}
              fallback="election-pin-mismatch"
            >
              {t("start.find")}
            </Do>
          </Actions>
          <PinHelp />
        </details>
      ),
  });
}
/**
 * Load the election this service runs and accept it only under the given
 * code. The reply also says what time the service thinks it is.
 */
async function adopt(code: string, signal?: AbortSignal) {
  const [reply, served] = await exchange("/election", undefined, signal);
  signal?.throwIfAborted();
  const [provided, cfg] = list(reply) ? reply : [];
  if (provided !== code) throw Error("election-pin-mismatch");
  const adopted = await B.election(code, cfg);
  signal?.throwIfAborted();
  e = known = adopted;
  fingerprint = code;
  skew = served === null ? 0 : served - Date.now();
}
async function find() {
  const code = pin();
  try {
    await adopt(code);
  } catch (cause) {
    if (codeOf(cause) === "election-pin-mismatch") invalid("pin", "election-pin-mismatch", cause);
    throw cause;
  }
  forward(places.open(code));
  openScreen();
}
/** Show the election a link or an earlier screen names, loading it first if this page has not. */
async function reopen(code: string) {
  if (known?.pin === code) {
    e = known;
    fingerprint = code;
    return openScreen();
  }
  clear();
  ticket = undefined;
  show({
    tab: "vote",
    title: t("open.loading.title"),
    description: t("open.loading.description"),
    body: Waiting,
  });
  try {
    await adopt(code);
  } catch (cause) {
    return openFailed(code, cause);
  }
  openScreen();
}
function openFailed(code: string, cause: unknown) {
  const reason = codeOf(cause);
  // The same link gives the same answer, so trying again is offered for other failures only.
  const mismatch = reason === "election-pin-mismatch";
  // Anything else is a defect or an unexpected reply. Keep its cause visible.
  if (!mismatch && reason !== "connection") console.error(cause);
  fingerprint = code;
  show({
    tab: "vote",
    title: t("open.failed.title"),
    body: () => (
      <>
        <Callout kind="problem" alert>
          {mismatch
            ? t("open.failed.mismatch")
            : reason === "connection"
              ? t("error.connection")
              : t("open.failed.other")}
        </Callout>
        <Actions>
          <Show when={!mismatch}>
            <Do progress={t("code.checkingLink")} action={() => reopen(code)}>
              {t("open.failed.again")}
            </Do>
          </Show>
          <Do
            kind={mismatch ? "primary" : "secondary"}
            action={() => {
              forward(places.home(true));
              home(true);
            }}
          >
            {t("open.failed.code")}
          </Do>
        </Actions>
      </>
    ),
  });
}
/** Forget the election in hand and return to the first screen. */
function startOver() {
  forward(places.home());
  known = undefined;
  fingerprint = "";
  home();
}
/** Where the service clock stands in the voting window. Intake decides for itself when a ballot arrives. */
function phase(vote: Election): "early" | "open" | "closed" {
  const now = (Date.now() + skew) / 1000;
  return now < vote.start ? "early" : now < vote.stop ? "open" : "closed";
}
function openScreen(notice = "") {
  clear();
  ticket = undefined;
  const vote = e,
    state = phase(vote);
  const start = new Date(vote.start * 1000),
    stop = new Date(vote.stop * 1000);
  async function again() {
    await adopt(vote.pin);
    openScreen(phase(e) === "early" ? t("open.early.still") : "");
  }
  async function proceed(recover: boolean) {
    forward(places.unlock(vote, recover));
    await unlock({ recover });
  }
  const Notice = () => (
    <Show when={notice}>
      <Callout kind="notice">{notice}</Callout>
    </Show>
  );
  const Different = () => (
    <Do kind="text" action={startOver}>
      {t("open.different")}
    </Do>
  );
  if (state === "early")
    return show({
      tab: "vote",
      title: t("open.early.title"),
      election: vote.title,
      description: t("open.early.description", { start, stop }),
      body: () => (
        <>
          <Notice />
          <p class="help">{t("open.early.help")}</p>
          <Actions>
            <Do progress={t("code.checking")} action={again} fallback="election-pin-mismatch">
              {t("open.early.again")}
            </Do>
            <Different />
          </Actions>
        </>
      ),
    });
  if (state === "closed")
    return show({
      tab: "vote",
      title: t("open.closed.title"),
      election: vote.title,
      description: t("open.closed.description", { stop }),
      body: () => (
        <>
          <Notice />
          <p class="help">{t("open.closed.help")}</p>
          <Actions>
            <Do action={() => depart(places.verify())}>{t("open.closed.check")}</Do>
            <Do kind="secondary" action={() => proceed(true)}>
              {t("open.closed.receipt")}
            </Do>
            <Different />
          </Actions>
        </>
      ),
    });
  show({
    tab: "vote",
    step: 1,
    title: vote.title,
    description: t("open.confirm"),
    guide: true,
    body: () => (
      <>
        <Notice />
        <Callout kind="done">{t("open.status", { stop })}</Callout>
        <Actions>
          <Do action={() => proceed(false)}>{t("open.continue")}</Do>
          <Different />
        </Actions>
        <details>
          <summary>{t("open.code.summary")}</summary>
          <p>{t("open.code.help")}</p>
          <CodeText value={vote.pin} />
        </details>
      </>
    ),
  });
}
function vaultAvailable() {
  try {
    return !offline && V.available();
  } catch (cause) {
    // A browser that denies access to credentials or storage has no vault.
    if (cause instanceof DOMException) return false;
    throw cause;
  }
}
/**
 * Ask for the voting key. In recovery the election has closed and the key
 * only fetches the receipt of a ballot that was sent.
 */
async function unlock(options: { notice?: string; recover?: boolean } = {}) {
  clear();
  const recover = options.recover === true;
  let saved = false,
    notice = options.notice ?? "";
  if (vaultAvailable()) {
    try {
      saved = await V.has(e.pin);
    } catch (cause) {
      // The voter can continue with the key file, so say so instead of stopping.
      console.warn(cause);
      notice = t("unlock.savedCheckFailed");
    }
  }

  show({
    tab: "vote",
    step: recover ? undefined : 2,
    title: recover ? t("recover.title") : t("unlock.title"),
    election: e.title,
    description: recover ? t("recover.description") : t("unlock.description"),
    body: () => <Unlock saved={saved} notice={notice} recover={recover} />,
  });
}
/** The voting key is open. See what the service already holds from it, then go on. */
async function unlocked(
  access: Credential,
  recover: boolean,
  offer?: { file: unknown[]; phrase: string },
) {
  credential = access;
  if (!(await checkReturn(access, recover))) return;
  if (offer && vaultAvailable() && !readPending(access.voter)) {
    forward(thisVisitOnly("unlock"));
    return offerPasskey(offer.file, offer.phrase, recover);
  }
  await resume({ recover });
}
function Unlock(props: { saved: boolean; notice: string; recover: boolean }) {
  async function openFile() {
    const missing: Problem[] = [];
    if (!field("key", HTMLInputElement).files?.length) missing.push(problem("key", "key-file"));
    const pass = field("pass", HTMLInputElement);
    if (!pass.value) missing.push(problem("pass", "short-pass"));
    if (missing.length) throw new Invalid(missing);
    const file = await load("key", "key-file");
    if (!list(file) || file[0] !== "sv-key-1") invalid("key", "key-file");
    const phrase = pass.value;
    let opened: Credential;
    try {
      opened = await B.unlock(file, phrase);
    } catch (cause) {
      // A wrong passphrase and a damaged file both fail to unwrap the key.
      invalid("pass", "bad-key", cause);
    }
    await unlocked(opened, props.recover, props.saved ? undefined : { file, phrase });
  }
  async function useSaved() {
    await unlocked(await V.unlock(e.pin), props.recover);
  }
  async function remove() {
    const sure = await ask({
      title: t("unlock.remove.title"),
      body: t("unlock.remove.body"),
      stay: t("unlock.remove.keep"),
      proceed: t("unlock.remove.confirm"),
    });
    if (!sure) return;
    // Nothing is removed until the voter has answered, so the progress line waits as well.
    el("progress").textContent = t("unlock.removing");
    await V.forget(e.pin);
    await unlock({ notice: t("unlock.removed"), recover: props.recover });
  }
  const FileAccess = () => (
    <>
      <FileField id="key" label={t("unlock.keyFile")} hint={t("unlock.keyFile.hint")} />
      <SecretField id="pass" label={t("unlock.passphrase")} kind="current-password" submit="open" />
      <Actions>
        <Do id="open" progress={t("unlock.checking")} fallback="bad-key" action={openFile}>
          {props.recover ? t("recover.open") : t("unlock.open")}
        </Do>
      </Actions>
    </>
  );
  return (
    <>
      <Show when={props.notice}>
        <Callout kind="notice">{props.notice}</Callout>
      </Show>
      {props.saved ? (
        <>
          <p class="help">{t("unlock.passkeyHelp")}</p>
          <Actions>
            <Do
              progress={t("unlock.waitingPasskey")}
              fallback="passkey-unavailable"
              action={useSaved}
            >
              {t("unlock.usePasskey")}
            </Do>
          </Actions>
          <details>
            <summary>{t("unlock.useFile")}</summary>
            <FileAccess />
          </details>
          <details>
            <summary>{t("unlock.manage")}</summary>
            <p>{t("unlock.manageHelp")}</p>
            <Actions>
              <Do kind="secondary" fallback="passkey-unavailable" action={remove}>
                {t("unlock.remove")}
              </Do>
            </Actions>
          </details>
        </>
      ) : (
        <>
          <Show when={vaultAvailable() && !props.recover}>
            <p class="help">{t("unlock.firstTime")}</p>
          </Show>
          <FileAccess />
          <details>
            <summary>{t("unlock.noKey.summary")}</summary>
            <p>{t("unlock.noKey.help")}</p>
          </details>
        </>
      )}
      <Actions>
        <Do
          kind="text"
          action={() => trail.back((earlier) => earlier.kind === "open", places.open(e.pin))}
        >
          {t("unlock.back")}
        </Do>
      </Actions>
    </>
  );
}
async function confirmStatus(voter: string, last: unknown) {
  try {
    const [envelope, r] = list(last) ? last : [];
    B.need(isEnvelope(envelope) && isReceipt(r));
    const [body, sig] = envelope,
      id = await B.tracker(e, body);
    B.need(body[0] === voter && (await W.signed(voter, id, sig)));
    await B.receipt(e, r, W.hex(id));
    ticket = r;
    revision = B.number(body[1]) + 1;
  } catch (cause) {
    throw Error("invalid-status", { cause });
  }
}
async function checkReturn(access: Credential, recover: boolean) {
  const last = await request("/status", await B.statusRequest(e, access));
  ticket = undefined;
  revision = 1;
  if (last === pendingArchive) {
    await resume({ waiting: true, recover });
    return false;
  }
  if (last) await confirmStatus(access.voter, last);
  return true;
}

/** The service holds a ballot from this key that has no receipt yet, and this device has no copy. */
function pendingElsewhere(access: Credential, notice = "") {
  clear();
  const vote = e;
  async function check() {
    const last = await request("/status", await B.statusRequest(vote, access));
    if (last === pendingArchive) return pendingElsewhere(access, t("pending.still"));
    if (!last) throw Error("invalid-status");
    await confirmStatus(access.voter, last);
    const r = held(ticket, "receipt");
    forward(places.receipt(r, vote));
    receiptPage(r, { origin: "sent" });
  }
  show({
    tab: "vote",
    step: 5,
    title: t("pending.title"),
    election: vote.title,
    description: t("pending.elsewhere.description"),
    body: () => (
      <>
        <Show when={notice}>
          <Callout kind="notice" alert>
            {notice}
          </Callout>
        </Show>
        <p class="help">{t("pending.elsewhere.notice")}</p>
        <Actions>
          <Do action={check} progress={t("pending.checking")}>
            {t("pending.checkAgain")}
          </Do>
        </Actions>
      </>
    ),
  });
}
function offerPasskey(file: unknown[], phrase: string, recover: boolean) {
  async function saveKey() {
    await V.save(
      e.pin,
      { service: t("passkey.service"), account: t("passkey.account", { code: e.pin.slice(0, 8) }) },
      file,
      phrase,
    );
    await resume({ notice: t("passkey.saved"), recover });
  }
  show({
    tab: "vote",
    step: recover ? undefined : 2,
    title: t("passkey.title"),
    election: e.title,
    description: t("passkey.description"),
    body: () => (
      <>
        <Callout kind="notice">{t("passkey.notice")}</Callout>
        <Actions>
          <Do progress={t("unlock.waitingPasskey")} action={saveKey} fallback="passkey-unavailable">
            {t("passkey.save")}
          </Do>
          <Do kind="secondary" action={() => resume({ recover })}>
            {t("passkey.skip")}
          </Do>
        </Actions>
      </>
    ),
  });
}
/**
 * Continue with an unlocked key: finish a ballot that was saved for sending,
 * show the receipt of one the service holds, or start marking.
 */
async function resume(options: { notice?: string; waiting?: boolean; recover?: boolean } = {}) {
  const access = held(credential, "credential");
  const vote = e;
  const pending = readPending(access.voter);
  if (pending) {
    let packet: Envelope;
    try {
      const saved: unknown = JSON.parse(pending);
      B.need(isEnvelope(saved));
      B.need(
        saved[0][0] === access.voter &&
          (await W.signed(access.voter, await B.tracker(vote, saved[0]), saved[1])),
      );
      packet = saved;
    } catch (cause) {
      console.warn(cause);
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
function startMarking(notice?: string) {
  marks = e.contests.map(() => -1);
  forward(places.marking());
  mark({ notice });
}
/** The copy kept for sending again cannot be read, so it can never be sent. */
function damaged(options: { notice?: string; recover?: boolean }) {
  const access = held(credential, "credential");
  async function remove() {
    const sure = await ask({
      title: t("retry.forget.title"),
      body: t("retry.forget.body"),
      stay: t("retry.forget.keep"),
      proceed: t("retry.forget.confirm"),
    });
    if (!sure) return;
    removePending(access.voter);
    await resume(options);
  }
  show({
    tab: "vote",
    title: t("damaged.title"),
    election: e.title,
    description: t("damaged.description"),
    body: () => (
      <>
        <Callout kind="warning">{t("error.corrupt-pending")}</Callout>
        <Actions>
          <Do kind="secondary" action={remove}>
            {t("retry.forget")}
          </Do>
        </Actions>
      </>
    ),
  });
}
/** Voting has closed and the service holds no ballot from this key. */
function nothingSent() {
  clear();
  show({
    tab: "vote",
    title: t("recover.none.title"),
    election: e.title,
    description: t("recover.none.description"),
    body: () => (
      <Actions>
        <Do action={() => trail.back((earlier) => earlier.kind === "open", places.open(e.pin))}>
          {t("recover.none.back")}
        </Do>
      </Actions>
    ),
  });
}

/** The id of one contest’s group of options. */
const group = (index: number): string => "race-" + index;
/** What the voter reads for one choice of a contest. The blank choice is named by the catalogue. */
const choiceWords = (race: Contest, index: number): string =>
  choiceName(race.choices, index, t("ballot.blank"));
function mark(options: { notice?: string | undefined; contest?: number | undefined } = {}) {
  draft = discardDraft(draft);
  const chosen = held(marks, "marks"),
    access = held(credential, "credential");
  async function prepare() {
    const skipped = e.contests.flatMap((race, index) =>
      chosen[index] === -1
        ? [
            {
              field: group(index),
              message: t("error.missing-choice"),
              label: t("mark.skipped", { contest: race.name }),
            },
          ]
        : [],
    );
    if (skipped.length) throw new Invalid(skipped);
    const prepared = await B.prepare(e, access.voter, revision, chosen);
    draft = await checkedDraft(B, e, access.voter, revision, prepared);
    forward(places.review());
    review();
  }
  const { contest } = options;
  show({
    tab: "vote",
    step: 3,
    title: t("mark.title"),
    election: e.title,
    description: t("mark.description"),
    focus:
      contest === undefined
        ? undefined
        : () => el(group(contest)).querySelector<HTMLInputElement>("input:checked"),
    body: () => (
      <>
        <Show when={options.notice}>
          <Callout kind="notice">{options.notice}</Callout>
        </Show>
        <Show when={ticket}>
          <Callout kind="warning">{t("mark.replacing")}</Callout>
        </Show>
        <p class="help">{t("mark.closes", { stop: new Date(e.stop * 1000) })}</p>
        <For each={e.contests}>
          {(race, i) => (
            <fieldset
              id={group(i())}
              role="radiogroup"
              aria-labelledby={group(i()) + "-name"}
              aria-required="true"
              aria-invalid={flagged(group(i())) ? "true" : undefined}
              aria-describedby={flagged(group(i())) ? group(i()) + "-error" : undefined}
            >
              <legend id={group(i()) + "-name"}>{race.name}</legend>
              <FieldError field={group(i())} />
              <For each={race.choices}>
                {(_, j) => (
                  <label class="choice">
                    <input
                      type="radio"
                      name={"race" + i()}
                      disabled={busy()}
                      checked={chosen[i()] === j()}
                      onChange={() => {
                        chosen[i()] = j();
                        forgive(group(i()));
                      }}
                    />
                    <span>{choiceWords(race, j())}</span>
                  </label>
                )}
              </For>
            </fieldset>
          )}
        </For>
        <Actions>
          <Do progress={t("mark.sealing")} action={prepare}>
            {t("mark.review")}
          </Do>
        </Actions>
      </>
    ),
  });
}
/** Return from the review to marking with every mark kept. The sealed draft is dropped there. */
function edit(options: { notice?: string; contest?: number } = {}) {
  returning = options;
  trail.back((earlier) => earlier.kind === "ballot", places.marking());
}
function review() {
  const chosen = held(marks, "marks"),
    access = held(credential, "credential");
  const vote = e;
  async function cast() {
    const packet = await B.authorize(vote, access, held(draft, "draft").body);
    // Persist the exact authorized bytes before any network send.
    writePending(access.voter, packet);
    journey++;
    // If this page is left while sending, the way back is the saved ballot.
    trail.replace(places.saved(packet, vote));
    await deliver(packet);
  }
  async function challenge() {
    const old = held(draft, "draft");
    draft = undefined;
    try {
      await B.challengeDraft(vote, old, chosen);
    } catch (cause) {
      console.error(cause);
      journey++;
      trail.replace(place("after", draftFailed, { passing: true }));
      return draftFailed();
    } finally {
      discardDraft(old);
    }
    edit({ notice: t("review.challenge.matched") });
  }
  show({
    tab: "vote",
    step: 4,
    title: t("review.title"),
    election: vote.title,
    description: t("review.description"),
    body: () => (
      <>
        <For each={vote.contests}>
          {(race, i) => (
            <div class="review-row">
              <p>{race.name}</p>
              <div class="pair">
                <strong>{choiceWords(race, chosen[i()] ?? -1)}</strong>
                <Do
                  kind="text"
                  label={t("review.editContest", { contest: race.name })}
                  action={() => edit({ contest: i() })}
                >
                  {t("review.edit")}
                </Do>
              </div>
            </div>
          )}
        </For>
        {revision > 1 ? (
          <Callout kind="warning">{t("review.replaces")}</Callout>
        ) : (
          <p class="help">{t("review.stillHere")}</p>
        )}
        <Actions>
          <Do action={cast} progress={t("review.sending")} fallback="retry">
            {revision > 1 ? t("review.castReplacement") : t("review.cast")}
          </Do>
          <Do kind="secondary" action={() => edit()}>
            {t("review.back")}
          </Do>
        </Actions>
        <details>
          <summary>{t("review.challenge.summary")}</summary>
          <p>{t("review.challenge.help")}</p>
          <Actions>
            <Do kind="secondary" action={challenge} progress={t("review.challenge.checking")}>
              {t("review.challenge.action")}
            </Do>
          </Actions>
        </details>
      </>
    ),
  });
}
/** A draft that did not open to the voter’s choices. Nothing was sent. */
function draftFailed() {
  clear();
  show({
    tab: "vote",
    title: t("review.challenge.failed.title"),
    election: e.title,
    description: t("review.challenge.failed.description"),
    body: () => (
      <>
        <Callout kind="warning" alert>
          {t("error.invalid-draft")}
        </Callout>
        <p class="help">{t("review.challenge.failed.report")}</p>
        <Actions>
          <Do
            kind="secondary"
            action={() => trail.back((earlier) => earlier.kind === "open", places.open(e.pin))}
          >
            {t("review.challenge.failed.again")}
          </Do>
        </Actions>
      </>
    ),
  });
}
/** The ballot is saved and on its way. Nothing here can be pressed. */
function sending() {
  clear();
  show({
    tab: "vote",
    step: 4,
    title: t("sending.title"),
    election: e.title,
    description: t("sending.description"),
    body: Waiting,
  });
}
/**
 * Send a saved ballot and show what came of it: a receipt, a wait for the
 * archive, or the reason there is no receipt and a way to send again.
 */
async function deliver(packet: Envelope, quiet = false) {
  if (!quiet) sending();
  try {
    await send(packet, quiet);
  } catch (cause) {
    const reason = sendProblems.find((listed) => listed === codeOf(cause));
    // An unlisted failure is a defect or an unexpected reply. Keep its cause visible.
    if (reason === undefined) console.error(cause);
    retry(packet, reason ?? "other");
  }
}
/** A saved ballot without a receipt: why, and what the voter can do about it. */
function retry(packet: Envelope, cause: SendProblem, notice = "") {
  clear();
  const vote = e;
  const waiting = cause === "waiting";
  // The service answered and did not take this ballot.
  const refused = cause === "revision-conflict" || cause === "outside-window";
  // A different ballot holds this revision, so this one can never be accepted.
  const stuck = cause === "revision-conflict";
  async function forget() {
    const sure = await ask({
      title: t("retry.forget.title"),
      body: t("retry.forget.body"),
      stay: t("retry.forget.keep"),
      proceed: t("retry.forget.confirm"),
    });
    if (!sure) return;
    removePending(packet[0][0]);
    e = vote;
    trail.replace(places.open(vote.pin));
    openScreen(t("retry.forgotten"));
  }
  const reason: string | undefined =
    cause === "saved" || cause === "waiting"
      ? undefined
      : cause !== "outside-window"
        ? t(`retry.cause.${cause}`)
        : phase(vote) === "closed"
          ? t("retry.cause.closed", { stop: new Date(vote.stop * 1000) })
          : t("retry.cause.outside-window");
  show({
    tab: "vote",
    step: waiting ? 5 : 4,
    title: waiting ? t("pending.title") : refused ? t("retry.refused.title") : t("retry.title"),
    election: vote.title,
    description: waiting
      ? t("retry.waiting.description")
      : refused
        ? t("retry.refused.description")
        : t("retry.description"),
    body: () => (
      <>
        <Show when={reason} keyed>
          {(words) => (
            <Callout kind="warning" alert>
              {words}
            </Callout>
          )}
        </Show>
        <Show when={notice}>
          <Callout kind="notice" alert>
            {notice}
          </Callout>
        </Show>
        <Show when={waiting}>
          <p class="help">{t("retry.waiting.notice")}</p>
        </Show>
        <Actions>
          <Show when={!stuck}>
            <Do
              action={() => deliver(packet, waiting)}
              progress={waiting ? t("pending.checking") : t("review.sending")}
            >
              {waiting ? t("pending.checkAgain") : t("retry.action")}
            </Do>
          </Show>
          <Show when={!waiting}>
            <Do kind={stuck ? "secondary" : "text"} action={forget}>
              {t("retry.forget")}
            </Do>
          </Show>
        </Actions>
      </>
    ),
  });
}
async function send(packet: Envelope, again = false) {
  const vote = e;
  const id = W.hex(await B.tracker(vote, packet[0]));
  let r: unknown;
  try {
    r = await request("/cast", packet);
  } catch (cause) {
    if (codeOf(cause) === "connection") throw Error("retry", { cause });
    throw cause;
  }
  if (r === pendingArchive) return retry(packet, "waiting", again ? t("pending.still") : "");
  await B.receipt(vote, r, id);
  if (!isReceipt(r)) throw Error("invalid-receipt");
  ticket = r;
  let retryLeft = false;
  try {
    removePending(packet[0][0]);
  } catch (cause) {
    // The receipt is valid. Only the stored retry copy could not be removed.
    if (codeOf(cause) !== "local-storage") throw cause;
    retryLeft = true;
  }
  trail.replace(places.receipt(r, vote));
  receiptPage(r, { origin: "sent", retryLeft });
}

/**
 * The signed receipt. A voter sees it straight after sending, again when
 * unlocking a key that has been used, and when fetching it after the close.
 */
function receiptPage(
  r: Receipt,
  options: {
    origin: "sent" | "returning" | "recovered";
    retryLeft?: boolean;
    notice?: string | undefined;
  },
) {
  const back = options.origin === "returning";
  // A returning voter keeps the key unlocked to mark a new ballot.
  if (back) marks = draft = discardDraft(draft);
  else clear();
  const vote = e;
  const [savedAs, setSavedAs] = createSignal<string>();
  const received = new Date(Number(r[2]) * 1000);
  show({
    tab: "vote",
    // Only a ballot sent in this visit ends the five steps. A receipt fetched again stands alone.
    step: options.origin === "sent" ? 5 : undefined,
    title: t("receipt.title"),
    election: vote.title,
    description: back ? t("receipt.returning") : t("receipt.description"),
    body: () => (
      <>
        <Show when={options.notice}>
          <Callout kind="notice">{options.notice}</Callout>
        </Show>
        <Show when={options.retryLeft}>
          <Callout kind="warning">{t("receipt.retryLeft")}</Callout>
        </Show>
        <Callout kind="done">{t("receipt.accepted", { time: received })}</Callout>
        <Actions>
          <Do
            kind={savedAs() === undefined ? "primary" : "secondary"}
            action={() => void setSavedAs(saveReceipt(vote, r))}
          >
            {savedAs() === undefined ? t("receipt.save") : t("receipt.saveAgain")}
          </Do>
        </Actions>
        <output id="saved" class="saved">
          <Show when={savedAs()} keyed>
            {(file) => <SavedAs words={t("receipt.saved", { file })} />}
          </Show>
        </output>
        <p class="help">{t("receipt.private")}</p>
        <p class="help">{t("receipt.again")}</p>
        <details>
          <summary>{t("receipt.details.summary")}</summary>
          <p>{t("receipt.details.help")}</p>
          <CodeText value={r[3]} />
        </details>
        <Show when={back && phase(vote) === "open"}>
          <p class="help">{t("receipt.replace")}</p>
        </Show>
        <Actions>
          <Show when={back && phase(vote) === "open"}>
            <Do kind="secondary" action={() => startMarking()}>
              {t("receipt.markNew")}
            </Do>
          </Show>
          <Do kind="secondary" action={() => depart(places.verify())}>
            {t("receipt.checkLater")}
          </Do>
          <Do
            kind="text"
            action={async () => {
              if (await mayLeave()) startOver();
            }}
          >
            {t("receipt.finish")}
          </Do>
        </Actions>
      </>
    ),
  });
  // Until it is saved, leaving this screen asks first. A returning voter may have it already.
  if (!back && !savedReceipts.has(r)) unsavedReceipt = r;
}
async function* textChunks(stream: ReadableStream<Uint8Array<ArrayBuffer>>, signal: AbortSignal) {
  const reader = stream
    .pipeThrough(new TextDecoderStream("utf-8", { fatal: true, ignoreBOM: true }), { signal })
    .getReader();
  try {
    for (;;) {
      // A stream reader yields its chunks strictly in order.
      const { done, value } = await reader.read();
      if (done) break;
      yield value;
    }
  } finally {
    await reader.cancel();
  }
}

/** The published record of this service, or the reason there is none to read yet. */
async function publishedRecord(
  code: string,
  signal: AbortSignal,
): Promise<ReadableStream<Uint8Array<ArrayBuffer>>> {
  let res: Response;
  try {
    res = await fetch("/record", { cache: "no-store", signal });
    signal.throwIfAborted();
  } catch (cause) {
    throw Error("connection", { cause });
  }
  if (res.ok && res.body) return res.body;
  // Say when voting closes if this service runs the election the code names.
  try {
    if (known?.pin !== code) await adopt(code, signal);
  } catch (cause) {
    if (codeOf(cause) === "election-pin-mismatch") invalid("pin", "election-pin-mismatch", cause);
    throw Error("unavailable", { cause });
  }
  const stop = new Date(e.stop * 1000);
  throw new Explained(
    phase(e) === "closed" ? t("verify.afterClose", { stop }) : t("verify.beforeClose", { stop }),
  );
}
async function checkResult() {
  const task = new AbortController();
  setChecking(task);
  try {
    await untilStopped(task.signal, () => readResult(task.signal));
  } finally {
    setChecking(undefined);
  }
}
async function readResult(signal: AbortSignal) {
  const expected = pin();
  const receiptInput = field("receipt", HTMLInputElement),
    recordInput = field("record", HTMLInputElement);
  const imported = Boolean(receiptInput.files?.length);
  const r = imported ? await load("receipt", "receipt-file") : ticket;
  signal.throwIfAborted();
  if (imported && !(list(r) && r.length === 5)) invalid("receipt", "receipt-file");
  const file = recordInput.files?.[0];
  if (!file && offline) invalid("record", "record-file");
  const source = file ? file.stream() : await publishedRecord(expected, signal);
  signal.throwIfAborted();
  let config: unknown;
  async function* lines() {
    let received = 0;
    for await (const line of C.lines(textChunks(source, signal))) {
      signal.throwIfAborted();
      if (config === undefined) {
        const first: unknown = JSON.parse(line);
        if (list(first)) config = first[1];
      }
      if (line.startsWith('["cast",') && ++received % 25 === 0)
        el("progress").textContent = t("verify.progress", { count: received });
      yield line;
    }
  }
  const result = await C.recount(expected, lines(), r, signal);
  signal.throwIfAborted();
  const ballot = await B.election(expected, config);
  signal.throwIfAborted();
  fingerprint = expected;
  // A later check can change the selection. Back must offer the receipt checked on this visit.
  const checked = isReceipt(r) ? r : undefined;
  ticket = checked;
  const display = () => showResult(result, ballot, !!file, checked);
  forward(place("check", display));
  display();
}
function verify() {
  clear();
  show({
    tab: "verify",
    title: t("verify.title"),
    description: t("verify.description"),
    body: () => (
      <>
        <Show when={offline}>
          <Callout kind="notice">{t("verify.offline")}</Callout>
        </Show>
        <PinField submit="check" />
        <Show when={ticket}>
          <Callout kind="notice">{t("verify.selected")}</Callout>
          <Actions>
            <Do
              kind="text"
              action={() => {
                fingerprint = codeValue(field("pin", HTMLTextAreaElement).value);
                ticket = undefined;
                verify();
              }}
            >
              {t("verify.clear")}
            </Do>
          </Actions>
        </Show>
        <FileField
          id="receipt"
          label={ticket ? t("verify.receipt.different") : t("verify.receipt.optional")}
        />
        {offline ? (
          <FileField
            id="record"
            label={t("verify.record.required")}
            hint={t("verify.record.offlineHelp")}
          />
        ) : (
          <details>
            <summary>{t("verify.record.summary")}</summary>
            <FileField
              id="record"
              label={t("verify.record.optional")}
              hint={t("verify.record.onlineHelp")}
            />
          </details>
        )}
        <Actions>
          <Do id="check" action={checkResult} progress={t("verify.checking")} fallback="record">
            {t("verify.action")}
          </Do>
          <Show when={checking()} keyed>
            {(task) => (
              <Button
                id="stop-check"
                data-testid="result.cancel"
                class="secondary"
                variant="outline"
                onClick={() => task.abort()}
              >
                {t("verify.cancel")}
              </Button>
            )}
          </Show>
        </Actions>
        <PinHelp />
      </>
    ),
  });
}
function showResult(
  result: Result,
  ballot: Election,
  fromFile: boolean,
  checked: Receipt | undefined,
) {
  // Back can come straight from a ballot the voter agreed to leave.
  clear();
  const [savedAs, setSavedAs] = createSignal<string>();
  const outcome = held(
    outcomes.find((status) => status === result.receipt),
    "outcome",
  );
  const dispute = outcome === "outside-close" || outcome === "slot-conflict";
  let offset = 0;
  const rows = ballot.contests.map((race) => ({
    name: race.name,
    choices: race.choices.map((_, index) => ({
      name: choiceWords(race, index),
      total: held(result.totals[offset++], "total"),
    })),
  }));
  show({
    tab: "verify",
    title: t(`result.${outcome}.title`),
    description: t(`result.${outcome}.description`),
    body: () => (
      <>
        <Show when={dispute}>
          <Callout kind="warning">{t("result.problem")}</Callout>
          <Show when={checked} keyed>
            {(disputed) => (
              <>
                <Actions>
                  <Do
                    kind="secondary"
                    action={() => void setSavedAs(saveReceipt(ballot, disputed))}
                  >
                    {savedAs() === undefined ? t("result.saveReceipt") : t("receipt.saveAgain")}
                  </Do>
                </Actions>
                <output id="saved" class="saved">
                  <Show when={savedAs()} keyed>
                    {(file) => <SavedAs words={t("receipt.saved", { file })} />}
                  </Show>
                </output>
              </>
            )}
          </Show>
        </Show>
        <h2>{ballot.title}</h2>
        <p class="small">{t("result.voters", { count: result.turnout })}</p>
        <p class="small">{t("result.ballots", { count: result.admissions })}</p>
        <p class="small">{t("result.latest")}</p>
        <For each={rows}>{(race) => <Totals name={race.name} choices={race.choices} />}</For>
        <Show when={!fromFile && !offline}>
          <div class="actions">
            <a download={t("result.file") + ".ndjson"} href="/record">
              {t("result.download")}
            </a>
          </div>
        </Show>
        <details>
          <summary>{t("result.checked.summary")}</summary>
          <p>{t("result.checked.help")}</p>
          <p>{t("result.checked.compare")}</p>
          <CodeText value={result.close} />
        </details>
        <Actions>
          <Do
            kind="secondary"
            action={() => {
              ticket = undefined;
              forward(places.verify());
              verify();
            }}
          >
            {t("result.another")}
          </Do>
        </Actions>
      </>
    ),
  });
}
function enroll() {
  clear();
  ticket = undefined;
  async function createKey() {
    const p = field("newpass", HTMLInputElement),
      repeat = field("repeat", HTMLInputElement);
    const wrong: Problem[] = [];
    if (p.value.length < 12) wrong.push(problem("newpass", "passphrase-too-short"));
    if (p.value !== repeat.value) wrong.push(problem("repeat", "different-passphrases"));
    if (wrong.length) throw new Invalid(wrong);
    const file = await B.register(p.value);
    p.value = repeat.value = "";
    // The new key exists only on this screen, so it has no entry to come back to.
    forward(place("key", enroll, { passing: true }));
    show({
      tab: "enroll",
      title: t("backup.title"),
      description: t("backup.description"),
      body: () => <Backups file={file} />,
    });
    unsavedFiles = true;
  }
  show({
    tab: "enroll",
    title: t("enroll.title"),
    description: t("enroll.description"),
    body: () => (
      <>
        <Show when={organizer()}>
          {(url) => (
            <Callout kind="notice">
              {rich("enroll.invitation", {
                link: (text) => (
                  <a
                    href={new URL("/register", url()).href}
                    target="_blank"
                    rel="noreferrer noopener"
                  >
                    {text}
                  </a>
                ),
              })}
            </Callout>
          )}
        </Show>
        <SecretField
          id="newpass"
          label={t("enroll.newPassphrase")}
          hint={t("enroll.passphraseHelp")}
          kind="new-password"
        />
        <SecretField
          id="repeat"
          label={t("enroll.confirmPassphrase")}
          kind="new-password"
          submit="create"
        />
        <Actions>
          <Do id="create" action={createKey} progress={t("enroll.creating")}>
            {t("enroll.create")}
          </Do>
        </Actions>
        <details>
          <summary>{t("enroll.existing.summary")}</summary>
          <p>{t("enroll.existing.help")}</p>
        </details>
      </>
    ),
  });
}
function Backups(props: { file: CredentialFile }) {
  const [privateSaved, setPrivateSaved] = createSignal<string>(),
    [publicSaved, setPublicSaved] = createSignal<string>();
  const settle = () => {
    unsavedFiles = privateSaved() === undefined || publicSaved() === undefined;
  };
  return (
    <>
      <h2>{t("backup.private.title")}</h2>
      <p>{t("backup.private.help")}</p>
      <Actions>
        <Do
          action={() => {
            setPrivateSaved(save(t("backup.private.file"), props.file));
            settle();
          }}
        >
          {t("backup.private.save")}
        </Do>
      </Actions>
      <output class="saved">
        <Show when={privateSaved()} keyed>
          {(file) => <SavedAs words={t("backup.saved", { file })} />}
        </Show>
      </output>
      <h2>{t("backup.public.title")}</h2>
      <p>{t("backup.public.help")}</p>
      <Actions>
        <Do
          kind="secondary"
          action={() => {
            setPublicSaved(save(t("backup.public.file"), props.file[1]));
            settle();
          }}
        >
          {t("backup.public.save")}
        </Do>
      </Actions>
      <output class="saved">
        <Show when={publicSaved()} keyed>
          {(file) => <SavedAs words={t("backup.saved", { file })} />}
        </Show>
      </output>
      <details>
        <summary>{t("backup.public.view")}</summary>
        <code class="compact">{props.file[1]}</code>
      </details>
      <Show when={vaultAvailable()}>
        <p class="help">{t("backup.passkeyLater")}</p>
      </Show>
    </>
  );
}
/** The organizer origin a directory names, if it is one a voter can safely be sent to. */
function organizerLink(directory: unknown): string | undefined {
  const organizerUrl =
    typeof directory === "object" && directory !== null && "organizerUrl" in directory
      ? directory.organizerUrl
      : undefined;
  if (typeof organizerUrl !== "string") return undefined;
  let url: URL;
  try {
    url = new URL(organizerUrl);
  } catch {
    // Not a URL.
    return undefined;
  }
  const loopback = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  if (
    url.username ||
    url.password ||
    !(url.protocol === "https:" || (loopback && url.protocol === "http:"))
  )
    return undefined;
  return url.href;
}
/** Show the organizer link when the service names a safe organizer origin. */
async function findOrganizer() {
  let directory: unknown;
  try {
    directory = await request("/directory");
  } catch {
    // The directory is optional. Without it the organizer link stays hidden.
    return;
  }
  const link = organizerLink(directory);
  if (link !== undefined) setOrganizer(link);
}

/* The words of the page frame come from the catalogue like every other. */
const frame = {
  skip: "frame.skip",
  vote: "nav.vote",
  verify: "nav.verify",
  enroll: "nav.enroll",
  badge: "frame.badge",
  practice: "frame.practice",
  organizer: "frame.organize",
} as const;
for (const [id, key] of Object.entries(frame)) el(id).textContent = t(key);
const tasks = el("tasks");
tasks.setAttribute("aria-label", t("nav.label"));
tasks.hidden = false;
el("links").hidden = false;
// A plain link to the heading would write a new address and read as leaving the page.
el("skip").addEventListener("click", (ev) => {
  ev.preventDefault();
  document.getElementById("heading")?.focus();
});
render(Intro, el("intro-words"));
render(Guide, el("guide"));
// The page ships a placeholder so the panel is never blank while scripts load.
desk.textContent = "";
render(Desk, desk);

const go = (next: () => Place) => () => void run("", () => depart(next()));
el("vote").addEventListener(
  "click",
  go(() => (known && !offline ? places.open(known.pin) : places.home())),
);
el("verify").addEventListener("click", go(places.verify));
el("enroll").addEventListener("click", go(places.enroll));
// Closing or reloading the page would lose the same things as leaving a screen.
addEventListener("beforeunload", (ev) => {
  if (leaving() === undefined) return;
  ev.preventDefault();
  // Browsers before 2023 ask only when this older flag is set as well.
  ev.returnValue = true;
});
const first = stray();
trail.reset(first);
void first.enter();
if (!offline) void findOrganizer();
