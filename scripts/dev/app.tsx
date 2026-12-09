// Keys and ballot openings stay in this page. The server sees the public
// modulus, two encrypted signed packets and the election pin at close.
import { createSignal, For, Match, Show, Switch, type JSX } from "solid-js";
import { render } from "solid-js/web";
import { Button } from "../../ui/components/button.tsx";
import { Panel } from "../../ui/components/card.tsx";
import { Choice } from "../../ui/components/choice.tsx";
import { Masthead } from "../../ui/components/masthead.tsx";
import { Progress } from "../../ui/components/progress.tsx";
import { i18n } from "../../ui/i18n/dev.ts";
import { painted } from "../../ui/paint.ts";
import type { Credential, Election, Envelope, Receipt } from "../../remote/protocol.ts";
import type { RecountSummary } from "../../remote/recount.ts";

const B = SafeVoteBox,
  C = SafeVoteCount,
  W = SafeVoteWeb;
const { t, rich, lookup } = i18n;
type Evidence = { record: string; changed: string; proofs: RecountSummary[]; rejection: string };
type Step = 0 | 1 | 2 | 3 | 4;
type Attempt = { packet: Envelope; tracker: string; mark: number };
const steps = ["flow.setUp", "flow.cast", "flow.replace", "flow.verify"] as const;
/** The make target that starts the local service. Never translated. */
const command = "make dev";
const session = new URLSearchParams(location.hash.slice(1)).get("session");
if (location.hash) history.replaceState(null, "", location.pathname);
// Pasting the terminal link into a previously opened tab may only change the fragment.
window.addEventListener("hashchange", () => {
  if (location.hash.startsWith("#session=")) location.reload();
});
document.title = t("title.page");

// A step can stop in three ways, and the page must not mix them up. A check
// that did not hold is a verification result. A service that refused, failed
// or stayed silent gave the browser nothing to verify. Anything else is a
// defect in this page.

/** A check in this page did not hold. The message is the code of that check. */
class CheckFailed extends Error {
  override name = "CheckFailed";
}
/** The local service did not complete a request. The message is its own code. */
class ServiceFailed extends Error {
  override name = "ServiceFailed";
  /** The HTTP status. Absent when nothing answered. */
  readonly status: number | undefined;
  constructor(code: string, status?: number, options?: ErrorOptions) {
    super(code, options);
    this.status = status;
  }
}
type Kind = "check" | "silent" | "refused" | "crashed" | "bug";
type Failure = { kind: Kind; code: string | undefined; detail: string };
const titles = {
  check: "failure.check.title",
  silent: "failure.silent.title",
  refused: "failure.refused.title",
  crashed: "failure.crashed.title",
  bug: "failure.bug.title",
} as const;
const summaries = {
  check: "failure.check.body",
  silent: "failure.service.body",
  refused: "failure.service.body",
  crashed: "failure.service.body",
  bug: "failure.bug.body",
} as const;
function explain(reason: unknown): Failure {
  if (reason instanceof CheckFailed) {
    const code = reason.message;
    return { kind: "check", code, detail: lookup("check." + code) ?? t("check.other") };
  }
  if (reason instanceof ServiceFailed) {
    const { status, message: code } = reason;
    if (status === undefined)
      return { kind: "silent", code: undefined, detail: t("failure.silent.detail", { command }) };
    const shown = code
      ? t("failure.code.service", { status, code })
      : t("failure.code.status", { status });
    if (status >= 500)
      return { kind: "crashed", code: shown, detail: t("failure.crashed.detail", { command }) };
    const fallback = status === 409 ? "service.conflict" : "service.other";
    return { kind: "refused", code: shown, detail: lookup("service." + code) ?? t(fallback) };
  }
  const thrown = reason instanceof Error ? reason : undefined;
  const code = t("failure.code.bug", {
    name: thrown?.name ?? typeof reason,
    message: thrown?.message ?? String(reason),
  });
  return { kind: "bug", code, detail: t("failure.bug.advice") };
}

