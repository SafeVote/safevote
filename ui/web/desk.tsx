import {
  batch,
  createEffect,
  createMemo,
  createSignal,
  For,
  Match,
  onCleanup,
  Show,
  splitProps,
  Switch,
  type JSX,
} from "solid-js";
import { render } from "solid-js/web";
import { Button, buttonVariants, type ButtonProps } from "../components/button.tsx";
import { Panel } from "../components/card.tsx";
import { Choice as ChoiceRow } from "../components/choice.tsx";
import { Masthead } from "../components/masthead.tsx";
import { Progress } from "../components/progress.tsx";
import { i18n } from "../i18n/desk.ts";
import { painted } from "../paint.ts";
import type { Checked, Choice, DeskRequest, ReceiptStatus } from "./practice.ts";

const desk = SafeVoteDesk,
  example = SafeVoteExample;
const pages = ["ballot", "receipt", "result"] as const;
type Page = (typeof pages)[number];
type EvidencePage = Exclude<Page, "ballot">;
type Source = "practice" | "import" | "example";
type PublicRequest = DeskRequest<"remote-receipt"> | DeskRequest<"remote-result">;
type Evidence<Op extends PublicRequest[1]> = {
  req: DeskRequest<Op>;
  verified: Checked<Op>;
  source: Source;
};
type Session = Awaited<ReturnType<typeof desk.Practice.create>>;

const { t, lookup } = i18n;
const titles = {
  ballot: "nav.ballot",
  receipt: "nav.receipt",
  result: "nav.result",
} as const satisfies Record<Page, string>;
type Outcome = "good" | "wait" | "dispute";
const receiptCopy = {
  "in-snapshot": ["receipt.in-snapshot.title", "receipt.in-snapshot.description", "good"],
  "in-close": ["receipt.in-close.title", "receipt.in-close.description", "good"],
  "awaiting-publication": [
    "receipt.awaiting-publication.title",
    "receipt.awaiting-publication.description",
    "wait",
  ],
  "outside-close": ["receipt.outside-close.title", "receipt.outside-close.description", "dispute"],
  "slot-conflict": ["receipt.slot-conflict.title", "receipt.slot-conflict.description", "dispute"],
} as const satisfies Record<ReceiptStatus, readonly [string, string, Outcome]>;
const choices = ["yes", "no"] as const satisfies readonly Choice[];
const choiceLabel = (choice: Choice): string => t(choice === "yes" ? "ballot.yes" : "ballot.no");
// The names practice.ts and both native hosts give the two files a person can save.
const fileNames = {
  receipt: "safevote-receipt.json",
  record: "safevote-closing-history.json",
} as const;
const tabClass =
  "min-w-(--control-height) rounded-none px-0.5 py-2 font-medium text-body hover:bg-transparent hover:text-primary aria-[current=page]:font-bold aria-[current=page]:text-primary";

/** What went wrong, in the terms a person needs to tell one case from another. */
type Kind = "choice" | "file" | "code" | "ended" | "again" | "check" | "draft" | "save" | "device";
/** Where a step ran. It selects the wording of a shared code and the kind of an unlisted one. */
type Context = "practice" | "receipt-file" | "result-file" | "record-file" | "save";
type Where = {
  context: Context;
  /** The control this step read, and the one kind of problem that belongs beside it. */
  field?: string;
  beside?: Kind;
};
type Problem = {
  kind: Kind;
  title: string | undefined;
  message: string;
  advice: string | undefined;
  /** The id of the control the message sits beside. Absent when the whole step failed. */
  field: string | undefined;
};
// Codes from ui/web/verifier.ts, ui/web/practice.ts, the native hosts and this file.
// A `<screen>.<code>` entry overrides the code on that screen.
const kinds: ReadonlyMap<string, Kind> = new Map<string, Kind>([
  ["missing-choice", "choice"],
  ["oversize", "file"],
  ["unreadable", "file"],
  ["wrong-evidence", "file"],
  ["wrong-history", "file"],
  ["voter-receipt", "file"],
  ["is-receipt", "file"],
  ["is-result", "file"],
  ["is-record", "file"],
  ["history.election-pin-mismatch", "file"],
  ["history.close-required", "file"],
  ["invalid-pin", "code"],
  ["code-mismatch", "code"],
  ["practice-closed", "ended"],
  ["prepare-again", "again"],
  ["operation-in-progress", "again"],
  ["no-practice-receipt", "again"],
  ["practice-missing", "again"],
  ["election-pin-mismatch", "check"],
  ["checkpoint-quorum", "check"],
  ["result-quorum", "check"],
  ["invalid-intake-receipt", "check"],
  ["inclusion-proof-needed", "check"],
  ["invalid-inclusion-proof", "check"],
  ["invalid-tally-decryption", "check"],
  ["invalid-turnout", "check"],
  ["close-required", "check"],
  ["inconsistent-history", "check"],
  ["opening-mismatch", "draft"],
  ["verification-unavailable", "device"],
  ["native-verifier-unavailable", "device"],
  ["wrong-verifier-response", "device"],
  ["practice-unavailable", "device"],
  ["invalid-local-request", "device"],
]);
const problemTitles = {
  file: "problem.file.title",
  code: "problem.code.title",
  ended: "problem.ended.title",
  again: "problem.again.title",
  check: "problem.check.title",
  draft: "problem.draft.title",
  save: "problem.save.title",
  device: "problem.device.title",
} as const satisfies Record<Exclude<Kind, "choice">, string>;
// The screen whose wording a file context uses. Its failures are about that file.
const screens: Partial<Record<Context, string>> = {
  "receipt-file": "receipt",
  "result-file": "result",
  "record-file": "history",
};

