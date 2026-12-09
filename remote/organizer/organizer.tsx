// This screen accepts labels as text, keeps invitations out of URL queries and
// sends only the public voting key and proof of possession to the registrar.
import { createSignal, For, Show, type Component, type JSX } from "solid-js";
import { Dynamic, render } from "solid-js/web";
import { Button } from "../../ui/components/button.tsx";
import { Input } from "../../ui/components/input.tsx";
import { Card } from "../../ui/components/card.tsx";

type Bytes = Uint8Array<ArrayBuffer>;
type Credential = { voter: string; key: CryptoKey };
type Manifest = { title: string; start: number; stop: number; contests: [string, string[]][] };
type Session = { name: string | null; google: boolean; boundOnly: boolean };
type Invitation = { token: string; bound: boolean; expires: number };
type Preview = Pick<Manifest, "title" | "start" | "stop"> & { expires: number };
type Seat = {
  id: string;
  status: "invited" | "enrolled" | "withdrawn";
  label: string;
  expires: number | null;
};
type Summary = Manifest & {
  id: string;
  state: "draft" | "frozen";
  revision: number;
  digest: string | null;
  counts: Record<Seat["status"], number>;
};
type Roster = { district: string; style: string; digest: string | null; missing: string[] };
type Election = Summary & { seats: Seat[]; roster?: Roster };
type Action = () => unknown;
const { SafeVoteBox: B, SafeVoteWeb: W } = globalThis as unknown as {
  SafeVoteBox: {
    register(passphrase: string): Promise<unknown>;
    unlock(file: unknown, passphrase: string): Promise<Credential>;
    utf8(s: string): Bytes;
  };
  SafeVoteWeb: {
    hex(bytes: Bytes): string;
    raw(s: string, length: number): Bytes;
    cat(...parts: Bytes[]): Bytes;
  };
};

const byId = (id: string) => document.getElementById(id)!;
const date = (seconds: number) =>
  new Date(seconds * 1000).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
const registration = location.pathname === "/register";
const fragment = new URLSearchParams(location.hash.slice(1));
const bound = fragment.has("member"),
  token = fragment.get(bound ? "member" : "join");
const enrollment = bound ? "/manage/join/" : "/join/";
if (registration || token)
  byId("area").textContent = token ? "Voter enrollment" : "Voter registration";