function check(ok: unknown, code: string): asserts ok {
  if (!ok) throw new CheckFailed(code);
}
/**
 * Runs one check of the browser’s verifier. The verifier reports a rule that
 * did not hold as a plain Error whose message is the code of the rule.
 * Anything else it throws, such as a TypeError, is a defect and passes through.
 */
async function verified<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (reason) {
    if (reason instanceof Error && reason.name === "Error")
      throw new CheckFailed(reason.message, { cause: reason });
    throw reason;
  }
}
/** State this page set itself. Its absence is a defect, not a failed check. */
function present<T>(value: T | undefined): T {
  if (value === undefined) throw new TypeError("missing-state");
  return value;
}

// Replies from the local service are untrusted until these shapes hold.
const isRecord = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null;
const isList = (x: unknown): x is unknown[] => Array.isArray(x);
const isStrings = (x: unknown): x is string[] =>
  Array.isArray(x) && x.every((item) => typeof item === "string");
const isReceipt = (x: unknown): x is Receipt => isStrings(x) && x.length === 5;
function isSummary(x: unknown): x is RecountSummary {
  return (
    isRecord(x) &&
    x["check"] === "verified-recount" &&
    typeof x["electionPin"] === "string" &&
    typeof x["close"] === "string" &&
    typeof x["admissions"] === "number" &&
    typeof x["turnout"] === "number" &&
    typeof x["receipt"] === "string" &&
    Array.isArray(x["totals"]) &&
    x["totals"].every((n) => typeof n === "number")
  );
}
function isEvidence(x: unknown): x is Evidence {
  return (
    isRecord(x) &&
    typeof x["record"] === "string" &&
    typeof x["changed"] === "string" &&
    typeof x["rejection"] === "string" &&
    Array.isArray(x["proofs"]) &&
    x["proofs"].every(isSummary)
  );
}

async function request(name: string, body: unknown): Promise<unknown> {
  let response: Response, text: string;
  try {
    response = await fetch("/api/" + name, {
      method: "POST",
      cache: "no-store",
      credentials: "omit",
      headers: { "Content-Type": "application/json", Authorization: "Bearer " + session },
      body: JSON.stringify(body),
    });
    text = await response.text();
  } catch (reason) {
    // fetch and the body reject only when no whole answer arrived.
    throw new ServiceFailed("no-answer", undefined, { cause: reason });
  }
  let reply: unknown;
  try {
    reply = JSON.parse(text);
  } catch {
    // A body that is not JSON fails the shape check of the step that asked. Engines
    // disagree on what Response.json() throws for one, so the page parses the text.
  }
  if (response.ok) return reply;
  const code = isRecord(reply) && typeof reply["error"] === "string" ? reply["error"] : "";
  throw new ServiceFailed(code, response.status);
}
function download(name: string, data: string) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([data], { type: "application/octet-stream" }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 30_000);
}
// The final tally row: its kind, the decryption shares and the claimed totals.
function tallyRow(line: string | undefined): [unknown, unknown[]] {
  let row: unknown;
  try {
    row = JSON.parse(line ?? "");
  } catch (reason) {
    // A copy that does not parse is not the control this step needs.
    if (!(reason instanceof SyntaxError)) throw reason;
  }
  check(Array.isArray(row) && row[0] === "tally" && Array.isArray(row[2]), "control-mismatch");
  return [row[1], row[2]];
}
async function checkResults(e: Election, evidence: Evidence, tickets: Receipt[], choice: number) {
  const { record, changed, proofs, rejection } = evidence;
  check(proofs.length === 2 && rejection === "wrong-total" && record !== changed, "lean-report");
  // Both receipts must trace through the same record. Either failure fails the step.
  await Promise.all(
    tickets.map(async (ticket, i) => {
      const web = await verified(() => C.recount(e.pin, C.lines([record]), ticket));
      const lean = proofs[i];
      check(
        lean &&
          web.check === "verified-recount" &&
          web.electionPin === e.pin &&
          web.admissions === 2 &&
          web.turnout === 1 &&
          web.receipt === (i === 0 ? "superseded" : "counted") &&
          web.check === lean.check &&
          web.electionPin === lean.electionPin &&
          web.close === lean.close &&
          web.admissions === lean.admissions &&
          web.turnout === lean.turnout &&
          web.receipt === lean.receipt &&
          web.totals.length === 3 &&
          web.totals.every((n, j) => n === Number(j === choice)) &&
          JSON.stringify(web.totals) === JSON.stringify(lean.totals),
        "recount-mismatch",
      );
    }),
  );
  // Verify that the control differs only in the claimed result, and that its
  // plausible-looking total still adds up. A parse error is not a passing test.
  const lines = record.trimEnd().split("\n"),
    copy = changed.trimEnd().split("\n");
  const [shares] = tallyRow(lines.pop()),
    [editedShares, editedTotals] = tallyRow(copy.pop());
  check(
    JSON.stringify(lines) === JSON.stringify(copy) &&
      JSON.stringify(shares) === JSON.stringify(editedShares) &&
      editedTotals.length === 3 &&
      editedTotals.every((n, j) => n === String(Number(j === (choice + 1) % 3))),
    "control-mismatch",
  );
  try {
    await verified(() => C.recount(e.pin, C.lines([changed])));
  } catch (reason) {
    // Only this rejection passes. Any other code is a failed check of its own.
    if (reason instanceof CheckFailed && reason.message === "wrong-total") return;
    throw reason;
  }
  throw new CheckFailed("control-accepted");
}

