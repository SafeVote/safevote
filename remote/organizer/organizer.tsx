// This screen accepts labels as text, keeps invitations out of URL queries and
// sends only the public voting key and proof of possession to the registrar.
import { createSignal, For, Show, type Component, type JSX } from "solid-js";
import { Dynamic, render } from "solid-js/web";
import { Button } from "../../ui/components/button.tsx";
import { Input } from "../../ui/components/input.tsx";
import { Panel } from "../../ui/components/card.tsx";
import { i18n } from "../../ui/i18n/organizer.ts";
import type { Credential, CredentialFile } from "../protocol.ts";

const B = SafeVoteBox,
  W = SafeVoteWeb;
const { t, lookup } = i18n;

type Manifest = { title: string; start: number; stop: number; contests: [string, string[]][] };
type Session = { name: string | null; google: boolean; boundOnly: boolean };
type Invitation = { token: string; bound: boolean; expires: number };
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
/** A field mounted by Solid. `set` is its `ref`. Reading before mount is a bug. */
function mounted<T extends HTMLElement>() {
  let element: T | undefined;
  return {
    set: (node: T) => {
      element = node;
    },
    get el(): T {
      if (!element) throw Error("unmounted-field");
      return element;
    },
  };
}
const when = (seconds: number) => new Date(seconds * 1000);
const registration = location.pathname === "/register";
const fragment = new URLSearchParams(location.hash.slice(1));
const bound = fragment.has("member"),
  token = fragment.get(bound ? "member" : "join");
const enrollment = bound ? "/manage/join/" : "/join/";
if (registration || token)
  byId("area").textContent = token ? t("area.enrollment") : t("area.registration");