function explain(cause: unknown, where: Where): Problem {
  const code = cause instanceof Error ? cause.message : "";
  const screen = screens[where.context];
  const scoped = screen === undefined ? undefined : screen + "." + code;
  const listed = (scoped === undefined ? undefined : kinds.get(scoped)) ?? kinds.get(code);
  const kind: Kind =
    listed ?? (where.context === "save" ? "save" : screen === undefined ? "device" : "file");
  const known =
    (scoped === undefined ? undefined : lookup("error." + scoped)) ?? lookup("error." + code);
  // An unlisted failure is a defect or an unexpected reply. Keep its cause visible.
  if (listed === undefined || listed === "device") console.error(cause);
  const fallback =
    kind === "file"
      ? t("problem.file.fallback")
      : kind === "save"
        ? t("problem.save.fallback")
        : t("error.fallback");
  return {
    kind,
    title: kind === "choice" ? undefined : t(problemTitles[kind]),
    message: (listed === undefined ? undefined : known) ?? fallback,
    advice: kind === "check" && screen !== undefined ? t("problem.check.advice") : undefined,
    field: kind === "choice" || kind === where.beside ? where.field : undefined,
  };
}

async function readJSON(file: File): Promise<unknown> {
  if (file.size > 1048576) throw new Error("oversize");
  let text: string;
  try {
    text = await file.text();
  } catch (cause) {
    // The file moved or the device withdrew access after it was chosen.
    throw new Error("unreadable", { cause });
  }
  try {
    return JSON.parse(text);
  } catch (cause) {
    if (cause instanceof SyntaxError) throw new Error("wrong-evidence", { cause });
    throw cause;
  }
}

const otherFiles: ReadonlyMap<unknown, string> = new Map<unknown, string>([
  ["remote-receipt", "is-receipt"],
  ["remote-result", "is-result"],
  ["remote-prefix", "is-record"],
]);
// Only public operations reach the file verifier. A file's own election code is never a trust source.
function publicRequest(data: unknown, page: EvidencePage): PublicRequest {
  // The voter site saves a receipt as five strings. It checks those itself.
  if (Array.isArray(data) && data.length === 5 && data.every((part) => typeof part === "string"))
    throw new Error("voter-receipt");
  if (
    !Array.isArray(data) ||
    data.length !== 4 ||
    data[0] !== "safevote-1" ||
    !Array.isArray(data[2]) ||
    data[2].length !== 2 ||
    typeof data[2][0] !== "string" ||
    !/^[0-9a-f]{64}$/.test(data[2][0])
  )
    throw new Error("wrong-evidence");
  if (data[1] !== "remote-" + page) throw new Error(otherFiles.get(data[1]) ?? "wrong-evidence");
  return [data[0], data[1], [data[2][0], data[2][1]], data[3]];
}

/** The intake signature in a receipt file. It names the receipt whatever record it is checked against. */
function signatureOf(req: DeskRequest<"remote-receipt">): string | undefined {
  const body: unknown = req[3];
  const signed: unknown = Array.isArray(body) ? body[0] : undefined;
  const signature: unknown = Array.isArray(signed) ? signed[2] : undefined;
  return typeof signature === "string" ? signature : undefined;
}

// practice.ts hands a file to a native host whenever the host offers to save it.
const hostSaves = (): boolean =>
  !!(globalThis.webkit?.messageHandlers?.saveEvidence ?? globalThis.SafeVoteAndroid);

const codeValue = (text: string): string => text.replace(/[\s-]+/g, "").toLowerCase();
/** The election code in groups of four, which is how a person reads and compares it. */
const grouped = (code: string): string => (code.match(/.{1,4}/g) ?? []).join(" ");

// Keep mutable signing and ballot material out of the UI. Refresh these flags after failed operations too.
type Status = {
  pin: string;
  sealed: boolean;
  closed: boolean;
  hasReceipt: boolean;
  prepared: boolean;
  issued: boolean;
  /** The signature of the newest receipt, to tell whether it has been saved. */
  latest: string | undefined;
};
function practiceStatus(session?: Session): Status | undefined {
  if (!session) return undefined;
  return {
    pin: session.trust[0],
    sealed: session.sealed,
    closed: !!session.closed,
    hasReceipt: session.receipts.length > 0,
    prepared: !!session.prepared,
    issued: !!session.lastIssued,
    latest: session.receipts.at(-1)?.[2],
  };
}

/** One step of browser history. Back from the review returns to marking with the choice kept. */
type Entry = { page: Page; review: boolean; fromMark: boolean };
const isPage = (value: unknown): value is Page => pages.some((name) => name === value);
function readEntry(state: unknown): Entry | undefined {
  if (typeof state !== "object" || state === null || !("svDesk" in state)) return undefined;
  const page = "page" in state ? state.page : undefined;
  if (!isPage(page)) return undefined;
  return {
    page,
    review: "review" in state && state.review === true,
    fromMark: "fromMark" in state && state.fromMark === true,
  };
}
function hashPage(): Page {
  const name = location.hash.slice(1);
  return isPage(name) ? name : "ballot";
}
function writeEntry(how: "push" | "replace" | "start", entry: Entry): void {
  const state = { svDesk: 1, ...entry };
  try {
    if (how === "push") history.pushState(state, "", "#" + entry.page);
    else if (how === "replace") history.replaceState(state, "", "#" + entry.page);
    else history.replaceState(state, "");
  } catch (cause) {
    // A browser may refuse history changes to a page opened from disk, and Safari
    // limits how many a page makes. The desk then works without Back.
    if (!(cause instanceof DOMException)) throw cause;
  }
}

