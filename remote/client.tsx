/* Only the signed envelope leaves this voter interface. The credential,
   ballot openings and recovery phrase stay in the browser. */
import { createEffect, createSignal, For, Show, type JSX } from "solid-js";
import { render } from "solid-js/web";
import { Button } from "../ui/components/button.tsx";
import { Input } from "../ui/components/input.tsx";

const B = SafeVoteBox,
  C = SafeVoteCount,
  W = SafeVoteWeb,
  V = SafeVoteVault;
type Election = Awaited<ReturnType<typeof B.election>>;
type Credential = Awaited<ReturnType<typeof B.unlock>>;
type Draft = Awaited<ReturnType<typeof B.prepare>>;
type Receipt = [string, string, string, string, string];
type Packet = Awaited<ReturnType<typeof B.authorize>>;
type Result = Awaited<ReturnType<typeof C.recount>>;
type Action = () => void | Promise<void>;
type Tab = "vote" | "verify" | "enroll";
type Screen = {
  tab: Tab;
  title: string;
  description: string;
  step?: string;
  home?: boolean;
  focusIndex?: number;
  body: () => JSX.Element;
};

const el = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const desk = el("desk");
const offline = location.protocol === "file:";
const [page, setPage] = createSignal<Screen>();
const [busy, setBusy] = createSignal(false);
const [organizer, setOrganizer] = createSignal<string>();
let e: Election, credential: Credential | undefined, revision: number;
let marks: number[] | undefined, draft: Draft | undefined, ticket: Receipt | undefined;
let fingerprint = "";
const messages = {
  "election-pin-mismatch":
    "The election code does not match. Check the code in your original notice. If it still differs, contact the organizer before voting.",
  "unknown-key":
    "This key is missing from the voter list. Check your file or ask the organizer to confirm your registration.",
  "outside-window":
    "The service is not accepting ballots now. Check the dates in your election notice. Keep any earlier receipt.",
  "revision-conflict":
    "A different ballot has already been accepted in this place. Reopen the election and check the previous receipt before trying again.",
  unavailable:
    "The result is not available yet. Try after the count or open a saved election record.",
  "passphrase-too-short": "Use at least 12 characters for your passphrase.",
  "passkey-unsupported":
    "This device can’t protect a voting key with a passkey. You can still use your encrypted key file.",
  "passkey-cancelled": "The passkey prompt closed. Try again or use the key file.",
  "passkey-missing": "There is no saved voting key here. Use the original key file and passphrase.",
  "passkey-unavailable":
    "Your saved key could not be opened. Try again or use the original key file.",
  "passkey-mismatch": "That passkey does not match this voting key. Use your encrypted key file.",
  "invalid-receipt":
    "We couldn’t confirm this receipt. Check the election code and receipt file. Keep the original file and contact the organizer if the problem continues.",
  "wrong-receipt":
    "This receipt does not match the election or ballot. Keep the original receipt and check your election notice.",
  "bad-key": "We couldn’t open your voting key. Check the encrypted file and passphrase.",
  "bad-code":
    "Use the complete 64-character code in your election notice. You can paste it or choose the code file.",
  "invalid-draft":
    "The draft did not match your choices. It was discarded. Stop and contact the organizer before voting.",
  connection: "We couldn’t reach the election service. Check your connection and try again.",
  retry:
    "We couldn’t confirm delivery. Keep the saved ballot and retry. You won’t cast a second vote.",
  "local-storage":
    "This browser can’t save a return for retry. Allow site storage or use another browser before sending.",
  record:
    "The election record failed a check. We can’t confirm this count. Keep your receipt and the original record and contact the organizer.",
  "status-expired": "Check the time on your device, then open the ballot again.",
  "invalid-status":
    "We can’t confirm your previous return. Keep any receipt you saved and contact the organizer.",
  "key-file":
    "Choose your encrypted key file. The public registration file cannot unlock your ballot.",
  "receipt-file": "Choose the receipt file you saved after voting.",
  "record-file": "Choose the full election record from the organizer or an independent archive.",
  "different-passphrases": "The passphrases differ. Enter the same passphrase twice.",
  "short-pass": "Enter the passphrase you used when saving your voting key.",
  "missing-choice": "Choose one option or select Leave blank for each contest.",
  "corrupt-pending":
    "We couldn’t confirm the saved return on this device. Keep your receipt and contact the organizer before voting again.",
  busy: "The election service is busy. Try again in a moment.",
};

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
    el("guide").hidden = !screen.home && screen.step !== "Unlock your ballot";
    el("error").textContent = "";
    document.title = "SafeVote · " + screen.title;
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
    const link = el<HTMLAnchorElement>("organizer");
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