if (location.hash) history.replaceState(null, "", location.pathname);
window.addEventListener("hashchange", () => {
  if (/^#(member|join)=/.test(location.hash)) location.reload();
});
const failures: Record<string, string> = {
  "invalid-file": "Choose the requested JSON file and try again.",
  "invalid-roster": "Ask the issuer to check voter IDs, account matches and duplicate entries.",
  "invalid-roster-signature": "This file wasn’t signed by the expected roster issuer.",
  "wrong-roster-scope": "This roster belongs to a different election, policy or service.",
  "wrong-ballot-style": "The district or ballot style does not match this election.",
  "roster-already-set": "This election already has a signed list. Refresh to see it.",
  "incomplete-roster": "Everyone on the signed list must finish enrollment before review.",
  "approval-required":
    "Choose the reviewer’s approval for this exact list. Request a new review if the list changed.",
  "invalid-approval": "The independent reviewer’s signature could not be verified.",
  "invalid-reference": "Ask the voter for their account code and paste the entire code.",
  "invalid-window": "Choose a future opening time and a later closing time.",
  "invalid-title":
    "Use a short election title with simple English letters, numbers and punctuation.",
  "invalid-contests":
    "Each question needs a distinct title and 2 to 31 different choices. Use simple English text and leave out the automatic blank option.",
  "invalid-label": "Choose a short, unique label for this voter.",
  "duplicate-label": "That label is already on your roster. Check the existing invitation.",
  "invalid-invite":
    "This link has been used or withdrawn. Ask the organizer if you need a new one.",
  "invite-expired": "This invitation has expired. Ask the organizer for a new link.",
  "pending-invites":
    "Wait for the remaining voters to enroll or withdraw their unused invitations.",
  "stale-revision": "The roster changed. Go back and review the latest list before locking it.",
  "empty-roll": "At least one invited voter must finish setting up a key.",
  "enrollment-closed": "The enrollment period has ended.",
  "challenge-expired": "Your setup timed out. Try again with the original invitation.",
  "fresh-sign-in-required":
    "Sign out and sign in again to confirm this sensitive action. Your roster has been saved.",
  "sign-in-required": "Your session has ended. Reload the page to sign in.",
  "passphrase-too-short": "Use at least 12 characters. A few unrelated words work well.",
  "slow-down": "Please wait a minute before trying again.",
  "no-passkeys": "Open this page in a current browser that supports passkeys.",
  cancelled: "Your passkey prompt was cancelled. You can try again.",
  "no-backup": "Save your voting key before enrolling.",
  "password-mismatch": "The passphrases differ. Enter the same one twice.",
};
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
    const err = error instanceof Error ? error : Error();
    const reason = err.name === "NotAllowedError" ? "cancelled" : err.message;
    setNotice(
      failures[reason] ||
        "We couldn’t complete that step. Please try again or return to your elections.",
    );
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
  progress?: string;
}) {
  return (
    <Button
      type="button"
      variant={
        props.tone === "danger"
          ? "destructive"
          : props.tone === "secondary"
            ? "outline"
            : (props.tone ?? "default")
      }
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
async function upload(field: HTMLInputElement) {
  const file = field.files?.[0];
  if (!file || file.size > 1048576) throw Error("invalid-file");
  try {
    return JSON.parse(await file.text());
  } catch {
    throw Error("invalid-file");
  }
}
async function api<T = unknown>(path: string, body?: unknown): Promise<T> {
  const init: RequestInit = { cache: "no-store", credentials: "same-origin" };
  if (body !== undefined)
    Object.assign(init, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
  const res = await fetch(path, init);
  if (!res.ok) {
    const data = await res.json().catch(() => null);
    throw Error(data?.error || data?.code || "failed");
  }
  if (res.status === 204) return null as T;
  return res.json();
}
async function passkey(create: boolean) {
  const PK = globalThis.PublicKeyCredential;
  if (!PK?.parseCreationOptionsFromJSON || !PK?.parseRequestOptionsFromJSON || !PK.prototype.toJSON)
    throw Error("no-passkeys");
  const prefix = "/manage/auth/passkey/";
  const credential = (
    create
      ? await navigator.credentials.create({
          publicKey: PK.parseCreationOptionsFromJSON(
            await api<PublicKeyCredentialCreationOptionsJSON>(prefix + "generate-register-options"),
          ),
        })
      : await navigator.credentials.get({
          publicKey: PK.parseRequestOptionsFromJSON(
            await api<PublicKeyCredentialRequestOptionsJSON>(
              prefix + "generate-authenticate-options",
            ),
          ),
        })
  ) as PublicKeyCredential | null;
  if (!credential) throw Error("cancelled");
  const { clientExtensionResults: _, ...proof } = credential.toJSON();
  await api(
    prefix + (create ? "verify-registration" : "verify-authentication"),
    create ? { response: proof, createSession: true } : { response: proof },
  );
  if (bound && token) return join();
  await home();
}
async function googleSignIn() {
  const response = await api<{ url: string }>("/manage/auth/sign-in/social", {
    provider: "google",
    callbackURL: location.origin + location.pathname,
  });
  const url = new URL(response.url);
  if (url.origin !== "https://accounts.google.com") throw Error("invalid-redirect");
  location.assign(url.href);
}
function Welcome() {
  return (
    <div class="intro">
      <div>
        <p class="eyebrow">{registration ? "For voters" : "For organizers"}</p>
        <h1>{registration ? "Get your account code." : "Run a vote people can check."}</h1>
        <p>
          {registration
            ? "Your election team uses this code to make sure only your account can open the invitation."
            : "Set up a practice election. Voters can take part from home and check their receipt after the count."}
        </p>
        <ol class="steps">
          <For
            each={
              registration
                ? [
                    "Sign in or create an account",
                    "Share your code privately",
                    "Wait for your invitation",
                  ]
                : [
                    "Write the ballot",
                    "Invite eligible voters",
                    "Lock the list for the election team",
                  ]
            }
          >
            {(step) => <li>{step}</li>}
          </For>
        </ol>
      </div>
      <Card class="panel">
        <h2>{registration ? "Your voter account" : "Your election workspace"}</h2>
        <p>
          {registration
            ? "Use your screen lock or security key. You’ll make a separate voting key when the invitation arrives."
            : "Use your device’s screen lock or a security key. Your organizer account stays separate from voting."}
        </p>
        <div class="stack">
          <Act run={() => passkey(true)}>Create account with a passkey</Act>
          <Act tone="secondary" run={() => passkey(false)}>
            Sign in with a passkey
          </Act>
          <Show when={session()?.google}>
            <Act tone="secondary" run={googleSignIn}>
              Continue with Google
            </Act>
          </Show>
        </div>
        <p class="muted">
          Keep access to your passkey. If you lose it, this workspace has no account reset yet.
        </p>
      </Card>
    </div>
  );
}
async function home() {
  const active = await api<Session>("/manage/session");
  setSession(active);
  if (!active.name) return navigate(Welcome);
  if (registration) return myCode();
  await elections();
}
async function myCode() {
  const { reference } = await api<{ reference: string }>("/manage/reference");
  navigate(() => <AccountCode reference={reference} />);
}
function AccountCode(props: { reference: string }) {
  const [copied, setCopied] = createSignal(false);
  return (
    <div class="narrow">
      <Show when={!registration}>
        <Act tone="link" run={elections}>
          All elections
        </Act>
      </Show>
      <h1>Your account code</h1>
      <p>
        Share this code privately with{" "}
        {session()?.boundOnly ? "the person preparing the signed voter list" : "the organizer"}. It
        lets the election team check your account when you enroll.
      </p>
      <Card class="panel">
        <code>{props.reference}</code>
        <Act
          run={async () => {
            await navigator.clipboard.writeText(props.reference);
            setCopied(true);
          }}
        >
          {copied() ? "Copied" : "Copy account code"}
        </Act>
        <p class="muted">
          This code identifies your account here. A separate invitation and voting key are still
          required.
        </p>
      </Card>
    </div>
  );
}
function Badge(props: { election: Summary }) {
  return (
    <span class={props.election.state === "frozen" ? "status" : "status invited"}>
      {props.election.state === "frozen" ? "Roster locked" : "Enrolling"}
    </span>
  );
}
async function elections() {
  const list = await api<Summary[]>("/manage/elections");
  navigate(() => <ElectionList list={list} />);
}
function ElectionList(props: { list: Summary[] }) {
  return (
    <>
      <div class="strip">
        <h1>Your elections</h1>
        <Show when={props.list.length}>
          <Act run={() => navigate(Editor)}>New election</Act>
        </Show>
      </div>
      <Card class={props.list.length ? "panel" : "panel empty"}>
        <Show when={!props.list.length}>
          <h2>Plan your first election</h2>
          <p>
            Start with the ballot and voting dates. You’ll add voters before you hand the election
            over to the people running the count.
          </p>
          <Act run={() => navigate(Editor)}>Create election</Act>
        </Show>
        <For each={props.list}>
          {(e) => (
            <div class="seat">
              <div>
                <strong>{e.title}</strong>
                <p class="muted">
                  Opens {date(e.start)} · {e.counts.enrolled} enrolled
                </p>
              </div>
              <Badge election={e} />
              <Act tone="secondary" run={() => view(e.id)}>
                Open
              </Act>
            </div>
          )}
        </For>
      </Card>
    </>
  );
}
function Description(props: { data: Manifest }) {
  return (
    <>
      <p>Opens {date(props.data.start)}</p>
      <p>Closes {date(props.data.stop)}</p>
      <For each={props.data.contests}>
        {([question, choices]) => (
          <>
            <h3>{question}</h3>
            <ul>
              <For each={[...choices, "Leave blank"]}>{(choice) => <li>{choice}</li>}</For>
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
function Editor() {
  const question = () => ({ name: "", choices: "" });
  const [questions, setQuestions] = createSignal([question()]);
  const [review, setReview] = createSignal<Manifest>();
  let title!: HTMLInputElement, start!: HTMLInputElement, stop!: HTMLInputElement;
  function preview() {
    const data: Manifest = {
      title: title.value.trim(),
      start: Date.parse(start.value) / 1000,
      stop: Date.parse(stop.value) / 1000,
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
        Back to elections
      </Act>
      <h1>Create an election</h1>
      <p>
        Set the ballot and the voting window. You can review everything before you start inviting
        people.
      </p>
      <Card class="panel" hidden={!!review()}>
        <label>
          Election name
          <Input ref={title} autocomplete="off" placeholder="Cedar County practice election" />
        </label>
        <div class="dates">
          <label>
            Voting opens
            <Input type="datetime-local" ref={start} value={localTime(3)} />
          </label>
          <label>
            Voting closes
            <Input type="datetime-local" ref={stop} value={localTime(4)} />
          </label>
        </div>
        <p class="muted">
          Times are shown in {Intl.DateTimeFormat().resolvedOptions().timeZone}. Lock the voter list
          before voting opens.
        </p>
        <For each={questions()}>
          {(q, index) => (
            <fieldset>
              <legend>Choose one</legend>
              <label>
                Question or office
                <Input
                  placeholder="Should the library open on Sundays?"
                  autocomplete="off"
                  onInput={(event) => (q.name = event.currentTarget.value)}
                />
              </label>
              <label>
                Choices, one per line
                <textarea
                  rows={3}
                  placeholder={"Yes\nNo"}
                  onInput={(event) => (q.choices = event.currentTarget.value)}
                />
              </label>
              <Show when={index() > 0}>
                <Act
                  tone="link"
                  run={() => setQuestions((old) => old.filter((item) => item !== q))}
                >
                  Remove question
                </Act>
              </Show>
            </fieldset>
          )}
        </For>
        <p class="muted">Every question also lets a voter leave it blank.</p>
        <Act
          tone="link"
          run={() => {
            if (questions().length >= 16) throw Error("invalid-contests");
            setQuestions((old) => [...old, question()]);
            document.querySelector<HTMLInputElement>("fieldset:last-of-type input")?.focus();
          }}
        >
          Add another question
        </Act>
        <div class="actions">
          <Act run={preview}>Review election</Act>
        </div>
      </Card>
      <Show when={review()} keyed>
        {(data) => (
          <Card class="panel">
            <h2 id="preview" tabindex="-1">
              {data.title}
            </h2>
            <Description data={data} />
            <p>This ballot and schedule will be fixed once you create the election.</p>
            <div class="actions">
              <Act run={async () => detail(await api<Election>("/manage/create", data))}>
                Create election
              </Act>
              <Act
                tone="secondary"
                run={() => {
                  setReview(undefined);
                  title.focus();
                }}
              >
                Edit
              </Act>
            </div>
          </Card>
        )}
      </Show>
    </div>
  );
}

async function view(id: string, link?: Invitation) {
  detail(await api<Election>("/manage/view", { id }), link);
}
function detail(e: Election, link?: Invitation) {
  navigate(() => <ElectionDetail data={e} link={link} />);
}
function InviteBox(props: { link: Invitation }) {
  let field!: HTMLTextAreaElement;
  const [copy, setCopy] = createSignal("Copy link");
  return (
    <div class="box">
      <h2>Invitation ready</h2>
      <p>
        {props.link.bound
          ? "Only the selected account can use this link."
          : "Send this private link directly to the intended voter. Anyone who gets it first can use it."}{" "}
        It expires {date(props.link.expires)}.
      </p>
      <label>
        One-time invitation
        <textarea
          readOnly
          ref={field}
          value={location.origin + (props.link.bound ? "/#member=" : "/#join=") + props.link.token}
        />
      </label>
      <Act
        tone="secondary"
        run={async () => {
          try {
            await navigator.clipboard.writeText(field.value);
            setCopy("Copied");
          } catch {
            field.select();
            setCopy("Select and copy the link");
          }
        }}
      >
        {copy()}
      </Act>
      <p class="muted">This is the only time we show the link. If it’s lost, issue a new one.</p>
    </div>
  );
}
function PracticeInvite(props: { id: string }) {
  let label!: HTMLInputElement, code!: HTMLInputElement;
  const [copied, setCopied] = createSignal(false),
    [manual, setManual] = createSignal(false);
  const registrationURL = location.origin + "/register";
  return (
    <>
      <label>
        Voter label
        <Input ref={label} autocomplete="off" placeholder="For example, Member 042" />
      </label>
      <p class="muted">
        Use a unique reference you can check against your list. It stays out of the public count.
      </p>
      <label>
        Voter’s account code · optional on this device
        <Input ref={code} autocomplete="off" />
      </label>
      <p class="muted">
        Send the sign-up link first. Ask the voter to share their account code privately. Leave this
        empty only for a practice link that anyone can use.
      </p>
      <Act
        tone="link"
        run={async () => {
          try {
            await navigator.clipboard.writeText(registrationURL);
            setCopied(true);
          } catch {
            setManual(true);
          }
        }}
      >
        {copied() ? "Sign-up link copied" : "Copy voter sign-up link"}
      </Act>
      <Show when={manual()}>
        <code>{registrationURL}</code>
      </Show>
      <div class="actions">
        <Act
          run={async () =>
            view(
              props.id,
              await api<Invitation>("/manage/invite", {
                id: props.id,
                label: label.value,
                reference: code.value.trim(),
              }),
            )
          }
        >
          Create invitation
        </Act>
        <Act tone="secondary" run={() => view(props.id)}>
          Refresh list
        </Act>
      </div>
    </>
  );
}
function SignedInvite(props: { id: string; roster: Roster }) {
  let file!: HTMLInputElement;
  const id = props.id;
  return (
    <>
      <h3>
        District {props.roster.district} · Ballot {props.roster.style}
      </h3>
      <Show
        when={props.roster.digest}
        fallback={
          <>
            <p>
              Give the request to the person who checks eligibility. They’ll use the ballot and
              dates to prepare a signed voter list.
            </p>
            <div class="actions">
              <Act
                tone="secondary"
                run={async () =>
                  download("safevote-request", await api("/manage/roster-request", { id }))
                }
              >
                Download roster request
              </Act>
            </div>
            <p class="muted">
              Voters can get an account code at {location.origin}/register. Share it privately with
              the person preparing the list.
            </p>
            <label>
              Signed voter list
              <Input type="file" accept=".json,application/json" ref={file} />
            </label>
            <p class="muted">
              You can use one signed list for this election. Check the district and ballot before
              importing.
            </p>
            <div class="actions">
              <Act
                run={async () =>
                  detail(
                    await api<Election>("/manage/import-roster", {
                      id,
                      signed: await upload(file),
                    }),
                  )
                }
              >
                Import signed list
              </Act>
            </div>
          </>
        }
      >
        <p>
          The issuer’s signature was verified. Only the account assigned to each voter ID can use
          its invitation.
        </p>
        <div class="actions">
          <Act tone="secondary" run={() => view(id)}>
            Refresh list
          </Act>
        </div>
        <Show when={props.roster.missing.length}>
          <h3>Still to invite</h3>
          <For each={props.roster.missing}>
            {(label) => (
              <div class="seat">
                <strong class="font-mono text-sm">{label}</strong>
                <Act
                  run={async () => view(id, await api<Invitation>("/manage/invite", { id, label }))}
                >
                  Create invitation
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
          ? seat.expires! < Date.now() / 1000
            ? "Expired"
            : "Waiting"
          : seat.status === "enrolled"
            ? "Enrolled"
            : "Withdrawn"}
      </span>
      <Show when={props.editable && seat.status !== "withdrawn"}>
        <div class="actions">
          <Show when={pending}>
            <Act
              tone="secondary"
              run={async () => {
                if (confirm("Cancel the old invitation and create a new one?"))
                  await view(id, await api<Invitation>("/manage/reissue", transition));
              }}
            >
              New link
            </Act>
          </Show>
          <Act
            tone="danger"
            run={async () => {
              if (
                confirm(
                  "Withdraw the current invitation or key for " +
                    seat.label +
                    "?" +
                    (props.signed
                      ? " They must enroll again before you can lock the list."
                      : " It will stop working."),
                )
              )
                detail(await api<Election>("/manage/withdraw", transition));
            }}
          >
            Withdraw
          </Act>
        </div>
      </Show>
    </div>
  );
}
function ElectionDetail(props: { data: Election; link?: Invitation }) {
  const e = props.data,
    id = e.id;
  const editable = e.state === "draft" && e.start > Date.now() / 1000;
  const ready = !e.counts.invited && e.counts.enrolled > 0 && !e.roster?.missing.length;
  return (
    <>
      <Act tone="link" run={elections}>
        All elections
      </Act>
      <div class="strip">
        <h1>{e.title}</h1>
        <Badge election={e} />
      </div>
      <div class="grid">
        <Card class="panel">
          <h2>Voter list</h2>
          <div class="summary">
            <div>
              <strong>{e.counts.enrolled}</strong>
              <span>Enrolled</span>
            </div>
            <div>
              <strong>{e.counts.invited}</strong>
              <span>Waiting</span>
            </div>
            <div>
              <strong>{e.counts.withdrawn}</strong>
              <span>Withdrawn</span>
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
        </Card>
        <div>
          <div class="aside">
            <Show
              when={e.state === "frozen"}
              fallback={
                <Show
                  when={editable}
                  fallback={
                    <>
                      <h2>Enrollment ended</h2>
                      <p>
                        This list was never locked. Create a new election with a later opening time.
                      </p>
                    </>
                  }
                >
                  <h2>Before voting opens</h2>
                  <p>
                    {e.roster
                      ? ready
                        ? "Send the list and ballot for independent review. You’ll need the reviewer’s approval to finish."
                        : "Every person on the signed list must finish setting up their key. They can still choose whether to vote."
                      : e.counts.invited
                        ? "Wait for outstanding invitations or withdraw them before locking the list."
                        : ready
                          ? "Confirm that the right people are enrolled. Locking the list ends registration."
                          : "Invite at least one person and let them finish enrollment."}
                  </p>
                  <Show when={ready}>
                    <div class="actions">
                      <Act run={() => navigate(() => <Lock data={e} />)}>Review and lock list</Act>
                    </div>
                  </Show>
                </Show>
              }
            >
              <h2>Ready for the election team</h2>
              <p>
                The roster is locked. Give the team the downloaded ballot and public keys. Confirm
                this code with them separately.
              </p>
              <code>{e.digest}</code>
              <Act
                run={async () => download("safevote-election", await api("/manage/export", { id }))}
              >
                Download election package
              </Act>
              <p class="muted">
                {e.roster
                  ? "The team should compare the package with the reviewer’s signed approval before setup. "
                  : ""}
                The team must still set up the election and distribute the voting link. This code
                only checks the package.
              </p>
            </Show>
          </div>
          <div class="aside">
            <h2>Ballot preview</h2>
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
  let approval!: HTMLInputElement;
  return (
    <div class="narrow">
      <h1>Lock the voter list?</h1>
      <p>
        You won’t be able to change the roster after this step. Check the ballot and everyone who
        can vote.
      </p>
      <Card class="panel">
        <h2>{e.title}</h2>
        <Description data={e} />
        <h3>Enrolled voters</h3>
        <ul>
          <For each={e.seats.filter((s) => s.status === "enrolled")}>
            {(seat) => <li>{seat.label}</li>}
          </For>
        </ul>
        <Show when={e.roster} keyed>
          {(roster) => (
            <>
              <h3>Independent review</h3>
              <p>
                District {roster.district} · Ballot {roster.style} · Revision {e.revision}
              </p>
              <p>
                Send this file privately to the reviewer. They’ll check the issuer’s list and the
                exact ballot and keys. If enrollment changes, request a new review.
              </p>
              <div class="actions">
                <Act
                  tone="secondary"
                  run={async () =>
                    download("safevote-review", await api("/manage/review", reviewed))
                  }
                >
                  Download review packet
                </Act>
              </div>
              <label>
                Reviewer’s approval
                <Input ref={approval} type="file" accept=".json,application/json" />
              </label>
            </>
          )}
        </Show>
        <div class="actions">
          <Act
            run={async () =>
              detail(
                await api<Election>("/manage/freeze", {
                  ...reviewed,
                  approval: e.roster ? await upload(approval) : undefined,
                }),
              )
            }
          >
            Lock voter list
          </Act>
          <Act tone="secondary" run={() => view(e.id)}>
            Back to roster
          </Act>
        </div>
      </Card>
    </div>
  );
}

async function join() {
  if (bound && !(await api<Session>("/manage/session")).name) return navigate(SignInForInvite);
  const info = await api<Preview>(enrollment + "preview", { token });
  navigate(() => <Enrollment info={info} />);
}
function SignInForInvite() {
  return (
    <div class="narrow">
      <h1>Sign in to enroll</h1>
      <p>
        Use the account whose code you gave the election team. You’ll need both that account and
        this invitation.
      </p>
      <div class="actions">
        <Act run={() => passkey(false)}>Sign in with a passkey</Act>
      </div>
      <a href="/register" target="_blank" rel="noopener">
        Open sign-in in another tab
      </a>
      <div class="actions">
        <Act tone="secondary" run={join}>
          Check sign-in
        </Act>
      </div>
    </div>
  );
}
function Enrollment(props: { info: Preview }) {
  const [setup, setSetup] = createSignal<{ file: unknown; credential: Credential }>();
  const [saved, setSaved] = createSignal(false),
    [done, setDone] = createSignal(false);
  let pass!: HTMLInputElement, repeat!: HTMLInputElement, check!: HTMLInputElement;
  async function makeKey() {
    if (pass.value !== repeat.value) throw Error("password-mismatch");
    const file = await B.register(pass.value);
    const credential = await B.unlock(file, pass.value);
    pass.value = repeat.value = "";
    setSetup({ file, credential });
  }
  async function enroll(credential: Credential) {
    if (!saved() || !check.checked) throw Error("no-backup");
    const proof = await api<Preview & { challenge: string }>(enrollment + "challenge", {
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
    await api(enrollment + "enroll", { token, voter: credential.voter, signature });
    setDone(true);
    setSetup(undefined);
  }
  return (
    <div class="narrow">
      <p class="eyebrow">Invitation to vote</p>
      <h1>{props.info.title}</h1>
      <p>
        Voting opens {date(props.info.start)}. Set up your key by {date(props.info.expires)}.
      </p>
      <Card class="panel">
        <Show
          when={!done()}
          fallback={
            <>
              <h2>You’re on the voter list</h2>
              <p>
                Keep your key and passphrase. The election team will provide the voting link and
                election code before voting opens. You haven’t cast a ballot yet.
              </p>
            </>
          }
        >
          <Show
            when={setup()}
            keyed
            fallback={
              <>
                <h2>Make your voting key</h2>
                <p>
                  Choose a long passphrase and save the encrypted file. You’ll need both when voting
                  opens. After that you can use a passkey on supported devices.
                </p>
                <label>
                  Passphrase, at least 12 characters
                  <Input ref={pass} type="password" autocomplete="new-password" />
                </label>
                <label>
                  Repeat passphrase
                  <Input ref={repeat} type="password" autocomplete="new-password" />
                </label>
                <div class="actions">
                  <Act run={makeKey} progress="Creating a key on this device…">
                    Create voting key
                  </Act>
                </div>
              </>
            }
          >
            {(entry) => (
              <>
                <h2>Keep a recovery copy</h2>
                <p>
                  Save this file somewhere private. Keep the passphrase separately. The organizer
                  receives only your public key and proof you hold it.
                </p>
                <div class="actions">
                  <Act
                    tone="secondary"
                    run={() => {
                      download("safevote-voting-key", entry.file);
                      setSaved(true);
                    }}
                  >
                    Download encrypted key
                  </Act>
                </div>
                <label>
                  <input ref={check} type="checkbox" />
                  <span>I saved the file and can retrieve my passphrase.</span>
                </label>
                <div class="actions">
                  <Act run={() => enroll(entry.credential)}>Finish enrollment</Act>
                </div>
              </>
            )}
          </Show>
        </Show>
      </Card>
    </div>
  );
}

render(
  () => (
    <Show when={session()?.name && !token}>
      <Show when={!registration}>
        <Act tone="link" run={myCode}>
          My code
        </Act>
      </Show>
      <Act
        tone="link"
        run={async () => {
          await api("/manage/auth/sign-out", {});
          await home();
        }}
      >
        Sign out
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
      <p id="busy" role="status" aria-live="polite">
        {progress()}
      </p>
    </>
  ),
  byId("screen"),
);
void task(token ? join : home, "Opening SafeVote…");