/** Where focus goes when a step ends: a heading, an element by id, or back where it was. */
type Focus = "heading" | "outcome" | "keep" | { id: string };
const heading = (): HTMLElement | null => document.getElementById("heading");
function control(id: string): HTMLElement | null {
  const node = document.getElementById(id);
  if (!node || node.matches("input, textarea, button, [tabindex]")) return node;
  return node.querySelector<HTMLElement>("input, textarea, button");
}
function moveFocus(focus: Focus, before?: Element | null): void {
  queueMicrotask(() => {
    if (focus === "heading") {
      heading()?.focus({ preventScroll: true });
      window.scrollTo(0, 0);
      return;
    }
    const kept =
      before instanceof HTMLElement && before.isConnected && !before.matches(":disabled")
        ? before
        : undefined;
    const target =
      focus === "keep" ? kept : control(focus === "outcome" ? "outcome-title" : focus.id);
    (target ?? heading())?.focus();
  });
}

function Sign(props: { kind: "good" | "wait" | "problem" | "note" }) {
  return (
    <svg
      class="sign"
      aria-hidden="true"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-width="2"
      stroke-linecap="round"
      stroke-linejoin="round"
    >
      <Switch>
        <Match when={props.kind === "good"}>
          <circle cx="12" cy="12" r="9.5" />
          <path d="m7.5 12.5 3 3 6-7" />
        </Match>
        <Match when={props.kind === "problem"}>
          <path d="M12 3 22 20.5H2Z" />
          <path d="M12 10v4.5m0 3v.01" />
        </Match>
        <Match when={props.kind === "wait"}>
          <circle cx="12" cy="12" r="9.5" />
          <path d="M12 7v5.5l3.5 2" />
        </Match>
        <Match when={props.kind === "note"}>
          <circle cx="12" cy="12" r="9.5" />
          <path d="M12 11v6m0-9.5v.01" />
        </Match>
      </Switch>
    </svg>
  );
}