function invalid(input: HTMLElement, reason: string): never {
  input.setAttribute("aria-invalid", "true");
  input.setAttribute("aria-describedby", "error");
  throw Error(reason);
}
async function run(message: string, action: Action, fallback?: string) {
  if (busy()) return;
  const previousPage = page();
  const active = document.activeElement as HTMLElement;
  setBusy(true);
  desk.setAttribute("aria-busy", "true");
  el("progress").textContent = message;
  el("error").textContent = "";
  desk.querySelectorAll("[aria-invalid]").forEach((field) => {
    field.removeAttribute("aria-invalid");
    field.removeAttribute("aria-describedby");
  });
  let failed = false;
  try {
    await action();
  } catch (err) {
    failed = true;
    const key = err instanceof Error ? err.message : "";
    el("error").textContent =
      (Object.hasOwn(messages, key) && messages[key]) ||
      messages[fallback] ||
      "We couldn’t complete this step. Try again. If the problem continues, contact the organizer.";
  } finally {
    setBusy(false);
    desk.removeAttribute("aria-busy");
    el("progress").textContent = "";
    if (failed) {
      const target = desk.querySelector<HTMLElement>("[aria-invalid]") || el("error");
      target.focus({ preventScroll: true });
      target.scrollIntoView({ block: "center" });
    } else if (previousPage !== page() && page()?.focusIndex !== undefined) {
      // The selection cannot take focus until the busy state releases the inputs.
      const box = el("race-" + page().focusIndex);
      box.querySelector<HTMLInputElement>("input:checked").focus({ preventScroll: true });
      box.scrollIntoView({ block: "center" });
    } else if (active?.isConnected && document.activeElement === document.body)
      active.focus({ preventScroll: true });
  }
}
function Do(props: {
  action: Action;
  children: JSX.Element;
  progress?: string;
  fallback?: string;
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
  let input: HTMLTextAreaElement, file: HTMLInputElement;
  async function importCode() {
    const f = file.files[0];
    if (!f) return;
    if (f.size > 512) invalid(input, "bad-code");
    const text = codeValue(await f.text());
    if (!/^[a-f0-9]{64}$/.test(text)) invalid(input, "bad-code");
    setValue(text);
  }
  return (
    <>
      <label for="pin">Election code</label>
      <textarea
        id="pin"
        ref={input}
        rows={2}
        spellcheck={false}
        autocapitalize="off"
        autocomplete="off"
        disabled={busy()}
        placeholder="Paste your election code"
        value={value()}
        onInput={(ev) => setValue(ev.currentTarget.value)}
        onKeyDown={(ev) => enter(ev, props.onEnter)}
      />
      <div class="code-tools">
        <Button variant="link" class="text" disabled={busy()} onClick={() => file.click()}>
          Choose a code file
        </Button>
        <input
          ref={file}
          id="code-file"
          hidden
          type="file"
          accept=".txt,text/plain"
          aria-label="Election code file"
          onChange={() => void run("Reading the election code…", importCode, "bad-code")}
        />
        <output aria-live="off">{codeValue(value()).length} of 64</output>
      </div>
    </>
  );
}
function PinHelp() {
  return (
    <details>
      <summary>Where do I find my code?</summary>
      <p>
        Use the code or link from a trusted election notice. It lets your device check that the
        names, options and voting dates match the election you intended to open.
      </p>
      <p>
        The organizer may call this code a fingerprint. Get it separately from any results file you
        want to check.
      </p>
    </details>
  );
}
function pin() {
  const input = el<HTMLTextAreaElement>("pin"),
    code = codeValue(input.value);
  if (!/^[a-f0-9]{64}$/.test(code)) invalid(input, "bad-code");
  return code;
}
async function load(id, reason) {
  const input = el<HTMLInputElement>(id),
    f = input.files[0];
  if (!f || f.size > 16384) invalid(input, reason);
  try {
    return JSON.parse(await f.text());
  } catch {
    invalid(input, reason);
  }
}
const pendingArchive = Symbol("pending-archive");
async function request(path: string, data?: unknown) {
  let response;
  try {
    const task = new AbortController();
    const timeout = setTimeout(() => task.abort(), 60000);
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
      const value = await response.json();
      if (response.status === 202) {
        if ((path === "/cast" || path === "/status") && value?.state === "pending")
          return pendingArchive;
        throw Error(path === "/cast" ? "retry" : "invalid-status");
      }
      if (!response.ok) throw Error(value.error);
      return value;
    } finally {
      clearTimeout(timeout);
    }
  } catch (err) {
    if (err.name === "AbortError" || !response) throw Error("connection");
    throw err;
  }
}
function save(name, obj) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([JSON.stringify(obj)], { type: "application/json" }));
  a.download = name + ".json";
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 30000);
}
const saveReceipt = (r: Receipt) => save("safevote-receipt", r);
function local(
  method: "getItem" | "setItem" | "removeItem",
  value?: string,
  voter = credential.voter,
) {
  try {
    const key = "sv.pending." + e.pin + "." + voter;
    if (method === "getItem") return localStorage.getItem(key);
    if (method === "setItem") localStorage.setItem(key, value);
    else localStorage.removeItem(key);
  } catch {
    throw Error("local-storage");
  }
}