if (location.hash) history.replaceState(null, "", location.pathname);
window.addEventListener("hashchange", () => {
  if (/^#(member|join)=/.test(location.hash)) location.reload();
});
const [busy, setBusy] = createSignal(false);
const [progress, setProgress] = createSignal("");
const [notice, setNotice] = createSignal("");
const [session, setSession] = createSignal<Session>();
const [screen, setScreen] = createSignal<Component>(() => null);
function navigate(next: Component) {
  setScreen(() => next);
  requestAnimationFrame(() => {
    const heading = byId("screen").querySelector("h1");
    if (heading) {
      heading.tabIndex = -1;
      heading.focus();
    }
    scrollTo(0, 0);
  });
}
async function task(fn: Action, message = "") {
  if (busy()) return;
  setBusy(true);
  setNotice("");
  setProgress(message);
  try {
    await fn();
  } catch (error) {
    // Every failure is shown. Known codes get their own advice.
    const err = error instanceof Error ? error : Error();
    const reason = err.name === "NotAllowedError" ? "cancelled" : err.message;
    setNotice(lookup("error." + reason) ?? t("error.fallback"));
    byId("notice").focus();
  } finally {
    setBusy(false);
    setProgress("");
  }
}
function Act(props: {
  run: Action;
  children: JSX.Element;
  tone?: "link" | "secondary" | "danger";
  size?: "sm";
  progress?: string;
}) {
  return (
    <Button
      type="button"
      variant={props.tone === "secondary" ? "outline" : (props.tone ?? "default")}
      size={props.size ?? "default"}
      class={props.tone ?? ""}
      disabled={busy()}
      onClick={() => void task(props.run, props.progress)}
    >
      {props.children}
    </Button>
  );
}
function download(name: string, value: unknown) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([JSON.stringify(value)], { type: "application/json" }));
  a.download = name + ".json";
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 30000);
}
async function upload(field: HTMLInputElement): Promise<unknown> {
  const file = field.files?.[0];
  if (!file || file.size > 1048576) throw Error("invalid-file");
  let parsed: unknown;
  try {
    parsed = JSON.parse(await file.text());
  } catch (cause) {
    // An unreadable file or malformed JSON.
    throw Error("invalid-file", { cause });
  }
  return parsed;
}
async function failure(res: Response): Promise<string> {
  let data: unknown;
  try {
    data = await res.json();
  } catch (error) {
    // A proxy or crash can answer without a JSON body.
    if (error instanceof SyntaxError) return "failed";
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
  const res = await fetch(path, init);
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
/**
 * A password manager can answer a passkey request with an object of its own,
 * so ask for the one member used here and not for the browser’s class.
 */
const serializable = (credential: object): credential is { toJSON: () => unknown } =>
  "toJSON" in credential && typeof credential.toJSON === "function";
async function passkey(create: boolean) {
  const PK = globalThis.PublicKeyCredential;
  if (!PK?.parseCreationOptionsFromJSON || !PK?.parseRequestOptionsFromJSON || !PK.prototype.toJSON)
    throw Error("no-passkeys");
  const prefix = "/manage/auth/passkey/";
  const credential = create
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
  if (credential === null) throw Error("cancelled");
  if (!serializable(credential)) throw Error("no-passkeys");
  const serialized: unknown = credential.toJSON();
  if (!isFields(serialized)) throw Error("no-passkeys");
  const { clientExtensionResults: _, ...proof } = serialized;
  await post(
    prefix + (create ? "verify-registration" : "verify-authentication"),
    create ? { response: proof, createSession: true } : { response: proof },
  );
  if (bound && token) return join();
  await home();
}
async function googleSignIn() {
  const response = await api("/manage/auth/sign-in/social", isRedirect, {
    provider: "google",
    callbackURL: location.origin + location.pathname,
  });
  const url = new URL(response.url);
  if (url.origin !== "https://accounts.google.com") throw Error("invalid-redirect");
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
        <p class="eyebrow">
          {registration ? t("welcome.voter.eyebrow") : t("welcome.organizer.eyebrow")}
        </p>
        <h1>{registration ? t("welcome.voter.title") : t("welcome.organizer.title")}</h1>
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
        <div class="stack">
          <Act run={() => passkey(true)}>{t("welcome.createAccount")}</Act>
          <Act tone="secondary" run={() => passkey(false)}>
            {t("welcome.signIn")}
          </Act>
          <Show when={session()?.google}>
            <Act tone="secondary" run={googleSignIn}>
              {t("welcome.google")}
            </Act>
          </Show>
        </div>
        <p class="muted">{t("welcome.recovery")}</p>
      </Panel>
    </div>
  );
}
async function home() {
  const active = await api("/manage/session", isSession);
  setSession(active);
  if (!active.name) return navigate(Welcome);
  if (registration) return myCode();
  await elections();
}
async function myCode() {
  const { reference } = await api("/manage/reference", isReference);
  navigate(() => <AccountCode reference={reference} />);
}
function AccountCode(props: { reference: string }) {
  const [copied, setCopied] = createSignal(false);
  return (
    <div class="narrow">
      <Show when={!registration}>
        <Act tone="link" run={elections}>
          {t("nav.allElections")}
        </Act>
      </Show>
      <h1>{t("code.title")}</h1>
      <p>{session()?.boundOnly ? t("code.share.issuer") : t("code.share.organizer")}</p>
      <Panel class="panel">
        <code>{props.reference}</code>
        <Act
          run={async () => {
            await navigator.clipboard.writeText(props.reference);
            setCopied(true);
          }}
        >
          {copied() ? t("code.copied") : t("code.copy")}
        </Act>
        <p class="muted">{t("code.note")}</p>
      </Panel>
    </div>
  );
}
function Badge(props: { election: Summary }) {
  return (
    <span class={props.election.state === "frozen" ? "status" : "status invited"}>
      {props.election.state === "frozen" ? t("state.frozen") : t("state.draft")}
    </span>
  );
}
async function elections() {
  const list = await api("/manage/elections", isSummaries);
  navigate(() => <ElectionList list={list} />);
}
function ElectionList(props: { list: Summary[] }) {
  return (
    <>
      <div class="strip">
        <h1>{t("list.title")}</h1>
        <Show when={props.list.length}>
          <Act run={() => navigate(Editor)}>{t("list.new")}</Act>
        </Show>
      </div>
      <Panel class={props.list.length ? "panel" : "panel empty py-14"}>
        <Show when={!props.list.length}>
          <h2>{t("list.empty.title")}</h2>
          <p>{t("list.empty.body")}</p>
          <Act run={() => navigate(Editor)}>{t("list.create")}</Act>
        </Show>
        <For each={props.list}>
          {(e) => (
            <div class="seat">
              <div>
                <strong>{e.title}</strong>
                <p class="muted">
                  {t("list.row.summary", { start: when(e.start), enrolled: e.counts.enrolled })}
                </p>
              </div>
              <Badge election={e} />
              <Act tone="secondary" run={() => view(e.id)}>
                {t("list.row.open")}
              </Act>
            </div>
          )}
        </For>
      </Panel>
    </>
  );
}
function Description(props: { data: Manifest }) {
  return (
    <>
      <p>{t("ballot.opens", { when: when(props.data.start) })}</p>
      <p>{t("ballot.closes", { when: when(props.data.stop) })}</p>
      <For each={props.data.contests}>
        {([question, choices]) => (
          <>
            <h3>{question}</h3>
            <ul>
              <For each={[...choices, t("ballot.blank")]}>{(choice) => <li>{choice}</li>}</For>
            </ul>
          </>
        )}
      </For>
    </>
  );
}
function localTime(days: number) {
  const now = new Date(Date.now() + days * 86400000);
  return new Date(+now - now.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
}
const question = () => ({ name: "", choices: "" });
function Editor() {
  const [questions, setQuestions] = createSignal([question()]);
  const [review, setReview] = createSignal<Manifest>();
  const title = mounted<HTMLInputElement>(),
    start = mounted<HTMLInputElement>(),
    stop = mounted<HTMLInputElement>();
  function preview() {
    const data: Manifest = {
      title: title.el.value.trim(),
      start: Date.parse(start.el.value) / 1000,
      stop: Date.parse(stop.el.value) / 1000,
      contests: questions().map(({ name, choices }) => [
        name.trim(),
        choices
          .split("\n")
          .map((s) => s.trim())
          .filter(Boolean),
      ]),
    };
    if (!data.title) throw Error("invalid-title");
    if (!(data.start > Date.now() / 1000 && data.stop > data.start)) throw Error("invalid-window");
    if (data.contests.some(([name, options]) => !name || options.length < 2))
      throw Error("invalid-contests");
    setReview(data);
    byId("preview").focus();
  }
  return (
    <div class="narrow">
      <Act tone="link" run={elections}>
        {t("nav.backToElections")}
      </Act>
      <h1>{t("editor.title")}</h1>
      <p>{t("editor.lead")}</p>
      <Panel class="panel" hidden={!!review()}>
        <label>
          {t("editor.name.label")}
          <Input ref={title.set} autocomplete="off" placeholder={t("editor.name.placeholder")} />
        </label>
        <div class="dates">
          <label>
            {t("editor.opens.label")}
            <Input type="datetime-local" ref={start.set} value={localTime(3)} />
          </label>
          <label>
            {t("editor.closes.label")}
            <Input type="datetime-local" ref={stop.set} value={localTime(4)} />
          </label>
        </div>
        <p class="muted">
          {t("editor.timeZone", { zone: Intl.DateTimeFormat().resolvedOptions().timeZone })}
        </p>
        <For each={questions()}>
          {(q, index) => (
            <fieldset>
              <legend>{t("editor.question.legend")}</legend>
              <label>
                {t("editor.question.label")}
                <Input
                  placeholder={t("editor.question.placeholder")}
                  autocomplete="off"
                  onInput={(event) => (q.name = event.currentTarget.value)}
                />
              </label>
              <label>
                {t("editor.choices.label")}
                <textarea
                  rows={3}
                  placeholder={t("editor.choices.placeholder")}
                  onInput={(event) => (q.choices = event.currentTarget.value)}
                />
              </label>
              <Show when={index() > 0}>
                <Act
                  tone="link"
                  run={() => setQuestions((old) => old.filter((item) => item !== q))}
                >
                  {t("editor.question.remove")}
                </Act>
              </Show>
            </fieldset>
          )}
        </For>
        <p class="muted">{t("editor.blankNote")}</p>
        <Act
          tone="link"
          run={() => {
            if (questions().length >= 16) throw Error("invalid-contests");
            setQuestions((old) => [...old, question()]);
            document.querySelector<HTMLInputElement>("fieldset:last-of-type input")?.focus();
          }}
        >
          {t("editor.question.add")}
        </Act>
        <div class="actions">
          <Act run={preview}>{t("editor.review")}</Act>
        </div>
      </Panel>
      <Show when={review()} keyed>
        {(data) => (
          <Panel class="panel">
            <h2 id="preview" tabindex="-1">
              {data.title}
            </h2>
            <Description data={data} />
            <p>{t("editor.fixedNote")}</p>
            <div class="actions">
              <Act run={async () => detail(await api("/manage/create", isElection, data))}>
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
            </div>
          </Panel>
        )}
      </Show>
    </div>
  );
}

async function view(id: string, link?: Invitation) {
  detail(await api("/manage/view", isElection, { id }), link);
}
function detail(e: Election, link?: Invitation) {
  navigate(() => <ElectionDetail data={e} link={link} />);
}
function InviteBox(props: { link: Invitation }) {
  const link = mounted<HTMLTextAreaElement>();
  const [copy, setCopy] = createSignal<"ready" | "copied" | "manual">("ready");
  const expires = () => ({ expires: when(props.link.expires) });
  return (
    <div class="box">
      <h2>{t("invite.ready.title")}</h2>
      <p>
        {props.link.bound ? t("invite.ready.bound", expires()) : t("invite.ready.open", expires())}
      </p>
      <label>
        {t("invite.link.label")}
        <textarea
          readOnly
          ref={link.set}
          value={location.origin + (props.link.bound ? "/#member=" : "/#join=") + props.link.token}
        />
      </label>
      <Act
        tone="secondary"
        run={async () => {
          try {
            await navigator.clipboard.writeText(link.el.value);
            setCopy("copied");
          } catch (error) {
            // Clipboard access was refused or is absent on this origin. Offer manual copying.
            if (!(error instanceof DOMException || error instanceof TypeError)) throw error;
            link.el.select();
            setCopy("manual");
          }
        }}
      >
        {copy() === "copied"
          ? t("invite.link.copied")
          : copy() === "manual"
            ? t("invite.link.manual")
            : t("invite.link.copy")}
      </Act>
      <p class="muted">{t("invite.link.once")}</p>
    </div>
  );
}
function PracticeInvite(props: { id: string }) {
  const label = mounted<HTMLInputElement>(),
    code = mounted<HTMLInputElement>();
  const [copied, setCopied] = createSignal(false),
    [manual, setManual] = createSignal(false);
  const registrationURL = location.origin + "/register";
  return (
    <>
      <label>
        {t("invite.label.label")}
        <Input ref={label.set} autocomplete="off" placeholder={t("invite.label.placeholder")} />
      </label>
      <p class="muted">{t("invite.label.help")}</p>
      <label>
        {t("invite.code.label")}
        <Input ref={code.set} autocomplete="off" />
      </label>
      <p class="muted">{t("invite.code.help")}</p>
      <Act
        tone="link"
        run={async () => {
          try {
            await navigator.clipboard.writeText(registrationURL);
            setCopied(true);
          } catch (error) {
            // Clipboard access was refused or is absent on this origin. Show the link instead.
            if (!(error instanceof DOMException || error instanceof TypeError)) throw error;
            setManual(true);
          }
        }}
      >
        {copied() ? t("invite.signUp.copied") : t("invite.signUp.copy")}
      </Act>
      <Show when={manual()}>
        <code>{registrationURL}</code>
      </Show>
      <div class="actions">
        <Act
          run={async () =>
            view(
              props.id,
              await api("/manage/invite", isInvitation, {
                id: props.id,
                label: label.el.value,
                reference: code.el.value.trim(),
              }),
            )
          }
        >
          {t("invite.create")}
        </Act>
        <Act tone="secondary" run={() => view(props.id)}>
          {t("invite.refresh")}
        </Act>
      </div>
    </>
  );
}
function SignedInvite(props: { id: string; roster: Roster }) {
  const file = mounted<HTMLInputElement>();
  const id = props.id;
  return (
    <>
      <h3>{t("roster.scope", { district: props.roster.district, style: props.roster.style })}</h3>
      <Show
        when={props.roster.digest}
        fallback={
          <>
            <p>{t("roster.request.body")}</p>
            <div class="actions">
              <Act
                tone="secondary"
                run={async () =>
                  download(
                    "safevote-request",
                    await fetchDocument("/manage/roster-request", { id }),
                  )
                }
              >
                {t("roster.request.download")}
              </Act>
            </div>
            <p class="muted">
              {t("roster.request.register", { url: location.origin + "/register" })}
            </p>
            <label>
              {t("roster.file.label")}
              <Input type="file" accept=".json,application/json" ref={file.set} />
            </label>
            <p class="muted">{t("roster.file.help")}</p>
            <div class="actions">
              <Act
                run={async () =>
                  detail(
                    await api("/manage/import-roster", isElection, {
                      id,
                      signed: await upload(file.el),
                    }),
                  )
                }
              >
                {t("roster.import")}
              </Act>
            </div>
          </>
        }
      >
        <p>{t("roster.verified")}</p>
        <div class="actions">
          <Act tone="secondary" run={() => view(id)}>
            {t("invite.refresh")}
          </Act>
        </div>
        <Show when={props.roster.missing.length}>
          <h3>{t("roster.missing.title")}</h3>
          <For each={props.roster.missing}>
            {(label) => (
              <div class="seat">
                <strong class="font-mono text-sm">{label}</strong>
                <Act
                  run={async () =>
                    view(id, await api("/manage/invite", isInvitation, { id, label }))
                  }
                >
                  {t("invite.create")}
                </Act>
              </div>
            )}
          </For>
        </Show>
      </Show>
    </>
  );
}
function SeatRow(props: { id: string; seat: Seat; editable: boolean; signed: boolean }) {
  const { seat, id } = props,
    pending = seat.status === "invited";
  const transition = { id, seatId: seat.id };
  return (
    <div class="seat">
      <div>
        <strong>{seat.label}</strong>
      </div>
      <span class={"status " + seat.status}>
        {pending
          ? (seat.expires ?? 0) < Date.now() / 1000
            ? t("seat.expired")
            : t("seat.waiting")
          : seat.status === "enrolled"
            ? t("seat.enrolled")
            : t("seat.withdrawn")}
      </span>
      <Show when={props.editable && seat.status !== "withdrawn"}>
        <div class="actions">
          <Show when={pending}>
            <Act
              tone="secondary"
              size="sm"
              run={async () => {
                if (confirm(t("seat.reissue.confirm")))
                  await view(id, await api("/manage/reissue", isInvitation, transition));
              }}
            >
              {t("seat.reissue")}
            </Act>
          </Show>
          <Act
            tone="danger"
            size="sm"
            run={async () => {
              const message = props.signed
                ? t("seat.withdraw.confirm.signed", { label: seat.label })
                : t("seat.withdraw.confirm.open", { label: seat.label });
              if (confirm(message)) detail(await api("/manage/withdraw", isElection, transition));
            }}
          >
            {t("seat.withdraw")}
          </Act>
        </div>
      </Show>
    </div>
  );
}
function ElectionDetail(props: { data: Election; link: Invitation | undefined }) {
  const e = props.data,
    id = e.id;
  const editable = e.state === "draft" && e.start > Date.now() / 1000;
  const ready = !e.counts.invited && e.counts.enrolled > 0 && !e.roster?.missing.length;
  const advice = () => {
    if (e.roster)
      return ready ? t("detail.before.signed.ready") : t("detail.before.signed.waiting");
    if (e.counts.invited) return t("detail.before.invited");
    return ready ? t("detail.before.ready") : t("detail.before.empty");
  };
  return (
    <>
      <Act tone="link" run={elections}>
        {t("nav.allElections")}
      </Act>
      <div class="strip">
        <h1>{e.title}</h1>
        <Badge election={e} />
      </div>
      <div class="board">
        <Panel class="panel">
          <h2>{t("detail.voters.title")}</h2>
          <div class="summary">
            <div>
              <strong>{e.counts.enrolled}</strong>
              <span>{t("seat.enrolled")}</span>
            </div>
            <div>
              <strong>{e.counts.invited}</strong>
              <span>{t("seat.waiting")}</span>
            </div>
            <div>
              <strong>{e.counts.withdrawn}</strong>
              <span>{t("seat.withdrawn")}</span>
            </div>
          </div>
          <Show when={props.link} keyed>
            {(link) => <InviteBox link={link} />}
          </Show>
          <Show when={editable}>
            <Show when={e.roster} keyed fallback={<PracticeInvite id={id} />}>
              {(roster) => <SignedInvite id={id} roster={roster} />}
            </Show>
          </Show>
          <For each={e.seats}>
            {(s) => <SeatRow seat={s} id={id} signed={!!e.roster} editable={editable} />}
          </For>
        </Panel>
        <div>
          <div class="aside">
            <Show
              when={e.state === "frozen"}
              fallback={
                <Show
                  when={editable}
                  fallback={
                    <>
                      <h2>{t("detail.ended.title")}</h2>
                      <p>{t("detail.ended.body")}</p>
                    </>
                  }
                >
                  <h2>{t("detail.before.title")}</h2>
                  <p>{advice()}</p>
                  <Show when={ready}>
                    <div class="actions">
                      <Act run={() => navigate(() => <Lock data={e} />)}>
                        {t("detail.before.review")}
                      </Act>
                    </div>
                  </Show>
                </Show>
              }
            >
              <h2>{t("detail.frozen.title")}</h2>
              <p>{t("detail.frozen.body")}</p>
              <code>{e.digest}</code>
              <Act
                run={async () =>
                  download("safevote-election", await fetchDocument("/manage/export", { id }))
                }
              >
                {t("detail.frozen.download")}
              </Act>
              <p class="muted">
                {e.roster ? t("detail.frozen.note.reviewed") : t("detail.frozen.note")}
              </p>
            </Show>
          </div>
          <div class="aside">
            <h2>{t("detail.preview.title")}</h2>
            <Description data={e} />
          </div>
        </div>
      </div>
    </>
  );
}
function Lock(props: { data: Election }) {
  const e = props.data,
    reviewed = { id: e.id, revision: e.revision };
  const approval = mounted<HTMLInputElement>();
  return (
    <div class="narrow">
      <h1>{t("lock.title")}</h1>
      <p>{t("lock.lead")}</p>
      <Panel class="panel">
        <h2>{e.title}</h2>
        <Description data={e} />
        <h3>{t("lock.enrolled.title")}</h3>
        <ul>
          <For each={e.seats.filter((s) => s.status === "enrolled")}>
            {(seat) => <li>{seat.label}</li>}
          </For>
        </ul>
        <Show when={e.roster} keyed>
          {(roster) => (
            <>
              <h3>{t("lock.review.title")}</h3>
              <p>
                {t("lock.review.scope", {
                  district: roster.district,
                  style: roster.style,
                  // A revision is an identifier, so it is not digit-grouped.
                  revision: String(e.revision),
                })}
              </p>
              <p>{t("lock.review.body")}</p>
              <div class="actions">
                <Act
                  tone="secondary"
                  run={async () =>
                    download("safevote-review", await fetchDocument("/manage/review", reviewed))
                  }
                >
                  {t("lock.review.download")}
                </Act>
              </div>
              <label>
                {t("lock.approval.label")}
                <Input ref={approval.set} type="file" accept=".json,application/json" />
              </label>
            </>
          )}
        </Show>
        <div class="actions">
          <Act
            run={async () =>
              detail(
                await api("/manage/freeze", isElection, {
                  ...reviewed,
                  approval: e.roster ? await upload(approval.el) : undefined,
                }),
              )
            }
          >
            {t("lock.confirm")}
          </Act>
          <Act tone="secondary" run={() => view(e.id)}>
            {t("lock.back")}
          </Act>
        </div>
      </Panel>
    </div>
  );
}

async function join() {
  if (bound && !(await api("/manage/session", isSession)).name) return navigate(SignInForInvite);
  const info = await api(enrollment + "preview", isPreview, { token });
  navigate(() => <Enrollment info={info} />);
}
function SignInForInvite() {
  return (
    <div class="narrow">
      <h1>{t("join.signIn.title")}</h1>
      <p>{t("join.signIn.body")}</p>
      <div class="actions">
        <Act run={() => passkey(false)}>{t("join.signIn.action")}</Act>
      </div>
      <a href="/register" target="_blank" rel="noopener">
        {t("join.signIn.otherTab")}
      </a>
      <div class="actions">
        <Act tone="secondary" run={join}>
          {t("join.signIn.check")}
        </Act>
      </div>
    </div>
  );
}
function Enrollment(props: { info: Preview }) {
  const [setup, setSetup] = createSignal<{ file: CredentialFile; credential: Credential }>();
  const [saved, setSaved] = createSignal(false),
    [done, setDone] = createSignal(false);
  const pass = mounted<HTMLInputElement>(),
    repeat = mounted<HTMLInputElement>(),
    check = mounted<HTMLInputElement>();
  async function makeKey() {
    if (pass.el.value !== repeat.el.value) throw Error("password-mismatch");
    const file = await B.register(pass.el.value);
    const credential = await B.unlock(file, pass.el.value);
    pass.el.value = repeat.el.value = "";
    setSetup({ file, credential });
  }
  async function enroll(credential: Credential) {
    if (!saved() || !check.el.checked) throw Error("no-backup");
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
    const message = W.cat(
      B.utf8("SafeVote/control-1/enrollment-proof\0"),
      W.raw(proof.challenge, 32),
    );
    const signature = W.hex(
      new Uint8Array(
        await crypto.subtle.sign({ name: "RSA-PSS", saltLength: 32 }, credential.key, message),
      ),
    );
    await post(enrollment + "enroll", { token, voter: credential.voter, signature });
    setDone(true);
    setSetup(undefined);
  }
  return (
    <div class="narrow">
      <p class="eyebrow">{t("enroll.eyebrow")}</p>
      <h1>{props.info.title}</h1>
      <p>
        {t("enroll.schedule", {
          start: when(props.info.start),
          expires: when(props.info.expires),
        })}
      </p>
      <Panel class="panel">
        <Show
          when={!done()}
          fallback={
            <>
              <h2>{t("enroll.done.title")}</h2>
              <p>{t("enroll.done.body")}</p>
            </>
          }
        >
          <Show
            when={setup()}
            keyed
            fallback={
              <>
                <h2>{t("enroll.key.title")}</h2>
                <p>{t("enroll.key.body")}</p>
                <label>
                  {t("enroll.pass.label")}
                  <Input ref={pass.set} type="password" autocomplete="new-password" />
                </label>
                <label>
                  {t("enroll.repeat.label")}
                  <Input ref={repeat.set} type="password" autocomplete="new-password" />
                </label>
                <div class="actions">
                  <Act run={makeKey} progress={t("progress.creatingKey")}>
                    {t("enroll.key.create")}
                  </Act>
                </div>
              </>
            }
          >
            {(entry) => (
              <>
                <h2>{t("enroll.backup.title")}</h2>
                <p>{t("enroll.backup.body")}</p>
                <div class="actions">
                  <Act
                    tone="secondary"
                    run={() => {
                      download("safevote-voting-key", entry.file);
                      setSaved(true);
                    }}
                  >
                    {t("enroll.backup.download")}
                  </Act>
                </div>
                <label>
                  <input ref={check.set} type="checkbox" />
                  <span>{t("enroll.backup.confirm")}</span>
                </label>
                <div class="actions">
                  <Act run={() => enroll(entry.credential)}>{t("enroll.finish")}</Act>
                </div>
              </>
            )}
          </Show>
        </Show>
      </Panel>
    </div>
  );
}

render(
  () => (
    <Show when={session()?.name && !token}>
      <Show when={!registration}>
        <Act tone="link" run={myCode}>
          {t("account.myCode")}
        </Act>
      </Show>
      <Act
        tone="link"
        run={async () => {
          await post("/manage/auth/sign-out", {});
          await home();
        }}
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
      <p id="notice" role="alert" tabindex="-1" hidden={!notice()}>
        {notice()}
      </p>
      <Dynamic component={screen()} />
      <output id="busy" aria-live="polite">
        {progress()}
      </output>
    </>
  ),
  byId("screen"),
);
void task(token ? join : home, t("progress.opening"));
