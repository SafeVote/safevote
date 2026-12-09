/* Only the signed envelope leaves this voter interface. The credential,
   ballot openings and recovery phrase stay in the browser. */
import { createEffect, createSignal, For, Show, type JSX } from "solid-js";
import { render } from "solid-js/web";
import { Button } from "../ui/components/button.tsx";
import { Input } from "../ui/components/input.tsx";
import { i18n } from "../ui/i18n/voter.ts";
import type {
  BoxProtocol,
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
type Tab = "vote" | "verify" | "enroll";
/** Wire and local error codes that an action may name as its default message. */
type Fallback =
  | "bad-code"
  | "bad-key"
  | "election-pin-mismatch"
  | "passkey-unavailable"
  | "record"
  | "retry";
type Screen = {
  tab: Tab;
  title: string;
  description: string;
  step?: string;
  home?: boolean;
  /** Show the protection guide below the panel. */
  guide?: boolean;
  focusIndex?: number | undefined;
  body: () => JSX.Element;
};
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
const desk = el("desk");
const offline = location.protocol === "file:";
const [page, setPage] = createSignal<Screen>();
const [busy, setBusy] = createSignal(false);
const [organizer, setOrganizer] = createSignal<string>();
let e: Election, credential: Credential | undefined, revision: number;
let marks: number[] | undefined, draft: Draft | undefined, ticket: Receipt | undefined;
let fingerprint = "";

function clear() {
  credential = undefined;
  draft = undefined;
  marks = undefined;
}
function Desk() {
  createEffect(() => {
    const screen = page();
    if (!screen) return;
    el("intro").hidden = !screen.home;
    el("guide").hidden = !screen.home && !screen.guide;
    el("error").textContent = "";
    document.title = t("page.title", { title: screen.title });
    document.querySelectorAll("nav button").forEach((button) => {
      if (button.id === screen.tab) button.setAttribute("aria-current", "page");
      else button.removeAttribute("aria-current");
    });
    queueMicrotask(() => {
      if (screen !== page() || screen.focusIndex !== undefined) return;
      el("heading").focus({ preventScroll: true });
      window.scrollTo(0, 0);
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
          <Show when={screen.step}>
            <p class="step">{screen.step}</p>
          </Show>
          {screen.home ? (
            <h2 id="heading" tabindex="-1">
              {screen.title}
            </h2>
          ) : (
            <h1 id="heading" tabindex="-1">
              {screen.title}
            </h1>
          )}
          <p class="description">{screen.description}</p>
          {screen.body()}
        </>
      )}
    </Show>
  );
}

/** Mark the field and fail the running action with a catalogue error code. */
function invalid(input: HTMLElement, reason: string, cause?: unknown): never {
  input.setAttribute("aria-invalid", "true");
  input.setAttribute("aria-describedby", "error");
  throw Error(reason, { cause });
}
async function run(message: string, action: Action, fallback?: Fallback) {
  if (busy()) return;
  const previousPage = page();
  const active = document.activeElement;
  setBusy(true);
  desk.setAttribute("aria-busy", "true");
  el("progress").textContent = message;
  el("error").textContent = "";
  desk.querySelectorAll("[aria-invalid]").forEach((invalidField) => {
    invalidField.removeAttribute("aria-invalid");
    invalidField.removeAttribute("aria-describedby");
  });
  let failed = false;
  try {
    await action();
  } catch (err) {
    failed = true;
    const known = lookup("error." + (err instanceof Error ? err.message : ""));
    // An unlisted failure is a defect or an unexpected reply. Keep its cause visible.
    if (known === undefined) console.error(err);
    el("error").textContent = known ?? (fallback ? t(`error.${fallback}`) : t("error.fallback"));
  } finally {
    setBusy(false);
    desk.removeAttribute("aria-busy");
    el("progress").textContent = "";
    const focusIndex = page()?.focusIndex;
    if (failed) {
      const target = desk.querySelector<HTMLElement>("[aria-invalid]") || el("error");
      target.focus({ preventScroll: true });
      target.scrollIntoView({ block: "center" });
    } else if (previousPage !== page() && focusIndex !== undefined) {
      // The selection cannot take focus until the busy state releases the inputs.
      const box = el("race-" + focusIndex);
      box.querySelector<HTMLInputElement>("input:checked")?.focus({ preventScroll: true });
      box.scrollIntoView({ block: "center" });
    } else if (
      active instanceof HTMLElement &&
      active.isConnected &&
      document.activeElement === document.body
    )
      active.focus({ preventScroll: true });
  }
}
function Do(props: {
  action: Action;
  children: JSX.Element;
  progress?: string;
  fallback?: Fallback;
  kind?: "primary" | "secondary" | "text";
  label?: string;
  unsaved?: boolean;
}) {
  const kind = props.kind ?? "primary";
  return (
    <Button
      disabled={busy()}
      class={kind}
      variant={kind === "primary" ? "default" : kind === "text" ? "link" : "outline"}
      data-unsaved={props.unsaved || undefined}
      aria-label={props.label}
      onClick={() => void run(props.progress ?? "", props.action, props.fallback)}
    >
      {props.children}
    </Button>
  );
}
function Field(props: {
  id: string;
  label: string;
  password?: "new-password" | "current-password";
  onEnter?: () => void;
}) {
  return (
    <>
      <label for={props.id}>{props.label}</label>
      <Input
        id={props.id}
        type={props.password ? "password" : "file"}
        autocomplete={props.password || "off"}
        disabled={busy()}
        onKeyDown={(ev) => enter(ev, props.onEnter)}
      />
    </>
  );
}
function enter(ev: KeyboardEvent, action?: () => void) {
  if (action && ev.key === "Enter" && !ev.shiftKey && !ev.isComposing) {
    ev.preventDefault();
    action();
  }
}
const codeValue = (s: string) => s.replace(/[\s-]+/g, "").toLowerCase();
function PinField(props: { onEnter?: () => void }) {
  const [value, setValue] = createSignal(fingerprint);
  let input: HTMLTextAreaElement | undefined, file: HTMLInputElement | undefined;
  async function importCode() {
    const f = file?.files?.[0];
    if (!f || !input) return;
    if (f.size > 512) invalid(input, "bad-code");
    const text = codeValue(await f.text());
    if (!/^[a-f0-9]{64}$/.test(text)) invalid(input, "bad-code");
    setValue(text);
  }
  return (
    <>
      <label for="pin">{t("code.label")}</label>
      <textarea
        id="pin"
        ref={(node) => {
          input = node;
        }}
        rows={2}
        spellcheck={false}
        autocapitalize="off"
        autocomplete="off"
        disabled={busy()}
        placeholder={t("code.placeholder")}
        value={value()}
        onInput={(ev) => setValue(ev.currentTarget.value)}
        onKeyDown={(ev) => enter(ev, props.onEnter)}
      />
      <div class="code-tools">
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
          onChange={() => void run(t("code.reading"), importCode, "bad-code")}
        />
        <output aria-live="off">{t("code.length", { count: codeValue(value()).length })}</output>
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
  const input = field("pin", HTMLTextAreaElement),
    code = codeValue(input.value);
  if (!/^[a-f0-9]{64}$/.test(code)) invalid(input, "bad-code");
  return code;
}
async function load(id: string, reason: string): Promise<unknown> {
  const input = field(id, HTMLInputElement),
    f = input.files?.[0];
  if (!f || f.size > 16384) invalid(input, reason);
  try {
    return JSON.parse(await f.text());
  } catch (cause) {
    // The file is not JSON, or the browser could no longer read it.
    if (cause instanceof SyntaxError || cause instanceof DOMException)
      invalid(input, reason, cause);
    throw cause;
  }
}
const pendingArchive = Symbol("pending-archive");
/** Resolves to the JSON reply, or `pendingArchive` while an archive copy is outstanding. */
async function request(path: string, data?: unknown): Promise<unknown> {
  const task = new AbortController();
  const timeout = setTimeout(() => task.abort(), 60000);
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
  }
  const reply = typeof value === "object" && value !== null ? value : {};
  if (response.status === 202) {
    if ((path === "/cast" || path === "/status") && "state" in reply && reply.state === "pending")
      return pendingArchive;
    throw Error(path === "/cast" ? "retry" : "invalid-status");
  }
  if (!response.ok)
    throw Error("error" in reply && typeof reply.error === "string" ? reply.error : "");
  return value;
}
function save(name: string, content: unknown) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([JSON.stringify(content)], { type: "application/json" }));
  a.download = name + ".json";
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 30000);
}
const saveReceipt = (r: Receipt) => save("safevote-receipt", r);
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