const findElection = () => run("Checking the election code…", find, "election-pin-mismatch");
function start() {
  clear();
  ticket = undefined;
  setPage({
    tab: "vote",
    title: "Find your ballot",
    description: "Use the code your organizer sent you to open the right election.",
    home: true,
    body: () =>
      offline ? (
        <>
          <p class="notice">
            This local copy lets you check a saved record or create a key. Use the election website
            to vote.
          </p>
          <div class="actions">
            <Do action={verify}>Check an election record</Do>
          </div>
        </>
      ) : (
        <>
          <PinField onEnter={findElection} />
          <div class="actions">
            <Do
              progress="Checking the election code…"
              action={find}
              fallback="election-pin-mismatch"
            >
              Find my election
            </Do>
          </div>
          <PinHelp />
        </>
      ),
  });
}
async function find() {
  const expected = pin();
  const [provided, cfg] = await request("/election");
  if (provided !== expected) invalid(el("pin"), "election-pin-mismatch");
  e = await B.election(expected, cfg);
  fingerprint = expected;
  await unlock();
}
const closes = () =>
  new Date(e.stop * 1000).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
function vaultAvailable() {
  try {
    return !offline && Boolean(V?.available());
  } catch {
    return false;
  }
}
async function unlock(notice = "") {
  clear();
  let saved = false;
  if (vaultAvailable()) {
    try {
      saved = await V.has(e.pin);
    } catch {
      notice = "This browser couldn’t check for a saved key. Your key file will still work.";
    }
  }

  setPage({
    tab: "vote",
    title: e.title,
    step: "Unlock your ballot",
    description:
      "Voting opens " +
      new Date(e.start * 1000).toLocaleString(undefined, {
        dateStyle: "medium",
        timeStyle: "short",
      }) +
      " and closes " +
      closes() +
      ". Use the voting key you registered for this election.",
    body: () => <Unlock saved={saved} notice={notice} />,
  });
}
function Unlock(props: { saved: boolean; notice: string }) {
  async function openFile() {
    const file = await load("key", "key-file");
    if (!Array.isArray(file) || file[0] !== "sv-key-1") invalid(el("key"), "key-file");
    const pass = el<HTMLInputElement>("pass");
    if (!pass.value) invalid(pass, "short-pass");
    const phrase = pass.value;
    pass.value = "";
    try {
      credential = await B.unlock(file, phrase);
    } catch {
      invalid(pass, "bad-key");
    }
    if (!(await checkReturn())) return;
    if (vaultAvailable() && !props.saved && !local("getItem")) offerPasskey(file, phrase);
    else await resume();
  }
  async function useSaved() {
    credential = await V.unlock(e.pin);
    if (await checkReturn()) await resume();
  }
  async function remove() {
    if (
      !confirm(
        "Do you have your encrypted file and passphrase? Removing this browser’s copy cannot be undone.",
      )
    )
      return;
    await V.forget(e.pin);
    await unlock("The saved key was removed from this browser.");
  }
  const FileAccess = () => (
    <>
      <Field id="key" label="Encrypted voting key file" />
      <Field
        id="pass"
        label="Key passphrase"
        password="current-password"
        onEnter={() => void run("Checking your voting key…", openFile, "bad-key")}
      />
      <div class="actions">
        <Do progress="Checking your voting key…" fallback="bad-key" action={openFile}>
          Open ballot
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
          <p class="help">
            This passkey opens the voting key saved in this browser. On a shared device, use your
            own key file.
          </p>
          <div class="actions">
            <Do
              progress="Waiting for your passkey…"
              fallback="passkey-unavailable"
              action={useSaved}
            >
              Use passkey
            </Do>
          </div>
          <details>
            <summary>Use a key file instead</summary>
            <FileAccess />
          </details>
          <details>
            <summary>Manage this device</summary>
            <p>
              Removing the saved voting key clears this browser’s copy. Your passkey may remain in
              your password manager. You’ll need your file and passphrase to vote again.
            </p>
            <div class="actions">
              <Do
                kind="secondary"
                progress="Removing the saved key…"
                fallback="passkey-unavailable"
                action={remove}
              >
                Remove saved key
              </Do>
            </div>
          </details>
        </>
      ) : (
        <>
          <Show when={vaultAvailable()}>
            <p class="help">
              The first time you vote, open your key file. You can then save a copy here with a
              passkey.
            </p>
          </Show>
          <FileAccess />
          <details>
            <summary>I don’t have my key</summary>
            <p>
              If you registered on another device, find the encrypted file and passphrase you saved.
              The public registration file cannot unlock a ballot. If you’ve lost your key, contact
              the organizer before creating another one.
            </p>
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
          Use a different election code
        </Do>
      </div>
    </>
  );
}
async function confirmStatus(voter, last) {
  try {
    const [[body, sig], r] = last,
      id = await B.tracker(e, body);
    B.need(body[0] === voter && (await W.signed(voter, id, sig)));
    await B.receipt(e, r, W.hex(id));
    ticket = r;
    revision = B.number(body[1]) + 1;
  } catch {
    throw Error("invalid-status");
  }
}
async function checkReturn() {
  const last = await request("/status", await B.statusRequest(e, credential));
  ticket = null;
  revision = 1;
  if (last === pendingArchive) {
    await resume("", true);
    return false;
  }
  if (last) await confirmStatus(credential.voter, last);
  return true;
}