function CheckMark() {
  return (
    <svg aria-hidden="true" width="21" height="21" viewBox="0 0 22 22" fill="none">
      <circle cx="11" cy="11" r="10" class="fill-primary" />
      <path
        d="m6 11 3.2 3.3L16 7.5"
        class="stroke-primary-foreground"
        stroke-width="2"
        stroke-linecap="round"
        stroke-linejoin="round"
      />
    </svg>
  );
}
function Diagram() {
  return (
    <svg class="illustration" aria-hidden="true" viewBox="0 0 310 150" fill="none">
      <g stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">
        <path
          d="M76 44h38q12 0 12 12v8q0 11 12 11h55M76 106h38q12 0 12-12v-8q0-11 12-11h55"
          stroke="#75a294"
          stroke-dasharray="4 6"
        />
        <path
          d="M76 106h38q12 0 12-12v-8q0-11 12-11h55m-7-7 7 7-7 7"
          stroke="#0d6350"
          stroke-width="2.6"
        />
        <rect x="12" y="19" width="64" height="48" rx="8" fill="#f7fcf8" stroke="#92b2a7" />
        <path d="M26 34h36m-36 9h27m-27 9h33" stroke="#97b8aa" stroke-width="3" />
        <rect x="12" y="83" width="64" height="48" rx="8" fill="white" stroke="#107259" />
        <path d="M26 97h36m-36 9h27m-27 9h33" stroke="#60a58d" stroke-width="3" />
        <circle cx="71" cy="125" r="14" fill="#0d684e" stroke="#0d684e" />
        <path d="m64 125 5 5 9-10" stroke="#fff" stroke-width="2.5" />
        <path d="M207 49h81v70a9 9 0 0 1-9 9h-63a9 9 0 0 1-9-9Z" fill="#d1e5d8" stroke="#397965" />
        <rect x="201" y="42" width="93" height="15" rx="4" fill="white" stroke="#397965" />
        <path d="M220 49h55" stroke="#397965" stroke-width="3" />
        <path d="M226 48V18h43v30" fill="#fff" stroke="#397965" />
        <path d="m238 33 6 6 12-13" stroke="#0c694f" stroke-width="3.5" />
        <rect x="224" y="75" width="47" height="33" rx="6" fill="#fcfffa" stroke="#6ba08b" />
        <path d="M236 87h23m-23 9h16" stroke="#6ba08b" stroke-width="3" />
      </g>
    </svg>
  );
}
/** The heading of the current step. Its step label is part of its name, and focus lands here. */
function Stage(props: { label: string; children: JSX.Element }) {
  return (
    <h2 id="stage" tabindex="-1">
      <span class="eyebrow">{props.label}</span> {props.children}
    </h2>
  );
}
/** What the checks of one step establish, and where they stop. */
function Proof(props: { points: readonly string[]; limits: string }) {
  return (
    <section class="proof">
      <h3>{t("proves.title")}</h3>
      <ul>
        <For each={props.points}>{(point) => <li>{point}</li>}</For>
      </ul>
      <h3>{t("limits.title")}</h3>
      <p>{props.limits}</p>
    </section>
  );
}
/** Focus follows the page: to the new step, or to what stopped it. */
function focusOn(id: string) {
  queueMicrotask(() => document.getElementById(id)?.focus());
}

