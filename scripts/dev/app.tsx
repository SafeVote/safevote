// Synthetic Format 2 rehearsal. The journey owns the evidence and verification.
// This host supplies local requests, progress, focus and explicit downloads.
import { createSignal, For, Match, Show, Switch, type JSX } from "solid-js";
import { render } from "solid-js/web";
import { Button } from "../../ui/components/button.tsx";
import { Panel } from "../../ui/components/card.tsx";
import { Choice } from "../../ui/components/choice.tsx";
import { Masthead } from "../../ui/components/masthead.tsx";
import { Progress } from "../../ui/components/progress.tsx";
import { i18n } from "../../ui/i18n/dev.ts";
import { painted } from "../../ui/paint.ts";
import {
  createJourney,
  type Election,
  type Receipt,
  type Evidence,
  CheckFailed,
} from "./journey.ts";

const { t, rich, lookup } = i18n;
type Step = 0 | 1 | 2 | 3 | 4;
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

// Keep interruptions distinct from failures. A check
// that did not hold is a verification result. A service that refused, failed
// or stayed silent gave the browser nothing to verify. Anything else is a
// defect in this page.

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
type Kind = "cancelled" | "check" | "silent" | "refused" | "crashed" | "bug";
type Failure = { kind: Kind; code: string | undefined; detail: string };
const titles = {
  cancelled: "failure.cancelled.title",
  check: "failure.check.title",
  silent: "failure.silent.title",
  refused: "failure.refused.title",
  crashed: "failure.crashed.title",
  bug: "failure.bug.title",
} as const;
const summaries = {
  cancelled: "failure.cancelled.body",
  check: "failure.check.body",
  silent: "failure.service.body",
  refused: "failure.service.body",
  crashed: "failure.service.body",
  bug: "failure.bug.body",
} as const;
function explain(reason: unknown): Failure {
  if (reason instanceof DOMException && reason.name === "AbortError")
    return { kind: "cancelled", code: undefined, detail: t("failure.cancelled.detail") };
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
  return {
    kind: "bug",
    code: reason instanceof Error ? reason.name : undefined,
    detail: t("failure.bug.advice"),
  };
}

/** State this page set itself. Its absence is a defect, not a failed check. */
function present<T>(value: T | undefined): T {
  if (value === undefined) throw new TypeError("missing-state");
  return value;
}

const isRecord = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null;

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
  const code =
    isRecord(reply) &&
    typeof reply["error"] === "string" &&
    /^[a-z][a-z0-9.-]{0,127}$/.test(reply["error"])
      ? reply["error"]
      : "";
  throw new ServiceFailed(code, response.status);
}
function download(name: string, data: string | Uint8Array<ArrayBuffer>) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([data], { type: "application/octet-stream" }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 30_000);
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
  const [pending, setPending] = createSignal<number>();
  const journey = createJourney(request);
  const contest = () => election()?.contests[0];
  const options = () => [...(contest()?.[1] ?? []), t("ballot.blank")];
  function saveReceipt(receipt: Receipt) {
    const { pin, code } = present(election());
    download(
      "receipt-" + receipt.revision + ".json",
      JSON.stringify({ pin, code, tracker: receipt.tracker, revision: receipt.revision }),
    );
  }
  const underWay = () => step() > 0 && step() < 4;
  // Reloading loses the browser’s current session and exact retry state.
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
      setFailure(explain(reason));
      focusOn("failure-title");
    } finally {
      setWorking("");
    }
  }
  async function begin() {
    await say(t("progress.election"));
    const e = await journey.start();
    setReceipts([]);
    setResult(undefined);
    setPending(undefined);
    setSelection(undefined);
    setElection(e);
    setStep(1);
  }
  async function cast() {
    const mark = present(pending() ?? selection());
    await say(
      t(
        pending() !== undefined
          ? "progress.retry"
          : step() === 1
            ? "progress.cast"
            : "progress.replace",
      ),
    );
    try {
      const ticket = await journey.cast(mark);
      setReceipts((previous) => [...previous, ticket]);
      setSelection(undefined);
      setStep(ticket.revision === 1 ? 2 : 3);
    } finally {
      // Index 0 is a real mark. Keep it locked across an uncertain delivery.
      setPending(journey.pending());
    }
  }
  /** Casts the marked ballot. An unanswered question is reported beside it, before any work. */
  function send() {
    if (working()) return;
    if (selection() === undefined && pending() === undefined) {
      setFailure(undefined);
      setUnmarked(true);
      queueMicrotask(() => document.querySelector<HTMLInputElement>("#choice input")?.focus());
      return;
    }
    void act(cast);
  }
  async function close() {
    await say(t("progress.close"));
    setResult(await journey.finish());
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
                  {contest()?.[0]}
                </Stage>
                <p>{t(step() === 1 ? "ballot.first.body" : "ballot.replacement.body")}</p>
                <fieldset
                  id="choice"
                  role="radiogroup"
                  aria-labelledby="choice-legend"
                  aria-required="true"
                  aria-invalid={unmarked()}
                  aria-describedby={unmarked() ? "choice-error" : undefined}
                  disabled={!!working() || pending() !== undefined}
                >
                  <legend id="choice-legend">{t("ballot.legend")}</legend>
                  <For each={options()}>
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
                <Show when={pending() !== undefined && !working()}>
                  <p class="small">{t("ballot.locked")}</p>
                </Show>
                <Button class="main-action" disabled={!!working()} onClick={send}>
                  {t(
                    pending() !== undefined && !working()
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
                      <caption>{contest()?.[0]}</caption>
                      <thead class="sr-only">
                        <tr>
                          <th scope="col">{t("result.option")}</th>
                          <th scope="col">{t("result.votes")}</th>
                        </tr>
                      </thead>
                      <tbody>
                        <For each={options()}>
                          {(name, i) => (
                            <tr classList={{ selected: proof.totals[i()] === 1 }}>
                              <th scope="row">{name}</th>
                              <td>{proof.totals[i()]}</td>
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
                          onClick={() => saveReceipt(receipt)}
                        >
                          {t("receipts.save", { number: i() + 1 })}
                        </Button>
                      </div>
                      <p class="tracker">
                        <span>{t("receipts.tracker")}</span>{" "}
                        <code dir="ltr">{receipt.tracker}</code>
                      </p>
                    </div>
                  )}
                </For>
              </Show>
              <details>
                <summary>{t("fingerprint.summary")}</summary>
                <code dir="ltr">{election()?.code}</code>
                <p class="small">{t("fingerprint.pin")}</p>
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
                        onClick={() => download("original.svt", proof.record)}
                      >
                        {t("files.original")}
                      </Button>
                      <Button
                        class="justify-start"
                        variant="link"
                        size="sm"
                        onClick={() => download("changed.svt", proof.changed)}
                      >
                        {t("files.changed")}
                      </Button>
                    </div>
                    <details>
                      <summary>{t("files.lean.summary")}</summary>
                      <p class="small">{t("files.lean.body")}</p>
                      <code dir="ltr">
                        {".lake/build/bin/safevote verify-disposition test " +
                          (election()?.pin ?? "") +
                          " " +
                          (election()?.code ?? "") +
                          " < original.svt"}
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