function pendingElsewhere(access: Credential) {
  clear();
  async function check() {
    const last = await request("/status", await B.statusRequest(e, access));
    if (last === pendingArchive) return pendingElsewhere(access);
    if (!last) throw Error("invalid-status");
    await confirmStatus(access.voter, last);
    receiptPage(ticket, false);
  }
  setPage({
    tab: "vote",
    title: "Receipt pending",
    step: "Delivery check",
    description:
      "An independent archive still needs to confirm it has a copy of the encrypted ballot. There is no signed receipt yet.",
    body: () => (
      <>
        <p class="notice">
          There’s no saved retry in this browser. Retry from the device you used to send your
          ballot, or check here again. If the wait continues, contact the organizer.
        </p>
        <div class="actions">
          <Do action={check} progress="Checking for a signed receipt…">
            Check again
          </Do>
        </div>
      </>
    ),
  });
}
function offerPasskey(file: unknown[], phrase: string) {
  async function saveKey() {
    await V.save(e.pin, e.title, file, phrase);
    await resume("Your voting key is protected by a passkey in this browser.");
  }
  setPage({
    tab: "vote",
    title: "Make it easier to return",
    step: "Optional",
    description:
      "A passkey lets you unlock this election’s voting key here with your usual device unlock.",
    body: () => (
      <>
        <p class="notice">
          Use this only on a personal device. This browser keeps a protected copy. Keep your
          original file and passphrase somewhere safe in case you lose the device or clear your
          browser data.
        </p>
        <div class="actions">
          <Do progress="Waiting for your passkey…" action={saveKey} fallback="passkey-unavailable">
            Save with a passkey
          </Do>
          <Do kind="secondary" action={() => resume()}>
            Skip for now
          </Do>
        </div>
      </>
    ),
  });
}
async function resume(notice = "", waiting = false) {
  const pending = local("getItem");
  if (pending) {
    let packet;
    try {
      packet = JSON.parse(pending);
      B.need(
        packet[0][0] === credential.voter &&
          (await W.signed(credential.voter, await B.tracker(e, packet[0]), packet[1])),
      );
    } catch {
      throw Error("corrupt-pending");
    }
    return retry(packet, waiting);
  }
  if (waiting) return pendingElsewhere(credential);
  marks = e.contests.map(() => -1);
  mark(notice);
}