function Demo() {
  const [step, setStep] = createSignal<Step>(0);
  const [working, setWorking] = createSignal("");
  const [failure, setFailure] = createSignal<Failure>();
  const [unmarked, setUnmarked] = createSignal(false);
  const [election, setElection] = createSignal<Election>();
  const [selection, setSelection] = createSignal<number>();
  const [receipts, setReceipts] = createSignal<Receipt[]>([]);
  const [result, setResult] = createSignal<Evidence>();
  const [pending, setPending] = createSignal<Attempt>();
  let key: Credential | undefined;
  let finalChoice = 0;
  const contest = () => election()?.contests[0];
  const underWay = () => step() > 0 && step() < 4;
  // The voting key and the receipts live only in this page until the close.
  window.addEventListener("beforeunload", (event) => {
    if (!underWay()) return;
    event.preventDefault();
    // Chrome before 119 asks only when the legacy property is set.
    event.returnValue = true;
  });
  /** Shows what the page is doing, and lets the browser draw it before the work starts. */
  async function say(message: string) {
    setWorking(message);
    await painted();
  }
  async function act(run: () => Promise<void>) {
    if (working()) return;
    setFailure(undefined);
    setUnmarked(false);
    try {
      await run();
      focusOn("stage");
    } catch (reason) {
      // The console keeps the stack. The page says which kind of failure it was.
      console.error(reason);
      setFailure(explain(reason));
      focusOn("failure-title");
    } finally {
      setWorking("");
    }
  }
  async function begin() {
    await say(t("progress.key"));
    const secret = W.hex(B.random(32));
    const file = await B.register(secret);
    const credential = await B.unlock(file, secret);
    await say(t("progress.election"));
    const started = await request("start", file[1]);
    check(isList(started) && started.length === 2, "reply-shape");
    const [pin, definition] = started;
    check(typeof pin === "string", "reply-shape");
    const e = await verified(() => B.election(pin, definition));
    check(
      e.eligible === 1 &&
        e.contests.length === 1 &&
        JSON.stringify(e.contests[0]?.choices) === JSON.stringify(["Yes", "No", "Leave blank"]) &&
        W.hex(await B.addKey(await B.empty(), credential.voter)) === e.roll,
      "election-mismatch",
    );
    key = credential;
    setReceipts([]);
    setResult(undefined);
    setPending(undefined);
    setSelection(undefined);
    setElection(e);
    setStep(1);
  }
  async function cast() {
    const e = present(election()),
      revision = receipts().length + 1;
    let attempt = pending();
    if (!attempt) {
      const credential = present(key),
        mark = present(selection());
      await say(t("progress.encrypt"));
      const draft = await B.prepare(e, credential.voter, revision, [mark]);
      const packet = await B.authorize(e, credential, draft.body);
      attempt = { packet, tracker: W.hex(await B.tracker(e, draft.body)), mark };
      setPending(attempt);
    }
    const { packet, tracker, mark } = attempt;
    await say(t("progress.receipt"));
    const ticket = await request("cast", packet);
    check(isReceipt(ticket), "reply-shape");
    await verified(() => B.receipt(e, ticket, tracker));
    check(ticket[1] === String(revision - 1), "receipt-position");
    setReceipts((previous) => [...previous, ticket]);
    setPending(undefined);
    setSelection(undefined);
    if (revision === 2) {
      finalChoice = mark;
      key = undefined;
    }
    setStep(revision === 1 ? 2 : 3);
  }
  /** Casts the marked ballot. An unanswered question is reported beside it, before any work. */
  function send() {
    if (working()) return;
    if (selection() === undefined && !pending()) {
      setFailure(undefined);
      setUnmarked(true);
      queueMicrotask(() => document.querySelector<HTMLInputElement>("#choice input")?.focus());
      return;
    }
    void act(cast);
  }
  async function close() {
    const e = present(election());
    await say(t("progress.close"));
    const evidence = await request("finish", e.pin);
    check(isEvidence(evidence), "reply-shape");
    await say(t("progress.recount"));
    await checkResults(e, evidence, receipts(), finalChoice);
    setResult(evidence);
    setStep(4);
  }
  /** Why the step stopped, beside the control that started it. */
  function Stopped() {
    return (
      <Show when={failure()} keyed>
        {(found) => (
          <section
            class="failure"
            role="alert"
            aria-labelledby="failure-title"
            data-kind={found.kind}
          >
            <h3 id="failure-title" tabindex="-1">
              {t(titles[found.kind])}
            </h3>
            <p>{t(summaries[found.kind])}</p>
            <Show when={found.code}>
              <p class="literal">
                <span>{t("failure.code")}</span> <code dir="ltr">{found.code}</code>
              </p>
            </Show>
            <p>{found.detail}</p>
            <Show when={underWay()}>
              <Button
                variant="link"
                size="sm"
                class="justify-start text-start"
                disabled={!!working()}
                onClick={() => void act(begin)}
              >
                {t("failure.restart")}
              </Button>
            </Show>
          </section>
        )}
      </Show>
    );
  }
  return (
    <>
      <h1>{t("intro.title")}</h1>
      <p class="lead">{t("intro.lead")}</p>
      <Show
        when={session && /^[A-Za-z0-9_-]{43}$/.test(session)}
        fallback={
          <Panel class="sheet mt-8">
            <h2>{t("link.title")}</h2>
            <p>{rich("link.body", { strong: (text) => <strong>{text}</strong> }, { command })}</p>
            <p class="small">{t("link.reload")}</p>
          </Panel>
        }
      >
        <ol class="flow" aria-label={t("flow.label")}>
          <For each={steps}>
            {(label, i) => (
              <li
                class="step"
                classList={{ complete: i() < step() }}
                aria-current={i() === step() ? "step" : undefined}
              >
                <span class="mark" aria-hidden="true">
                  {i() < step() ? t("flow.done") : i() + 1}
                </span>
                <Show when={i() < step()} fallback={t(label)}>
                  <span aria-hidden="true">{t(label)}</span>
                  <span class="sr-only">{t("flow.complete", { name: t(label) })}</span>
                </Show>
              </li>
            )}
          </For>
        </ol>
        <div class="columns">
          <Panel class="sheet" aria-busy={!!working()}>
            <Switch>
              <Match when={step() === 0}>
                <Stage label={t("start.eyebrow")}>{t("start.title")}</Stage>
                <p>{t("start.body")}</p>
                <p class="small">{t("start.note")}</p>
                <Stopped />
                <Button class="main-action" disabled={!!working()} onClick={() => void act(begin)}>
                  {t("start.action")}
                </Button>
                <Proof
                  points={[
                    t("start.proves.code"),
                    t("start.proves.roll"),
                    t("start.proves.guardians"),
                  ]}
                  limits={t("start.limits")}
                />
              </Match>
              <Match when={step() === 1 || step() === 2}>
                <Stage label={t(step() === 1 ? "ballot.first" : "ballot.replacement")}>
                  {contest()?.name}
                </Stage>
                <p>{t(step() === 1 ? "ballot.first.body" : "ballot.replacement.body")}</p>
                <fieldset
                  id="choice"
                  role="radiogroup"
                  aria-labelledby="choice-legend"
                  aria-required="true"
                  aria-invalid={unmarked()}
                  aria-describedby={unmarked() ? "choice-error" : undefined}
                  disabled={!!working() || !!pending()}
                >
                  <legend id="choice-legend">{t("ballot.legend")}</legend>
                  <For each={contest()?.choices}>
                    {(name, i) => (
                      <Choice
                        name="mark"
                        value={i()}
                        checked={selection() === i()}
                        onChange={() => {
                          setSelection(i());
                          setUnmarked(false);
                        }}
                      >
                        {name}
                      </Choice>
                    )}
                  </For>
                </fieldset>
                <Show when={unmarked()}>
                  <p id="choice-error" class="field-problem" role="alert">
                    {t("ballot.missing")}
                  </p>
                </Show>
                <Stopped />
                <Show when={pending() && !working()}>
                  <p class="small">{t("ballot.locked")}</p>
                </Show>
                <Button class="main-action" disabled={!!working()} onClick={send}>
                  {t(
                    pending() && !working()
                      ? "ballot.retry"
                      : step() === 1
                        ? "ballot.cast"
                        : "ballot.castReplacement",
                  )}
                </Button>
                <Show
                  when={step() === 1}
                  fallback={
                    <Proof
                      points={[
                        t("ballot.replacement.proves.same"),
                        t("ballot.replacement.proves.signed"),
                      ]}
                      limits={t("ballot.replacement.limits")}
                    />
                  }
                >
                  <Proof
                    points={[t("ballot.first.proves.same"), t("ballot.first.proves.signed")]}
                    limits={t("ballot.first.limits")}
                  />
                </Show>
              </Match>
              <Match when={step() === 3}>
                <Stage label={t("close.eyebrow")}>{t("close.title")}</Stage>
                <p>{t("close.body")}</p>
                <Stopped />
                <Button class="main-action" disabled={!!working()} onClick={() => void act(close)}>
                  {t("close.action")}
                </Button>
                <Proof
                  points={[
                    t("close.proves.agree"),
                    t("close.proves.receipts"),
                    t("close.proves.control"),
                  ]}
                  limits={t("close.limits")}
                />
              </Match>
              <Match when={result()} keyed>
                {(proof) => (
                  <>
                    <Stage label={t("result.eyebrow")}>{t("result.title")}</Stage>
                    <table class="totals">
                      <caption>{contest()?.name}</caption>
                      <thead class="sr-only">
                        <tr>
                          <th scope="col">{t("result.option")}</th>
                          <th scope="col">{t("result.votes")}</th>
                        </tr>
                      </thead>
                      <tbody>
                        <For each={contest()?.choices}>
                          {(name, i) => (
                            <tr classList={{ selected: proof.proofs[1]?.totals[i()] === 1 }}>
                              <th scope="row">{name}</th>
                              <td>{proof.proofs[1]?.totals[i()]}</td>
                            </tr>
                          )}
                        </For>
                      </tbody>
                    </table>
                    <div class="checks">
                      <div class="outcome">
                        <CheckMark />
                        <div>
                          <h3>{t("result.original.title")}</h3>
                          <p class="small">{t("result.original.body")}</p>
                        </div>
                      </div>
                      <div class="outcome">
                        <CheckMark />
                        <div>
                          <h3>{t("result.changed.title")}</h3>
                          <p class="small">
                            {rich(
                              "result.changed.body",
                              { strong: (text) => <strong>{text}</strong> },
                              {
                                choice: contest()?.choices[(finalChoice + 1) % 3] ?? "",
                                code: proof.rejection,
                              },
                            )}
                          </p>
                        </div>
                      </div>
                    </div>
                    <Stopped />
                    <Button
                      variant="outline"
                      class="main-action"
                      disabled={!!working()}
                      onClick={() => void act(begin)}
                    >
                      {t("result.restart")}
                    </Button>
                  </>
                )}
              </Match>
            </Switch>
          </Panel>
          <Panel class="evidence bg-secondary shadow-none">
            <Show
              when={step() > 0}
              fallback={
                <>
                  <Diagram />
                  <h2>{t("explain.title")}</h2>
                  <p>{t("explain.body")}</p>
                  <p class="small">{t("explain.note")}</p>
                </>
              }
            >
              <h2>{t("receipts.title")}</h2>
              <Show when={receipts().length} fallback={<p>{t("receipts.empty")}</p>}>
                <For each={receipts()}>
                  {(receipt, i) => (
                    <div class="receipt">
                      <div class="spaced">
                        <h3>{t(i() === 0 ? "receipts.first" : "receipts.replacement")}</h3>
                        <span class="tag" classList={{ old: !!result() && !i() }}>
                          {t(
                            result()
                              ? i() === 0
                                ? "receipts.superseded"
                                : "receipts.counted"
                              : "receipts.received",
                          )}
                        </span>
                        <Button
                          class="save justify-start text-start"
                          variant="link"
                          size="sm"
                          onClick={() =>
                            download("receipt-" + (i() + 1) + ".json", JSON.stringify(receipt))
                          }
                        >
                          {t("receipts.save", { number: i() + 1 })}
                        </Button>
                      </div>
                      <p class="tracker">
                        <span>{t("receipts.tracker")}</span> <code dir="ltr">{receipt[3]}</code>
                      </p>
                    </div>
                  )}
                </For>
              </Show>
              <details>
                <summary>{t("fingerprint.summary")}</summary>
                <code dir="ltr">{election()?.pin}</code>
                <p class="small">{t("fingerprint.body")}</p>
              </details>
              <Show when={result()} keyed>
                {(proof) => (
                  <>
                    <h3>{t("files.title")}</h3>
                    <p class="small">{t("files.body")}</p>
                    <div class="flex flex-col items-start">
                      <Button
                        class="justify-start"
                        variant="link"
                        size="sm"
                        onClick={() => download("original.ndjson", proof.record)}
                      >
                        {t("files.original")}
                      </Button>
                      <Button
                        class="justify-start"
                        variant="link"
                        size="sm"
                        onClick={() => download("changed.ndjson", proof.changed)}
                      >
                        {t("files.changed")}
                      </Button>
                    </div>
                    <details>
                      <summary>{t("files.lean.summary")}</summary>
                      <p class="small">{t("files.lean.body")}</p>
                      <code dir="ltr">
                        {".lake/build/bin/safevote recount " +
                          (election()?.pin ?? "") +
                          " < original.ndjson"}
                      </code>
                      <p class="small">{t("files.lean.expect", { code: proof.rejection })}</p>
                    </details>
                  </>
                )}
              </Show>
              <Show when={!result()}>
                <p class="small">{t("receipts.keepOpen")}</p>
              </Show>
            </Show>
          </Panel>
        </div>
        <Progress message={working()} />
      </Show>
    </>
  );
}
function Page() {
  return (
    <>
      <Masthead name={t("brand.name")} badge={t("brand.badge")} class="frame gap-x-5">
        <span class="workspace">{t("brand.workspace")}</span>
      </Masthead>
      <main class="frame">
        <Demo />
      </main>
      <footer class="frame">{t("footer.note")}</footer>
    </>
  );
}
const mount = document.getElementById("app");
if (!mount) throw Error("missing-app-root");
render(Page, mount);