function Desk() {
  let session: Session | undefined;
  const [practice, setPractice] = createSignal<Status>();
  // A screen that needs the practice election is only reachable once one exists.
  const active = (): Session => {
    if (!session) throw new Error("practice-missing");
    return session;
  };
  const [page, setPage] = createSignal<Page>(hashPage());
  const [stage, setStage] = createSignal<"mark" | "review" | "challenged">("mark");
  const [selected, setSelected] = createSignal<Choice>();
  const [receipt, setReceipt] = createSignal<Evidence<"remote-receipt">>();
  const [result, setResult] = createSignal<Evidence<"remote-result">>();
  const [pending, setPending] = createSignal<PublicRequest>();
  const [progress, setProgress] = createSignal("");
  const [problem, setProblem] = createSignal<Problem>();
  // A result that arrives with a new screen. Focus goes to the heading, so the result is spoken.
  const [announcement, setAnnouncement] = createSignal("");
  // The receipt screen opens as the third voting step straight after a cast.
  const [received, setReceived] = createSignal(false);
  const [restarting, setRestarting] = createSignal(false);
  // The files handed to the browser or the host for saving, and the newest receipt among them.
  const [savedFiles, setSavedFiles] = createSignal<readonly object[]>([]);
  const [savedSignature, setSavedSignature] = createSignal<string>();
  const saved = (file: object) => savedFiles().includes(file);
  const markSaved = (file: object) => setSavedFiles((files) => [...files, file]);
  const busy = () => !!progress();
  const reviewing = () => stage() === "review" && !!practice()?.prepared;
  // A second ballot from the same practice voter replaces the first.
  const replacing = () => !!practice()?.hasReceipt;
  const unsavedReceipt = () => {
    const latest = practice()?.latest;
    return latest !== undefined && latest !== savedSignature();
  };
  const current = (): Entry => ({
    page: page(),
    review: page() === "ballot" && reviewing(),
    fromMark: false,
  });

  function show(next: Page) {
    batch(() => {
      setPage(next);
      setProblem(undefined);
      setAnnouncement("");
      setPending(undefined);
      setReceived(false);
      setRestarting(false);
    });
  }
  function navigate(next: Page) {
    if (busy()) return;
    if (next !== page()) {
      show(next);
      writeEntry("push", current());
    }
    moveFocus("heading");
  }
  /** Shows what a history entry names. Returns whether the screen changed. */
  function apply(entry: Entry): boolean {
    const before = current();
    batch(() => {
      if (entry.page !== page()) show(entry.page);
      if (entry.page === "ballot" && !entry.review && stage() === "review") {
        session?.discard();
        setPractice(practiceStatus(session));
        setStage("mark");
      }
    });
    const after = current();
    return before.page !== after.page || before.review !== after.review;
  }
  // Back or Forward during a running step takes effect when the step ends.
  let arrivedWhileBusy = false;
  function arrive() {
    if (busy()) {
      arrivedWhileBusy = true;
      return;
    }
    const entry = readEntry(history.state) ?? { page: hashPage(), review: false, fromMark: false };
    const changed = apply(entry);
    // A review entry whose draft is gone shows the marking screen. Make the entry say so.
    if (entry.review !== current().review) writeEntry("replace", current());
    if (changed) moveFocus("heading");
  }
  /** Returns from the review to marking. The choice stays selected and the draft is discarded. */
  function leaveReview(next: "mark" | "challenged") {
    session?.discard();
    batch(() => {
      setPractice(practiceStatus(session));
      setStage(next);
    });
    const entry = readEntry(history.state);
    // The review entry sits on top of the marking entry it came from. Going back removes it.
    if (entry?.review && entry.fromMark) history.back();
    else writeEntry("replace", current());
  }
  writeEntry("start", current());
  // Every screen opens at its heading, also after Back and Forward. Left to itself the
  // browser would scroll to an older position after the heading took focus.
  history.scrollRestoration = "manual";
  window.addEventListener("popstate", arrive);
  // Reloading or leaving clears the practice election, the marked choice and an unsaved receipt.
  const guard = (event: BeforeUnloadEvent) => {
    if (!unsavedReceipt() && !(selected() && !practice()?.sealed)) return;
    event.preventDefault();
    // Chrome before 119 asks only when the legacy property is set.
    event.returnValue = true;
  };
  window.addEventListener("beforeunload", guard);
  onCleanup(() => {
    window.removeEventListener("popstate", arrive);
    window.removeEventListener("beforeunload", guard);
  });

  type Operation = () => Promise<Focus | void> | Focus | void;
  // Event handlers start work without awaiting it. A failure is shown beside its control or under the heading.
  const run = (message: string, operation: Operation, where: Where): void => {
    void attempt(message, operation, where);
  };
  async function attempt(message: string, operation: Operation, where: Where) {
    if (busy()) return;
    const before = document.activeElement;
    batch(() => {
      setProblem(undefined);
      setAnnouncement("");
      setProgress(message);
    });
    let focus: Focus = "keep";
    try {
      // Checks keep the page's one thread busy. Let the message be drawn first.
      await painted();
      focus = (await operation()) ?? "keep";
    } catch (cause) {
      const found = explain(cause, where);
      setProblem(found);
      focus = { id: found.field ?? "problem-title" };
    } finally {
      batch(() => {
        setPractice(practiceStatus(session));
        setProgress("");
      });
      if (arrivedWhileBusy) {
        arrivedWhileBusy = false;
        arrive();
      }
      moveFocus(focus, before);
    }
  }
  /** Names the next part of a running step and lets the browser draw it. */
  async function step(message: string): Promise<void> {
    setProgress(message);
    await painted();
  }
  /** Reports a problem found before any work started. */
  function refuse(code: string, where: Where) {
    const found = explain(new Error(code), where);
    setProblem(found);
    moveFocus({ id: found.field ?? "problem-title" });
  }
  const besideField = (field: string) => {
    const found = problem();
    return found?.field === field ? found : undefined;
  };

  function Action(props: ButtonProps) {
    const [local, rest] = splitProps(props, ["disabled"]);
    return <Button disabled={busy() || local.disabled} {...rest} />;
  }

  // The step label is part of the heading, so it is read out when the heading takes focus.
  function Heading(props: { step?: string; title: string; description: string }) {
    createEffect(() => {
      document.title = t("title.page", { title: props.title });
    });
    return (
      <>
        <h1 id="heading" tabindex="-1">
          <Show when={props.step}>
            <span class="step">{props.step}</span>{" "}
          </Show>
          <span>{props.title}</span>
        </h1>
        <p class="description">{props.description}</p>
      </>
    );
  }

  function FieldProblem(props: { field: string }) {
    return (
      <Show when={besideField(props.field)} keyed>
        {(found) => (
          <p id={props.field + "-error"} class="field-problem" role="alert">
            <Sign kind="problem" />
            <span>
              <Show when={found.title}>
                <strong>{found.title}</strong>
              </Show>
              {found.message}
            </span>
          </p>
        )}
      </Show>
    );
  }
  function StepProblem() {
    return (
      <Show when={problem()?.field === undefined ? problem() : undefined} keyed>
        {(found) => (
          <section class="problem" role="alert" aria-labelledby="problem-title">
            <h2 id="problem-title" tabindex="-1">
              <Sign kind="problem" />
              <span>{found.title}</span>
            </h2>
            <p>{found.message}</p>
            <Show when={found.advice}>
              <p>{found.advice}</p>
            </Show>
          </section>
        )}
      </Show>
    );
  }

  function resetPractice() {
    session = undefined;
    batch(() => {
      setPractice(undefined);
      setReceipt(undefined);
      setResult(undefined);
      setSelected(undefined);
      setSavedFiles([]);
      setSavedSignature(undefined);
      setStage("mark");
      show("ballot");
    });
    writeEntry("replace", current());
    moveFocus("heading");
  }

  async function showRequest(req: PublicRequest, source: Source) {
    if (req[1] === "remote-receipt") {
      const verified = await desk.evaluate(req);
      if (!Object.hasOwn(receiptCopy, verified.status)) throw new Error("wrong-verifier-response");
      setReceipt({ req, verified, source });
    } else {
      setResult({ req, verified: await desk.evaluate(req), source });
    }
    setPending(undefined);
  }
  function clearEvidence(shown: EvidencePage) {
    batch(() => {
      if (shown === "receipt") {
        setReceipt(undefined);
        setReceived(false);
      } else setResult(undefined);
      setPending(undefined);
    });
  }

  async function checkCast(recording: boolean): Promise<Focus> {
    const req = await active().cast();
    if (recording) await step(t("progress.cast.check"));
    await showRequest(req, "practice");
    batch(() => {
      setPractice(practiceStatus(session));
      setSelected(undefined);
      setStage("mark");
      setResult(undefined);
      setPage("receipt");
      setReceived(true);
    });
    // The cast draft is spent. Back from the receipt returns to marking, not to its review.
    writeEntry("replace", current());
    return "heading";
  }

  function MarkBallot() {
    const review = () => {
      const choice = selected();
      if (!choice) {
        refuse("missing-choice", { context: "practice", field: "choice" });
        return;
      }
      run(
        session ? t("progress.prepare") : t("progress.setup"),
        async (): Promise<Focus> => {
          if (!session) {
            session = await desk.Practice.create();
            await step(t("progress.prepare.second"));
          }
          await session.prepare(choice);
          batch(() => {
            setPractice(practiceStatus(session));
            setStage("review");
          });
          writeEntry("push", { ...current(), fromMark: true });
          return "heading";
        },
        { context: "practice" },
      );
    };
    return (
      <>
        <Heading
          step={t("step.mark")}
          title={t("ballot.election")}
          description={t("mark.description")}
        />
        <StepProblem />
        <Show when={stage() === "challenged"}>
          <section class="note" aria-labelledby="challenged-title">
            <h2 id="challenged-title">
              <Sign kind="good" />
              <span>{t("mark.challenged.title")}</span>
            </h2>
            <p>{t("mark.challenged.body")}</p>
          </section>
        </Show>
        <Show when={practice()?.hasReceipt}>
          <p class="note">
            <Sign kind="note" />
            <span>{t("mark.replaces")}</span>
          </p>
        </Show>
        <fieldset
          id="choice"
          role="radiogroup"
          aria-labelledby="question"
          aria-required="true"
          aria-invalid={besideField("choice") ? "true" : undefined}
          aria-describedby={besideField("choice") ? "choice-error" : undefined}
          disabled={busy()}
        >
          <legend id="question">{t("ballot.question")}</legend>
          <For each={choices}>
            {(choice) => (
              <ChoiceRow
                name="choice"
                value={choice}
                checked={selected() === choice}
                onChange={() => {
                  setSelected(choice);
                  if (besideField("choice")) setProblem(undefined);
                }}
              >
                {choiceLabel(choice)}
              </ChoiceRow>
            )}
          </For>
          <FieldProblem field="choice" />
        </fieldset>
        <div class="actions">
          <Action id="review" class="grow" onClick={review}>
            {t("mark.review")}
          </Action>
        </div>
      </>
    );
  }

  function ReviewBallot() {
    const challenge = () =>
      run(
        t("progress.challenge"),
        async (): Promise<Focus> => {
          try {
            await active().challenge();
          } catch (cause) {
            // The draft is discarded before it is opened, whatever the check then finds.
            leaveReview("mark");
            throw cause;
          }
          leaveReview("challenged");
          setAnnouncement(t("mark.challenged.announce"));
          return "heading";
        },
        { context: "practice" },
      );
    return (
      <>
        <Heading
          step={t("step.review")}
          title={t("review.title")}
          description={t("ballot.election")}
        />
        <StepProblem />
        <div class="review-row">
          <p>{t("ballot.question")}</p>
          <div class="pair">
            <strong>{choiceLabel(selected() === "yes" ? "yes" : "no")}</strong>
            <Action
              variant="link"
              class="min-w-(--control-height)"
              onClick={() => {
                leaveReview("mark");
                moveFocus("heading");
              }}
            >
              {t("review.edit")}
            </Action>
          </div>
        </div>
        <Show when={replacing()} fallback={<p class="help">{t("review.stillHere")}</p>}>
          <p class="caution">
            <Sign kind="note" />
            <span>{t("review.replaces")}</span>
          </p>
        </Show>
        <div class="actions">
          <Action
            class="grow"
            onClick={() => run(t("progress.cast"), () => checkCast(true), { context: "practice" })}
          >
            {t(replacing() ? "review.castReplacement" : "review.cast")}
          </Action>
        </div>
        <details class="more">
          <summary>{t("review.challenge.summary")}</summary>
          <p>{t("review.challenge.body")}</p>
          <div class="actions">
            <Action variant="outline" class="grow" onClick={challenge}>
              {t("review.challenge.action")}
            </Action>
          </div>
        </details>
      </>
    );
  }

  function ClosedBallot() {
    return (
      <>
        <Heading title={t("closed.title")} description={t("closed.description")} />
        <StepProblem />
        <Show
          when={restarting()}
          fallback={
            <div class="actions">
              <Action onClick={() => navigate("result")}>{t("closed.view")}</Action>
              <Action
                variant="outline"
                onClick={() => {
                  setRestarting(true);
                  moveFocus({ id: "restart-title" });
                }}
              >
                {t("closed.restart")}
              </Action>
            </div>
          }
        >
          <section class="caution" aria-labelledby="restart-title">
            <h2 id="restart-title" tabindex="-1">
              <Sign kind="note" />
              <span>{t("restart.title")}</span>
            </h2>
            <p>{t("restart.body")}</p>
            <Show when={unsavedReceipt()}>
              <p>
                <strong>{t("restart.unsaved")}</strong>
              </p>
            </Show>
            <div class="actions">
              <Action onClick={resetPractice}>{t("restart.confirm")}</Action>
              <Action
                variant="outline"
                onClick={() => {
                  setRestarting(false);
                  moveFocus("heading");
                }}
              >
                {t("restart.cancel")}
              </Action>
            </div>
          </section>
        </Show>
      </>
    );
  }

  function Ballot() {
    return (
      <Switch fallback={<MarkBallot />}>
        <Match when={practice()?.sealed}>
          <ClosedBallot />
        </Match>
        <Match when={stage() === "review" && practice()?.issued && !practice()?.prepared}>
          <Heading title={t("issued.title")} description={t("issued.description")} />
          <StepProblem />
          <div class="actions">
            <Action
              onClick={() =>
                run(t("progress.checkReceipt"), () => checkCast(false), { context: "practice" })
              }
            >
              {t("issued.action")}
            </Action>
          </div>
        </Match>
        <Match when={reviewing()}>
          <ReviewBallot />
        </Match>
      </Switch>
    );
  }

  // The visible text is the accessible name: the label wraps its own file input.
  function FileAction(props: {
    id: string;
    label: string;
    where: Where;
    read: (file: File) => Promise<Focus>;
  }) {
    return (
      <label class={buttonVariants({ variant: "outline", class: "file-button" })}>
        {props.label}
        <input
          id={props.id}
          type="file"
          accept=".json,application/json"
          class="sr-only"
          disabled={busy()}
          aria-invalid={besideField(props.id) ? "true" : undefined}
          aria-describedby={besideField(props.id) ? props.id + "-error" : undefined}
          onChange={(e) => {
            const file = e.currentTarget.files?.[0];
            e.currentTarget.value = "";
            if (file) run(t("progress.readEvidence"), () => props.read(file), props.where);
          }}
        />
      </label>
    );
  }

  function TrustPrompt(props: { req: PublicRequest }) {
    const [input, setInput] = createSignal("");
    const fileId = props.req[1] === "remote-receipt" ? "receipt-file" : "result-file";
    const verify = () => {
      const req = props.req,
        pin = codeValue(input());
      run(
        t("progress.checkFingerprint"),
        async (): Promise<Focus> => {
          if (!/^[0-9a-f]{64}$/.test(pin)) throw new Error("invalid-pin");
          if (pin !== req[2][0]) throw new Error("code-mismatch");
          await step(t("progress.checkFile"));
          try {
            await showRequest(req, "import");
          } catch (cause) {
            // The code was right, so the fault is in the file. Typing the code again cannot help.
            setPending(undefined);
            throw cause;
          }
          return "outcome";
        },
        { context: fileId, field: "expected-pin", beside: "code" },
      );
    };
    const described = () =>
      "trust-body expected-pin-hint" + (besideField("expected-pin") ? " expected-pin-error" : "");
    return (
      <section class="prompt" aria-labelledby="trust-title">
        <h2 id="trust-title">{t("trust.title")}</h2>
        <p id="trust-body">{t("trust.body")}</p>
        <label for="expected-pin">{t("trust.label")}</label>
        <textarea
          id="expected-pin"
          rows={3}
          autocomplete="off"
          autocapitalize="off"
          spellcheck={false}
          disabled={busy()}
          aria-invalid={besideField("expected-pin") ? "true" : undefined}
          aria-describedby={described()}
          value={input()}
          onInput={(e) => setInput(e.currentTarget.value)}
          onKeyDown={(e) => {
            if (e.key !== "Enter" || e.shiftKey || e.isComposing) return;
            e.preventDefault();
            verify();
          }}
        />
        <div class="hints">
          <p id="expected-pin-hint" class="help">
            {t("trust.hint")}
          </p>
          <output class="help count" aria-live="off">
            {t("trust.count", { count: codeValue(input()).length })}
          </output>
        </div>
        <FieldProblem field="expected-pin" />
        <div class="actions">
          <Action onClick={verify}>{t("trust.verify")}</Action>
          <Action
            variant="link"
            onClick={() => {
              setPending(undefined);
              setProblem(undefined);
              moveFocus({ id: fileId });
            }}
          >
            {t("trust.cancel")}
          </Action>
        </div>
        <details class="more">
          <summary>{t("trust.help.summary")}</summary>
          <p>{t("trust.help.body")}</p>
        </details>
      </section>
    );
  }

  function EvidenceActions(props: { page: EvidencePage; shown: boolean }) {
    const fileId = props.page + "-file";
    const context = props.page === "receipt" ? "receipt-file" : "result-file";
    const load = async (file: File): Promise<Focus> => {
      const req = publicRequest(await readJSON(file), props.page);
      clearEvidence(props.page);
      if (req[2][0] !== example.trust[0] && req[2][0] !== practice()?.pin) {
        setPending(req);
        return { id: "expected-pin" };
      }
      await step(t("progress.checkFile"));
      await showRequest(req, "import");
      return "outcome";
    };
    const checkExample = () =>
      run(
        t("progress.checkEvidence"),
        async (): Promise<Focus> => {
          clearEvidence(props.page);
          const req = publicRequest(
            ["safevote-1", "remote-" + props.page, example.trust, example[props.page]],
            props.page,
          );
          await showRequest(req, "example");
          return "outcome";
        },
        { context: "practice" },
      );
    return (
      <div class={props.shown ? "more" : undefined}>
        <Show when={props.shown}>
          <h2>
            {t(props.page === "receipt" ? "evidence.other.receipt" : "evidence.other.result")}
          </h2>
        </Show>
        <div class="actions">
          <FileAction
            id={fileId}
            label={t(
              props.page === "receipt" ? "evidence.import.receipt" : "evidence.import.result",
            )}
            where={{ context, field: fileId, beside: "file" }}
            read={load}
          />
          <Action variant="outline" onClick={checkExample}>
            {t(props.page === "receipt" ? "evidence.example.receipt" : "evidence.example.result")}
          </Action>
        </div>
        <FieldProblem field={fileId} />
        <Show when={pending()} keyed>
          {(req) => <TrustPrompt req={req} />}
        </Show>
      </div>
    );
  }

  // Whether a file was handed to the browser or to the host’s save dialog.
  function SavedLine(props: { file: object; name: string }) {
    return (
      <output class="saved">
        <Show when={saved(props.file)}>
          <Sign kind="good" />
          <span>{t(hostSaves() ? "saved.native" : "saved.web", { file: props.name })}</span>
        </Show>
      </output>
    );
  }

  function VerifiedReceipt(props: { evidence: Evidence<"remote-receipt"> }) {
    const { req, source, verified } = props.evidence;
    const [title, description, outcome] = receiptCopy[verified.status];
    const open = verified.status === "in-snapshot" || verified.status === "awaiting-publication";
    const own = () => source === "practice" && practice()?.pin === verified.electionPin;
    const closedHere = () => !!practice()?.closed && practice()?.pin === verified.electionPin;
    const [copied, setCopied] = createSignal<"copied" | "manual">();
    const applyHistory = async (history: unknown): Promise<Focus> => {
      const checked = await desk.updateReceipt(req, history);
      if (!Object.hasOwn(receiptCopy, checked.verified.status))
        throw new Error("wrong-verifier-response");
      setReceipt({ ...checked, source });
      return "outcome";
    };
    const save = () =>
      run(
        t("progress.saveReceipt"),
        async (): Promise<Focus> => {
          await desk.saveEvidence(req);
          batch(() => {
            markSaved(req);
            if (own()) setSavedSignature(signatureOf(req));
          });
          return "keep";
        },
        { context: "save" },
      );
    const copyCode = async () => {
      try {
        await navigator.clipboard.writeText(verified.electionPin);
        setCopied("copied");
      } catch {
        // No clipboard here, or the device refused. Select the code so it can be copied by hand.
        const shown = document.getElementById("election-code");
        if (shown) getSelection()?.selectAllChildren(shown);
        setCopied("manual");
      }
    };
    return (
      <>
        <section class="outcome" data-outcome={outcome} aria-labelledby="outcome-title">
          <h2 id="outcome-title" tabindex="-1">
            <Sign kind={outcome === "dispute" ? "problem" : outcome} />
            <span>{t(title)}</span>
          </h2>
          <p>{t(description)}</p>
          <Show when={outcome === "dispute"}>
            <p>{t("receipt.dispute")}</p>
          </Show>
          <p class="help">{t("receipt.position", { number: verified.position + 1 })}</p>
        </section>
        <div class="actions">
          <Show when={open && closedHere()}>
            <Action
              onClick={() =>
                run(
                  t("progress.checkAgainstClose"),
                  () => applyHistory(active().closingHistory()),
                  { context: "practice" },
                )
              }
            >
              {t("receipt.checkClose")}
            </Action>
          </Show>
          <Action
            variant={own() && unsavedReceipt() && !(open && closedHere()) ? "default" : "outline"}
            onClick={save}
          >
            {t(saved(req) ? "receipt.saveAgain" : "receipt.save")}
          </Action>
          <Show when={open && !own()}>
            <FileAction
              id="record-file"
              label={t("receipt.addHistory")}
              where={{ context: "record-file", field: "record-file", beside: "file" }}
              read={async (file) => {
                const history = await readJSON(file);
                await step(t("progress.checkAgainstClose"));
                return applyHistory(history);
              }}
            />
          </Show>
        </div>
        <FieldProblem field="record-file" />
        <SavedLine file={req} name={fileNames.receipt} />
        <Show when={open && !own()}>
          <p class="help">{t("receipt.addHistory.help")}</p>
        </Show>
        <Show when={own()}>
          <Show when={unsavedReceipt()}>
            <p class="help">{t("receipt.unsaved")}</p>
          </Show>
          <p class="help">{t("receipt.code.help")}</p>
          <div class="actions near">
            <Action variant="outline" onClick={() => void copyCode()}>
              {t("receipt.code.copy")}
            </Action>
          </div>
          <output class="saved">
            <Show when={copied()} keyed>
              {(how) => (
                <>
                  <Sign kind={how === "copied" ? "good" : "note"} />
                  <span>{t(how === "copied" ? "receipt.code.copied" : "receipt.code.manual")}</span>
                </>
              )}
            </Show>
          </output>
          <Show when={!practice()?.sealed}>
            <div class="next">
              <p>{t("receipt.next")}</p>
              <Action variant="outline" onClick={() => navigate("result")}>
                {t("receipt.next.action")}
              </Action>
            </div>
          </Show>
        </Show>
      </>
    );
  }

  function Receipt() {
    const showCurrent = () =>
      run(
        t("progress.checkReceipt"),
        async (): Promise<Focus> => {
          clearEvidence("receipt");
          await showRequest(await active().currentReceipt(), "practice");
          return "outcome";
        },
        { context: "practice" },
      );
    return (
      <>
        <Show
          when={received()}
          fallback={<Heading title={t("receipt.title")} description={t("receipt.description")} />}
        >
          <Heading
            step={t("step.receipt")}
            title={t("receipt.received.title")}
            description={t("receipt.received.description")}
          />
        </Show>
        <StepProblem />
        <Show when={receipt()} keyed>
          {(evidence) => <VerifiedReceipt evidence={evidence} />}
        </Show>
        <Show when={practice()?.hasReceipt && receipt()?.source !== "practice"}>
          <div class="actions">
            <Action onClick={showCurrent}>{t("evidence.current")}</Action>
          </div>
        </Show>
        <EvidenceActions page="receipt" shown={!!receipt()} />
      </>
    );
  }

  function VerifiedResult(props: { evidence: Evidence<"remote-result"> }) {
    const { verified, source } = props.evidence;
    // The example and the practice election ask the same question. A file names none.
    const known = verified.electionPin === example.trust[0] || source === "practice";
    const tally = [
      ["yes", verified.yes],
      ["no", verified.no],
    ] as const;
    return (
      <section class="outcome" data-outcome="good" aria-labelledby="outcome-title">
        <h2 id="outcome-title" tabindex="-1">
          <Sign kind="good" />
          <span>{t("result.count")}</span>
        </h2>
        <table class="totals">
          <caption>{t(known ? "ballot.question" : "result.table.caption")}</caption>
          <thead class="sr-only">
            <tr>
              <th scope="col">{t("result.table.choice")}</th>
              <th scope="col">{t("result.table.votes")}</th>
            </tr>
          </thead>
          <tbody>
            <For each={tally}>
              {([choice, votes]) => (
                <tr>
                  <th scope="row">{choiceLabel(choice)}</th>
                  <td>{votes}</td>
                </tr>
              )}
            </For>
          </tbody>
        </table>
        <p>{t("result.turnout", { count: verified.turnout })}</p>
        <p>{t("result.witnessed")}</p>
        <Show when={source === "practice"}>
          <p>{t("result.simulated")}</p>
        </Show>
        <details>
          <summary>{t("result.checked.summary")}</summary>
          <p>{t("result.checked.help")}</p>
        </details>
      </section>
    );
  }

  function Result() {
    const close = () =>
      run(
        t("progress.close"),
        async (): Promise<Focus> => {
          clearEvidence("result");
          const req = await active().close();
          await step(t("progress.close.check"));
          await showRequest(req, "practice");
          return "outcome";
        },
        { context: "practice" },
      );
    const record = () => (practice()?.closed ? session?.closed : undefined);
    const saveHistory = () =>
      run(
        t("progress.saveHistory"),
        async (): Promise<Focus> => {
          const history = active().closingHistory();
          await desk.evaluate(history);
          await desk.saveEvidence(history);
          const closed = record();
          if (closed) markSaved(closed);
          return "keep";
        },
        { context: "save" },
      );
    const showPractice = () =>
      run(
        t("progress.checkClosed"),
        async (): Promise<Focus> => {
          clearEvidence("result");
          const closed = active().closed;
          if (!closed) throw new Error("close-required");
          await showRequest(closed.request, "practice");
          return "outcome";
        },
        { context: "practice" },
      );
    const checkReceipt = () =>
      run(
        t("progress.checkReceipt"),
        async (): Promise<Focus> => {
          const req = await active().currentReceipt();
          clearEvidence("receipt");
          await showRequest(req, "practice");
          show("receipt");
          writeEntry("push", current());
          const shown = receipt();
          if (shown) setAnnouncement(t(receiptCopy[shown.verified.status][0]));
          return "heading";
        },
        { context: "practice" },
      );
    const practiceShown = () => result()?.source === "practice";
    const savedRecord = () => {
      const closed = record();
      return closed !== undefined && saved(closed);
    };
    return (
      <>
        <Heading title={t("result.title")} description={t("result.description")} />
        <StepProblem />
        <Show when={result()} keyed>
          {(evidence) => <VerifiedResult evidence={evidence} />}
        </Show>
        <Show when={practice()?.closed}>
          <Show
            when={practiceShown()}
            fallback={
              <div class="actions">
                <Action onClick={showPractice}>{t("result.checkPractice")}</Action>
              </div>
            }
          >
            <div class="actions">
              <Show when={practice()?.hasReceipt}>
                <Action onClick={checkReceipt}>{t("result.next.action")}</Action>
              </Show>
              <Action variant="outline" onClick={saveHistory}>
                {t(savedRecord() ? "result.saveHistoryAgain" : "result.saveHistory")}
              </Action>
            </div>
            <Show when={record()} keyed>
              {(closed) => <SavedLine file={closed} name={fileNames.record} />}
            </Show>
            <p class="help">{t("result.saveHistory.help")}</p>
          </Show>
        </Show>
        <Show when={practice() && !practice()?.closed}>
          <section class="finish" aria-labelledby="finish-title">
            <h2 id="finish-title">{t("result.finish.title")}</h2>
            <p>{t("result.finish.body")}</p>
            <div class="actions">
              <Action onClick={close}>{t("result.finish.action")}</Action>
            </div>
          </section>
        </Show>
        <Show when={!practice() && !result() && !pending()}>
          <p class="help">{t("result.none")}</p>
        </Show>
        <EvidenceActions page="result" shown={!!result() || !!practice()} />
      </>
    );
  }

  function ElectionDetails() {
    const details = createMemo((): { name?: string; pin?: string } => {
      // A file names its own election. Until its code is confirmed, show none of it.
      if (pending()) return { name: t("details.pending") };
      const shown = page() === "receipt" ? receipt() : page() === "result" ? result() : undefined;
      const pin = shown?.verified.electionPin ?? practice()?.pin;
      if (pin === undefined) return page() === "ballot" ? { name: t("details.practice") } : {};
      const name =
        pin === example.trust[0]
          ? t("details.example")
          : pin === practice()?.pin
            ? t("details.yourPractice")
            : t("details.imported");
      return { name, pin };
    });
    return (
      <aside aria-label={t("details.label")}>
        <h2>{t("details.title")}</h2>
        <dl>
          <Show when={details().name} keyed>
            {(name) => (
              <>
                <dt>{t("details.election")}</dt>
                <dd>{name}</dd>
              </>
            )}
          </Show>
          <dt>{t("details.where")}</dt>
          <dd>{t("details.where.value")}</dd>
          <Show when={details().pin} keyed>
            {(pin) => (
              <>
                <dt>{t("details.fingerprint")}</dt>
                <dd>
                  <code id="election-code" dir="ltr">
                    {grouped(pin)}
                  </code>
                </dd>
              </>
            )}
          </Show>
        </dl>
      </aside>
    );
  }

  let view: HTMLElement | undefined;
  const skip: JSX.EventHandler<HTMLAnchorElement, MouseEvent> = (event) => {
    // Following the link would add a history entry that names no screen.
    event.preventDefault();
    view?.focus();
  };
  return (
    <>
      <a class="skip" href="#view" onClick={skip}>
        {t("skip.main")}
      </a>
      <Masthead name={t("brand.name")} badge={t("brand.badge")} class="shell">
        <nav aria-label={t("nav.label")}>
          <For each={pages}>
            {(p) => (
              <Action
                variant="ghost"
                class={tabClass}
                data-page={p}
                aria-current={page() === p ? "page" : undefined}
                onClick={() => navigate(p)}
              >
                {t(titles[p])}
              </Action>
            )}
          </For>
        </nav>
      </Masthead>
      <div class="shell layout">
        <main
          id="view"
          tabindex="-1"
          data-verifier={desk.nativeKind()}
          ref={(node) => {
            view = node;
          }}
        >
          <Panel id="sheet" aria-busy={busy() || undefined}>
            <Switch>
              <Match when={page() === "ballot"}>
                <Ballot />
              </Match>
              <Match when={page() === "receipt"}>
                <Receipt />
              </Match>
              <Match when={page() === "result"}>
                <Result />
              </Match>
            </Switch>
          </Panel>
          {/* Outside the busy panel, so each message is announced while the work runs. */}
          <Progress id="live" message={progress()} />
          <output id="announce" class="sr-only" aria-live="polite">
            {announcement()}
          </output>
        </main>
        <ElectionDetails />
      </div>
      <footer class="shell">
        <p>{t("footer.note")}</p>
      </footer>
    </>
  );
}

const mount = document.getElementById("desk");
if (!mount) throw new Error("missing-desk-root");
render(Desk, mount);