function mark(notice = "", focusIndex?: number) {
  draft = undefined;
  async function prepare() {
    const skipped = marks.indexOf(-1);
    if (skipped >= 0) invalid(el("race-" + skipped).querySelector("input"), "missing-choice");
    draft = await B.prepare(e, credential.voter, revision, marks);
    await B.checkBody(e, draft.body);
    review();
  }
  setPage({
    tab: "vote",
    title: e.title,
    step: "Step 1 of 3 · Mark your ballot",
    focusIndex,
    description:
      "Choose one option for each contest. You’ll review your choices before you send them.",
    body: () => (
      <>
        <Show when={notice}>
          <p class="notice">{notice}</p>
        </Show>
        <Show when={ticket}>
          <p class="warning">
            Your voting key has been used to send a ballot. Sending another will replace it. If you
            don’t recognize that ballot, save the receipt and contact the organizer.
          </p>
          <div class="actions">
            <Do kind="secondary" action={() => saveReceipt(ticket)}>
              Save previous receipt
            </Do>
          </div>
        </Show>
        <p class="help">Voting closes {closes()}.</p>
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
                      checked={marks[i()] === j()}
                      onChange={() => {
                        marks[i()] = j();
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
          <Do progress="Sealing your choices on this device…" action={prepare}>
            Review ballot
          </Do>
        </div>
      </>
    ),
  });
}
function review() {
  async function cast() {
    const packet = await B.authorize(e, credential, draft.body);
    // Persist the exact authorized bytes before any network send.
    local("setItem", JSON.stringify(packet));
    retry(packet);
    await send(packet);
  }
  async function challenge() {
    const old = draft;
    draft = undefined;
    try {
      await B.challengeDraft(e, old, marks);
    } catch {
      clear();
      setPage({
        tab: "vote",
        title: "The draft failed its check",
        description: "You have not sent this draft. Contact your organizer before trying again.",
        body: () => null,
      });
      throw Error("invalid-draft");
    }
    mark(
      "The draft matched your choices and was discarded. Review again to prepare a fresh ballot.",
    );
  }
  setPage({
    tab: "vote",
    title: "Review your choices",
    description: e.title,
    step: "Step 2 of 3 · Review",
    body: () => (
      <>
        <For each={e.contests}>
          {(race, i) => (
            <div class="review-row">
              <p>{race.name}</p>
              <div class="inline">
                <strong>{race.choices[marks[i()]]}</strong>
                <Do kind="text" label={"Edit " + race.name} action={() => mark("", i())}>
                  Edit
                </Do>
              </div>
            </div>
          )}
        </For>
        {revision > 1 ? (
          <p class="warning">
            Casting this ballot replaces your earlier ballot. Only the latest accepted ballot
            counts.
          </p>
        ) : (
          <p class="help">
            Your ballot is still on this device. Cast it to send your encrypted choices.
          </p>
        )}
        <div class="actions">
          <Do action={cast} progress="Sending your encrypted ballot…" fallback="retry">
            {revision > 1 ? "Cast replacement" : "Cast ballot"}
          </Do>
        </div>
        <details>
          <summary>How can I check the encryption?</summary>
          <p>
            You can open this draft on your device to check it against your choices. The draft will
            be discarded. You’ll need to review a fresh one to cast.
          </p>
          <div class="actions">
            <Do kind="secondary" action={challenge} progress="Checking your draft…">
              Check and discard draft
            </Do>
          </div>
        </details>
      </>
    ),
  });
}
function retry(packet: Packet, waiting = false) {
  clear();
  function forget() {
    if (
      !confirm(
        "This removes the retry from this browser. It cannot cancel a ballot the service has accepted. Continue?",
      )
    )
      return;
    local("removeItem", undefined, packet[0][0]);
    start();
  }
  setPage({
    tab: "vote",
    title: waiting ? "Receipt pending" : "Confirm your return",
    step: "Delivery check",
    description: waiting
      ? "An independent archive still needs to confirm it has a copy of your encrypted ballot. There is no signed receipt yet."
      : "Your device saved the encrypted ballot. Retrying sends the same ballot and asks for its original receipt.",
    body: () => (
      <>
        <Show when={waiting}>
          <p class="notice">
            Your saved ballot is still here. Retry to get your receipt. This won’t create a second
            vote.
          </p>
        </Show>
        <div class="actions">
          <Do action={() => send(packet)} progress="Checking the saved ballot…" fallback="retry">
            Retry return
          </Do>
          <Show when={!waiting}>
            <Do kind="text" action={forget}>
              Forget saved return
            </Do>
          </Show>
        </div>
      </>
    ),
  });
}
async function send(packet) {
  const id = W.hex(await B.tracker(e, packet[0]));
  let r;
  try {
    r = await request("/cast", packet);
  } catch (err) {
    if (err.message === "connection") throw Error("retry");
    throw err;
  }
  if (r === pendingArchive) return retry(packet, true);
  await B.receipt(e, r, id);
  ticket = r;
  let retryLeft = false;
  try {
    local("removeItem", undefined, packet[0][0]);
  } catch {
    retryLeft = true;
  }
  receiptPage(r, retryLeft);
}

function receiptPage(r: Receipt, retryLeft: boolean) {
  clear();
  setPage({
    tab: "vote",
    title: "Ballot received",
    step: "Step 3 of 3 · Receipt",
    description:
      "Save your signed receipt. It confirms that the service accepted this ballot. Check it again after the count to see whether your vote counted.",
    body: () => (
      <>
        <Show when={retryLeft}>
          <p class="warning">
            A retry copy remains on this device. Sending the same copy again will retrieve this
            receipt.
          </p>
        </Show>
        <p class="help">
          {e.title} · {new Date(+r[2] * 1000).toLocaleString()}
        </p>
        <div class="actions">
          <Do action={() => saveReceipt(r)}>Save receipt</Do>
        </div>
        <p class="help">
          Keep the file private. It doesn’t contain your choices, but someone with it can see
          whether you replaced this ballot.
        </p>
        <details>
          <summary>Receipt details</summary>
          <p>
            The tracker lets you identify this encrypted ballot in the public record. Keep the full
            signed file for verification.
          </p>
          <code>{r[3]}</code>
        </details>
        <div class="actions">
          <Do kind="secondary" action={verify}>
            Check after the count
          </Do>
          <Do
            kind="text"
            action={() => {
              fingerprint = "";
              start();
            }}
          >
            Finish
          </Do>
        </div>
      </>
    ),
  });
}
async function* textChunks(stream) {
  const reader = stream
    .pipeThrough(new TextDecoderStream("utf-8", { fatal: true, ignoreBOM: true }))
    .getReader();
  try {
    for (;;) {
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
  const r = el<HTMLInputElement>("receipt").files.length
    ? await load("receipt", "receipt-file")
    : ticket;
  if (el<HTMLInputElement>("receipt").files.length && (!Array.isArray(r) || r.length !== 5))
    invalid(el("receipt"), "receipt-file");
  const file = el<HTMLInputElement>("record").files[0];
  if (!file && offline) invalid(el("record"), "record-file");
  const res = file ? null : await fetch("/record", { cache: "no-store" });
  if (res && !res.ok) throw Error("unavailable");
  let config;
  async function* lines() {
    let received = 0;
    for await (const line of C.lines(textChunks(file ? file.stream() : res.body))) {
      if (config === undefined) config = JSON.parse(line)[1];
      if (line.startsWith('["cast",') && ++received % 25 === 0)
        el("progress").textContent = "Checking ballot " + received + " on this device…";
      yield line;
    }
  }
  const result = await C.recount(expected, lines(), r);
  const ballot = await B.election(expected, config);
  fingerprint = expected;
  ticket = r;
  showResult(result, ballot, !!file);
}
function verify() {
  clear();
  setPage({
    tab: "verify",
    title: "Check a receipt",
    description:
      "After the count, your device can check what happened to your ballot. Without a receipt you can still check the totals.",
    body: () => (
      <>
        <Show when={offline}>
          <p class="notice">You’re using the offline checker. Your files stay on this device.</p>
        </Show>
        <PinField />
        <Show when={ticket}>
          <p class="notice">Your most recent receipt is selected.</p>
          <div class="actions">
            <Do
              kind="text"
              action={() => {
                fingerprint = el<HTMLTextAreaElement>("pin").value;
                ticket = undefined;
                verify();
              }}
            >
              Clear selected receipt
            </Do>
          </div>
        </Show>
        <Field
          id="receipt"
          label={ticket ? "Choose a different receipt" : "Receipt file (optional)"}
        />
        <Field
          id="record"
          label={offline ? "Election record" : "Saved election record (optional)"}
        />
        <p class="help">
          {offline
            ? "Choose the full record you downloaded after the count."
            : "Leave the record empty to check the published count from this website."}
        </p>
        <div class="actions">
          <Do
            action={checkResult}
            progress="Checking each ballot and the totals on this device…"
            fallback="record"
          >
            Check result
          </Do>
        </div>
        <PinHelp />
      </>
    ),
  });
}
function showResult(result: Result, ballot: Election, fromFile: boolean) {
  const [title, explanation] = {
    counted: [
      "Your ballot counted",
      "This receipt matches a ballot included in the verified totals.",
    ],
    superseded: [
      "A later ballot replaced this one",
      "The ballot on this receipt was received. A later one from the same voting key counted instead. If you didn’t replace your ballot, contact the organizer.",
    ],
    "outside-close": [
      "Your receipt is missing from the count",
      "The service accepted this ballot, but the public record ends before it appears.",
    ],
    "slot-conflict": [
      "Your receipt conflicts with the count",
      "A different ballot appears in the place on your signed receipt.",
    ],
    "not-requested": [
      "The totals checked out",
      "The public record matches these totals. Add a signed receipt to check an individual ballot.",
    ],
  }[result.receipt];

  const problem = ["outside-close", "slot-conflict"].includes(result.receipt);
  const plural = (n: number, s: string) => n + " " + s + (n === 1 ? "" : "s");
  let offset = 0;
  const rows = ballot.contests.map((race) => ({
    name: race.name,
    choices: race.choices.map((name) => ({ name, total: result.totals[offset++] })),
  }));
  setPage({
    tab: "verify",
    title,
    description: explanation,
    body: () => (
      <>
        <Show when={problem}>
          <p class="warning">
            Keep the signed receipt and election record. Contact the election organizer to report
            this problem. Never send your private key or passphrase.
          </p>
          <div class="actions">
            <Do kind="secondary" action={() => saveReceipt(ticket)}>
              Save receipt
            </Do>
          </div>
        </Show>
        <h2>{ballot.title}</h2>
        <p class="small">
          {plural(result.turnout, "voter")} · {plural(result.admissions, "ballot")} received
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
              Download the election record
            </a>
          </div>
        </Show>
        <details>
          <summary>What was checked?</summary>
          <p>
            Your device checked which voting keys were registered, the signatures and encrypted
            ballots, and which replacements counted. It also checked the witnesses’ closing record
            and the proofs for the final totals.
          </p>
          <p>Compare this closing code with an independent copy of the record.</p>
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
            Check another receipt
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
    const p = el<HTMLInputElement>("newpass"),
      repeat = el<HTMLInputElement>("repeat");
    if (p.value.length < 12) invalid(p, "passphrase-too-short");
    if (p.value !== repeat.value) invalid(repeat, "different-passphrases");
    const file = await B.register(p.value);
    p.value = repeat.value = "";
    setPage({
      tab: "enroll",
      title: "Save both files",
      description:
        "One file is private. The other is safe to send to the person registering voters.",
      body: () => <Backups file={file} />,
    });
  }
  setPage({
    tab: "enroll",
    title: "Set up a voting key",
    description:
      "Create a fresh key only if the organizer asked you to register. Creating a key does not add you to the voter list.",
    body: () => (
      <>
        <Show when={organizer()}>
          {(url) => (
            <p class="notice">
              If you received an invitation, open it to enroll. If your organizer asked for your
              account code,{" "}
              <a href={new URL("/register", url()).href} target="_blank" rel="noreferrer noopener">
                get your account code
              </a>{" "}
              before making a key.
            </p>
          )}
        </Show>
        <Field id="newpass" label="New passphrase" password="new-password" />
        <p class="help">
          Use at least 12 characters. Keep the passphrase in a password manager or somewhere
          separate from your key file.
        </p>
        <Field
          id="repeat"
          label="Confirm passphrase"
          password="new-password"
          onEnter={() => void run("Creating your voting key on this device…", createKey)}
        />
        <div class="actions">
          <Do action={createKey} progress="Creating your voting key on this device…">
            Create key
          </Do>
        </div>
        <details>
          <summary>Already have a key?</summary>
          <p>
            Use the file and passphrase you saved for this election. A new key can’t recover or
            replace a registered one. If you’ve lost your original, contact the organizer.
          </p>
        </details>
      </>
    ),
  });
}
function Backups(props: { file: Awaited<ReturnType<typeof B.register>> }) {
  const [privateSaved, setPrivateSaved] = createSignal(false),
    [publicSaved, setPublicSaved] = createSignal(false);
  return (
    <>
      <h2>1. Keep your voting key</h2>
      <p>
        Save this encrypted file somewhere private. You’ll need it and your passphrase to vote on
        another device. No one here can recover a lost passphrase.
      </p>
      <div class="actions">
        <Do
          unsaved={!privateSaved()}
          action={() => {
            save("safevote-key", props.file);
            setPrivateSaved(true);
          }}
        >
          Save encrypted key
        </Do>
      </div>
      <h2>2. Send your public key</h2>
      <p>
        Give the organizer only the public file. Wait for confirmation that you’ve been added to the
        election.
      </p>
      <div class="actions">
        <Do
          kind="secondary"
          unsaved={!publicSaved()}
          action={() => {
            save("safevote-public", props.file[1]);
            setPublicSaved(true);
          }}
        >
          Save public key
        </Do>
      </div>
      <details>
        <summary>View the public key</summary>
        <code class="compact">{props.file[1]}</code>
      </details>
      <Show when={vaultAvailable()}>
        <p class="help">
          When you open your ballot, you can use a passkey to protect a copy in this browser.
        </p>
      </Show>
    </>
  );
}
render(Desk, desk);
function navigate(action) {
  if (busy()) return;
  if (
    desk.querySelector("[data-unsaved]") &&
    !confirm("Have you saved both files? Leaving now clears this page’s copy.")
  )
    return;
  if (
    marks?.some((m) => m >= 0) &&
    !confirm("Leave your ballot? Your unsent choices will be cleared.")
  )
    return;
  action();
}
el("vote").onclick = () => navigate(start);
el("verify").onclick = () => navigate(verify);
el("enroll").onclick = () => navigate(enroll);
if (offline) verify();
else {
  const fragment = new URLSearchParams(location.hash.slice(1));
  const code = fragment.get("pin");
  if (code && /^[a-f0-9]{64}$/i.test(code)) fingerprint = code.toLowerCase();
  start();
  if (fingerprint) void run("Checking your election link…", find, "election-pin-mismatch");
  // A trusted notice can also target an already open home screen.
  window.addEventListener("hashchange", () => {
    const link = new URLSearchParams(location.hash.slice(1)).get("pin");
    if (busy() || el("intro").hidden || !link || !/^[a-f0-9]{64}$/i.test(link)) return;
    el<HTMLTextAreaElement>("pin").value = link;
    el("pin").dispatchEvent(new Event("input", { bubbles: true }));
    void run("Checking your election link…", find, "election-pin-mismatch");
  });
  request("/directory")
    .then(({ organizerUrl }) => {
      if (!organizerUrl) return;
      const url = new URL(organizerUrl);
      const local = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
      if (
        url.username ||
        url.password ||
        !(url.protocol === "https:" || (local && url.protocol === "http:"))
      )
        return;
      setOrganizer(url.href);
    })
    .catch(() => {});
}