const findElection = () => run(t("code.checking"), find, "election-pin-mismatch");
function start() {
  clear();
  ticket = undefined;
  setPage({
    tab: "vote",
    title: t("start.title"),
    description: t("start.description"),
    home: true,
    body: () =>
      offline ? (
        <>
          <p class="notice">{t("start.offline")}</p>
          <div class="actions">
            <Do action={verify}>{t("start.checkRecord")}</Do>
          </div>
        </>
      ) : (
        <>
          <PinField onEnter={() => void findElection()} />
          <div class="actions">
            <Do progress={t("code.checking")} action={find} fallback="election-pin-mismatch">
              {t("start.find")}
            </Do>
          </div>
          <PinHelp />
        </>
      ),
  });
}
async function find() {
  const expected = pin();
  const reply = await request("/election");
  const [provided, cfg] = list(reply) ? reply : [];
  if (provided !== expected) invalid(el("pin"), "election-pin-mismatch");
  e = await B.election(expected, cfg);
  fingerprint = expected;
  await unlock();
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
async function unlock(notice = "") {
  clear();
  let saved = false;
  if (vaultAvailable()) {
    try {
      saved = await V.has(e.pin);
    } catch (cause) {
      // The voter can continue with the key file, so say so instead of stopping.
      console.warn(cause);
      notice = t("unlock.savedCheckFailed");
    }
  }

  setPage({
    tab: "vote",
    title: e.title,
    step: t("unlock.step"),
    guide: true,
    description: t("unlock.description", {
      start: new Date(e.start * 1000),
      stop: new Date(e.stop * 1000),
    }),
    body: () => <Unlock saved={saved} notice={notice} />,
  });
}
async function useSaved() {
  const opened = await V.unlock(e.pin);
  credential = opened;
  if (await checkReturn(opened)) await resume();
}
function Unlock(props: { saved: boolean; notice: string }) {
  async function openFile() {
    const file = await load("key", "key-file");
    if (!list(file) || file[0] !== "sv-key-1") invalid(el("key"), "key-file");
    const pass = field("pass", HTMLInputElement);
    if (!pass.value) invalid(pass, "short-pass");
    const phrase = pass.value;
    pass.value = "";
    let opened: Credential;
    try {
      opened = await B.unlock(file, phrase);
    } catch (cause) {
      // A wrong passphrase and a damaged file both fail to unwrap the key.
      invalid(pass, "bad-key", cause);
    }
    credential = opened;
    if (!(await checkReturn(opened))) return;
    if (vaultAvailable() && !props.saved && !readPending(opened.voter)) offerPasskey(file, phrase);
    else await resume();
  }
  async function remove() {
    if (!confirm(t("unlock.confirmRemove"))) return;
    await V.forget(e.pin);
    await unlock(t("unlock.removed"));
  }
  const FileAccess = () => (
    <>
      <Field id="key" label={t("unlock.keyFile")} />
      <Field
        id="pass"
        label={t("unlock.passphrase")}
        password="current-password"
        onEnter={() => void run(t("unlock.checking"), openFile, "bad-key")}
      />
      <div class="actions">
        <Do progress={t("unlock.checking")} fallback="bad-key" action={openFile}>
          {t("unlock.open")}
        </Do>
      </div>
    </>
  );
  return (
    <>
      <Show when={props.notice}>
        <p class="notice">{props.notice}</p>
      </Show>
      {props.saved ? (
        <>
          <p class="help">{t("unlock.passkeyHelp")}</p>
          <div class="actions">
            <Do
              progress={t("unlock.waitingPasskey")}
              fallback="passkey-unavailable"
              action={useSaved}
            >
              {t("unlock.usePasskey")}
            </Do>
          </div>
          <details>
            <summary>{t("unlock.useFile")}</summary>
            <FileAccess />
          </details>
          <details>
            <summary>{t("unlock.manage")}</summary>
            <p>{t("unlock.manageHelp")}</p>
            <div class="actions">
              <Do
                kind="secondary"
                progress={t("unlock.removing")}
                fallback="passkey-unavailable"
                action={remove}
              >
                {t("unlock.remove")}
              </Do>
            </div>
          </details>
        </>
      ) : (
        <>
          <Show when={vaultAvailable()}>
            <p class="help">{t("unlock.firstTime")}</p>
          </Show>
          <FileAccess />
          <details>
            <summary>{t("unlock.noKey.summary")}</summary>
            <p>{t("unlock.noKey.help")}</p>
          </details>
        </>
      )}
      <div class="actions">
        <Do
          kind="text"
          action={() => {
            fingerprint = "";
            start();
          }}
        >
          {t("unlock.differentCode")}
        </Do>
      </div>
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
async function checkReturn(access: Credential) {
  const last = await request("/status", await B.statusRequest(e, access));
  ticket = undefined;
  revision = 1;
  if (last === pendingArchive) {
    await resume("", true);
    return false;
  }
  if (last) await confirmStatus(access.voter, last);
  return true;
}

function pendingElsewhere(access: Credential) {
  clear();
  async function check() {
    const last = await request("/status", await B.statusRequest(e, access));
    if (last === pendingArchive) return pendingElsewhere(access);
    if (!last) throw Error("invalid-status");
    await confirmStatus(access.voter, last);
    receiptPage(held(ticket, "receipt"), false);
  }
  setPage({
    tab: "vote",
    title: t("pending.title"),
    step: t("pending.step"),
    description: t("pending.elsewhere.description"),
    body: () => (
      <>
        <p class="notice">{t("pending.elsewhere.notice")}</p>
        <div class="actions">
          <Do action={check} progress={t("pending.checking")}>
            {t("pending.checkAgain")}
          </Do>
        </div>
      </>
    ),
  });
}
function offerPasskey(file: unknown[], phrase: string) {
  async function saveKey() {
    await V.save(e.pin, e.title, file, phrase);
    await resume(t("passkey.saved"));
  }
  setPage({
    tab: "vote",
    title: t("passkey.title"),
    step: t("passkey.step"),
    description: t("passkey.description"),
    body: () => (
      <>
        <p class="notice">{t("passkey.notice")}</p>
        <div class="actions">
          <Do progress={t("unlock.waitingPasskey")} action={saveKey} fallback="passkey-unavailable">
            {t("passkey.save")}
          </Do>
          <Do kind="secondary" action={() => resume()}>
            {t("passkey.skip")}
          </Do>
        </div>
      </>
    ),
  });
}
async function resume(notice = "", waiting = false) {
  const access = held(credential, "credential");
  const pending = readPending(access.voter);
  if (pending) {
    let packet: Envelope;
    try {
      const saved: unknown = JSON.parse(pending);
      B.need(isEnvelope(saved));
      B.need(
        saved[0][0] === access.voter &&
          (await W.signed(access.voter, await B.tracker(e, saved[0]), saved[1])),
      );
      packet = saved;
    } catch (cause) {
      throw Error("corrupt-pending", { cause });
    }
    return retry(packet, waiting);
  }
  if (waiting) return pendingElsewhere(access);
  marks = e.contests.map(() => -1);
  mark(notice);
}

function mark(notice = "", focusIndex?: number) {
  draft = undefined;
  const chosen = held(marks, "marks"),
    access = held(credential, "credential");
  async function prepare() {
    const skipped = chosen.indexOf(-1);
    if (skipped >= 0) {
      const race = el("race-" + skipped);
      invalid(race.querySelector("input") ?? race, "missing-choice");
    }
    const prepared = await B.prepare(e, access.voter, revision, chosen);
    draft = prepared;
    await B.checkBody(e, prepared.body);
    review();
  }
  setPage({
    tab: "vote",
    title: e.title,
    step: t("mark.step"),
    focusIndex,
    description: t("mark.description"),
    body: () => (
      <>
        <Show when={notice}>
          <p class="notice">{notice}</p>
        </Show>
        <Show when={ticket} keyed>
          {(previous) => (
            <>
              <p class="warning">{t("mark.replacing")}</p>
              <div class="actions">
                <Do kind="secondary" action={() => saveReceipt(previous)}>
                  {t("mark.savePrevious")}
                </Do>
              </div>
            </>
          )}
        </Show>
        <p class="help">{t("mark.closes", { stop: new Date(e.stop * 1000) })}</p>
        <For each={e.contests}>
          {(race, i) => (
            <fieldset id={"race-" + i()}>
              <legend>{race.name}</legend>
              <For each={race.choices}>
                {(choice, j) => (
                  <label class="choice">
                    <input
                      type="radio"
                      name={"race" + i()}
                      disabled={busy()}
                      checked={chosen[i()] === j()}
                      onChange={() => {
                        chosen[i()] = j();
                      }}
                    />
                    <span>{choice}</span>
                  </label>
                )}
              </For>
            </fieldset>
          )}
        </For>
        <div class="actions">
          <Do progress={t("mark.sealing")} action={prepare}>
            {t("mark.review")}
          </Do>
        </div>
      </>
    ),
  });
}
function review() {
  const chosen = held(marks, "marks"),
    access = held(credential, "credential");
  async function cast() {
    const packet = await B.authorize(e, access, held(draft, "draft").body);
    // Persist the exact authorized bytes before any network send.
    writePending(access.voter, packet);
    retry(packet);
    await send(packet);
  }
  async function challenge() {
    const old = held(draft, "draft");
    draft = undefined;
    try {
      await B.challengeDraft(e, old, chosen);
    } catch (cause) {
      clear();
      setPage({
        tab: "vote",
        title: t("review.challenge.failed.title"),
        description: t("review.challenge.failed.description"),
        body: () => null,
      });
      throw Error("invalid-draft", { cause });
    }
    mark(t("review.challenge.matched"));
  }
  setPage({
    tab: "vote",
    title: t("review.title"),
    description: e.title,
    step: t("review.step"),
    body: () => (
      <>
        <For each={e.contests}>
          {(race, i) => (
            <div class="review-row">
              <p>{race.name}</p>
              <div class="pair">
                <strong>{race.choices[chosen[i()] ?? -1]}</strong>
                <Do
                  kind="text"
                  label={t("review.editContest", { contest: race.name })}
                  action={() => mark("", i())}
                >
                  {t("review.edit")}
                </Do>
              </div>
            </div>
          )}
        </For>
        {revision > 1 ? (
          <p class="warning">{t("review.replaces")}</p>
        ) : (
          <p class="help">{t("review.stillHere")}</p>
        )}
        <div class="actions">
          <Do action={cast} progress={t("review.sending")} fallback="retry">
            {revision > 1 ? t("review.castReplacement") : t("review.cast")}
          </Do>
        </div>
        <details>
          <summary>{t("review.challenge.summary")}</summary>
          <p>{t("review.challenge.help")}</p>
          <div class="actions">
            <Do kind="secondary" action={challenge} progress={t("review.challenge.checking")}>
              {t("review.challenge.action")}
            </Do>
          </div>
        </details>
      </>
    ),
  });
}
function retry(packet: Envelope, waiting = false) {
  clear();
  function forget() {
    if (!confirm(t("retry.confirmForget"))) return;
    removePending(packet[0][0]);
    start();
  }
  setPage({
    tab: "vote",
    title: waiting ? t("pending.title") : t("retry.title"),
    step: t("pending.step"),
    description: waiting ? t("retry.waiting.description") : t("retry.description"),
    body: () => (
      <>
        <Show when={waiting}>
          <p class="notice">{t("retry.waiting.notice")}</p>
        </Show>
        <div class="actions">
          <Do action={() => send(packet)} progress={t("retry.checking")} fallback="retry">
            {t("retry.action")}
          </Do>
          <Show when={!waiting}>
            <Do kind="text" action={forget}>
              {t("retry.forget")}
            </Do>
          </Show>
        </div>
      </>
    ),
  });
}
async function send(packet: Envelope) {
  const id = W.hex(await B.tracker(e, packet[0]));
  let r: unknown;
  try {
    r = await request("/cast", packet);
  } catch (cause) {
    if (cause instanceof Error && cause.message === "connection") throw Error("retry", { cause });
    throw cause;
  }
  if (r === pendingArchive) return retry(packet, true);
  await B.receipt(e, r, id);
  if (!isReceipt(r)) throw Error("invalid-receipt");
  ticket = r;
  let retryLeft = false;
  try {
    removePending(packet[0][0]);
  } catch (cause) {
    // The receipt is valid. Only the stored retry copy could not be removed.
    if (!(cause instanceof Error && cause.message === "local-storage")) throw cause;
    retryLeft = true;
  }
  receiptPage(r, retryLeft);
}

function receiptPage(r: Receipt, retryLeft: boolean) {
  clear();
  setPage({
    tab: "vote",
    title: t("receipt.title"),
    step: t("receipt.step"),
    description: t("receipt.description"),
    body: () => (
      <>
        <Show when={retryLeft}>
          <p class="warning">{t("receipt.retryLeft")}</p>
        </Show>
        <p class="help">
          {t("receipt.accepted", { election: e.title, time: new Date(Number(r[2]) * 1000) })}
        </p>
        <div class="actions">
          <Do action={() => saveReceipt(r)}>{t("receipt.save")}</Do>
        </div>
        <p class="help">{t("receipt.private")}</p>
        <details>
          <summary>{t("receipt.details.summary")}</summary>
          <p>{t("receipt.details.help")}</p>
          <code>{r[3]}</code>
        </details>
        <div class="actions">
          <Do kind="secondary" action={verify}>
            {t("receipt.checkLater")}
          </Do>
          <Do
            kind="text"
            action={() => {
              fingerprint = "";
              start();
            }}
          >
            {t("receipt.finish")}
          </Do>
        </div>
      </>
    ),
  });
}
async function* textChunks(stream: ReadableStream<Uint8Array<ArrayBuffer>>) {
  const reader = stream
    .pipeThrough(new TextDecoderStream("utf-8", { fatal: true, ignoreBOM: true }))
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

async function checkResult() {
  const expected = pin();
  const receiptInput = field("receipt", HTMLInputElement),
    recordInput = field("record", HTMLInputElement);
  const imported = Boolean(receiptInput.files?.length);
  const r = imported ? await load("receipt", "receipt-file") : ticket;
  if (imported && !(list(r) && r.length === 5)) invalid(receiptInput, "receipt-file");
  const file = recordInput.files?.[0];
  if (!file && offline) invalid(recordInput, "record-file");
  let source: ReadableStream<Uint8Array<ArrayBuffer>>;
  if (file) source = file.stream();
  else {
    const res = await fetch("/record", { cache: "no-store" });
    if (!res.ok || !res.body) throw Error("unavailable");
    source = res.body;
  }
  let config: unknown;
  async function* lines() {
    let received = 0;
    for await (const line of C.lines(textChunks(source))) {
      if (config === undefined) {
        const first: unknown = JSON.parse(line);
        if (list(first)) config = first[1];
      }
      if (line.startsWith('["cast",') && ++received % 25 === 0)
        el("progress").textContent = t("verify.progress", { count: received });
      yield line;
    }
  }
  const result = await C.recount(expected, lines(), r);
  const ballot = await B.election(expected, config);
  fingerprint = expected;
  ticket = isReceipt(r) ? r : undefined;
  showResult(result, ballot, !!file);
}
function verify() {
  clear();
  setPage({
    tab: "verify",
    title: t("verify.title"),
    description: t("verify.description"),
    body: () => (
      <>
        <Show when={offline}>
          <p class="notice">{t("verify.offline")}</p>
        </Show>
        <PinField />
        <Show when={ticket}>
          <p class="notice">{t("verify.selected")}</p>
          <div class="actions">
            <Do
              kind="text"
              action={() => {
                fingerprint = field("pin", HTMLTextAreaElement).value;
                ticket = undefined;
                verify();
              }}
            >
              {t("verify.clear")}
            </Do>
          </div>
        </Show>
        <Field
          id="receipt"
          label={ticket ? t("verify.receipt.different") : t("verify.receipt.optional")}
        />
        <Field
          id="record"
          label={offline ? t("verify.record.required") : t("verify.record.optional")}
        />
        <p class="help">
          {offline ? t("verify.record.offlineHelp") : t("verify.record.onlineHelp")}
        </p>
        <div class="actions">
          <Do action={checkResult} progress={t("verify.checking")} fallback="record">
            {t("verify.action")}
          </Do>
        </div>
        <PinHelp />
      </>
    ),
  });
}
function showResult(result: Result, ballot: Election, fromFile: boolean) {
  const outcome = held(
    outcomes.find((status) => status === result.receipt),
    "outcome",
  );
  const problem = outcome === "outside-close" || outcome === "slot-conflict";
  let offset = 0;
  const rows = ballot.contests.map((race) => ({
    name: race.name,
    choices: race.choices.map((name) => ({
      name,
      total: held(result.totals[offset++], "total"),
    })),
  }));
  setPage({
    tab: "verify",
    title: t(`result.${outcome}.title`),
    description: t(`result.${outcome}.description`),
    body: () => (
      <>
        <Show when={problem}>
          <p class="warning">{t("result.problem")}</p>
          <Show when={ticket} keyed>
            {(disputed) => (
              <div class="actions">
                <Do kind="secondary" action={() => saveReceipt(disputed)}>
                  {t("result.saveReceipt")}
                </Do>
              </div>
            )}
          </Show>
        </Show>
        <h2>{ballot.title}</h2>
        <p class="small">
          {t("result.turnout", {
            voters: t("result.voters", { count: result.turnout }),
            ballots: t("result.ballots", { count: result.admissions }),
          })}
        </p>
        <For each={rows}>
          {(race) => (
            <>
              <h2>{race.name}</h2>
              <For each={race.choices}>
                {(choice) => (
                  <div class="summary">
                    <span>{choice.name}</span>
                    <strong>{choice.total}</strong>
                  </div>
                )}
              </For>
            </>
          )}
        </For>
        <Show when={!fromFile && !offline}>
          <div class="actions">
            <a download="safevote-record.ndjson" href="/record">
              {t("result.download")}
            </a>
          </div>
        </Show>
        <details>
          <summary>{t("result.checked.summary")}</summary>
          <p>{t("result.checked.help")}</p>
          <p>{t("result.checked.compare")}</p>
          <code>{result.close}</code>
        </details>
        <div class="actions">
          <Do
            kind="secondary"
            action={() => {
              ticket = undefined;
              verify();
            }}
          >
            {t("result.another")}
          </Do>
        </div>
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
    if (p.value.length < 12) invalid(p, "passphrase-too-short");
    if (p.value !== repeat.value) invalid(repeat, "different-passphrases");
    const file = await B.register(p.value);
    p.value = repeat.value = "";
    setPage({
      tab: "enroll",
      title: t("backup.title"),
      description: t("backup.description"),
      body: () => <Backups file={file} />,
    });
  }
  setPage({
    tab: "enroll",
    title: t("enroll.title"),
    description: t("enroll.description"),
    body: () => (
      <>
        <Show when={organizer()}>
          {(url) => (
            <p class="notice">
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
            </p>
          )}
        </Show>
        <Field id="newpass" label={t("enroll.newPassphrase")} password="new-password" />
        <p class="help">{t("enroll.passphraseHelp")}</p>
        <Field
          id="repeat"
          label={t("enroll.confirmPassphrase")}
          password="new-password"
          onEnter={() => void run(t("enroll.creating"), createKey)}
        />
        <div class="actions">
          <Do action={createKey} progress={t("enroll.creating")}>
            {t("enroll.create")}
          </Do>
        </div>
        <details>
          <summary>{t("enroll.existing.summary")}</summary>
          <p>{t("enroll.existing.help")}</p>
        </details>
      </>
    ),
  });
}
function Backups(props: { file: CredentialFile }) {
  const [privateSaved, setPrivateSaved] = createSignal(false),
    [publicSaved, setPublicSaved] = createSignal(false);
  return (
    <>
      <h2>{t("backup.private.title")}</h2>
      <p>{t("backup.private.help")}</p>
      <div class="actions">
        <Do
          unsaved={!privateSaved()}
          action={() => {
            save("safevote-key", props.file);
            setPrivateSaved(true);
          }}
        >
          {t("backup.private.save")}
        </Do>
      </div>
      <h2>{t("backup.public.title")}</h2>
      <p>{t("backup.public.help")}</p>
      <div class="actions">
        <Do
          kind="secondary"
          unsaved={!publicSaved()}
          action={() => {
            save("safevote-public", props.file[1]);
            setPublicSaved(true);
          }}
        >
          {t("backup.public.save")}
        </Do>
      </div>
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
render(Desk, desk);
function navigate(action: () => void) {
  if (busy()) return;
  if (desk.querySelector("[data-unsaved]") && !confirm(t("leave.unsavedFiles"))) return;
  if (marks?.some((m) => m >= 0) && !confirm(t("leave.ballot"))) return;
  action();
}
const linkedCode = () => {
  const code = new URLSearchParams(location.hash.slice(1)).get("pin");
  return code && /^[a-f0-9]{64}$/i.test(code) ? code : undefined;
};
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
el("vote").addEventListener("click", () => navigate(start));
el("verify").addEventListener("click", () => navigate(verify));
el("enroll").addEventListener("click", () => navigate(enroll));
if (offline) verify();
else {
  const code = linkedCode();
  if (code) fingerprint = code.toLowerCase();
  start();
  if (fingerprint) void run(t("code.checkingLink"), find, "election-pin-mismatch");
  // A trusted notice can also target an already open home screen.
  window.addEventListener("hashchange", () => {
    const link = linkedCode();
    if (busy() || el("intro").hidden || !link) return;
    const input = field("pin", HTMLTextAreaElement);
    input.value = link;
    input.dispatchEvent(new Event("input", { bubbles: true }));
    void run(t("code.checkingLink"), find, "election-pin-mismatch");
  });
  void findOrganizer();
}
