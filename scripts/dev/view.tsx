// Render only public rehearsal state. All actions return to the session.
import { For, Match, Show, Switch, type JSX } from "solid-js";
import type { Failure, Intent, State } from "./session.ts";
import { Button } from "../../ui/components/button.tsx";
import { Panel } from "../../ui/components/card.tsx";
import { Choice } from "../../ui/components/choice.tsx";
import { Masthead } from "../../ui/components/masthead.tsx";
import { Progress } from "../../ui/components/progress.tsx";
import { ElectionRules } from "../../ui/components/election-rules.tsx";
import { i18n } from "../../ui/i18n/dev.ts";

const { t, rich, lookup } = i18n;
const steps = ["flow.setUp", "flow.cast", "flow.replace", "flow.verify"] as const;
/** The make target that starts the local service. Never translated. */
const command = "make dev";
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

function explanation({ kind, code, status }: Failure) {
  switch (kind) {
    case "cancelled":
      return t("failure.cancelled.detail");
    case "check":
      return lookup("check." + code) ?? t("check.other");
    case "silent":
      return t("failure.silent.detail", { command });
    case "crashed":
      return t("failure.crashed.detail", { command });
    case "refused":
      return lookup("service." + code) ?? t(status === 409 ? "service.conflict" : "service.other");
    case "bug":
    default:
      return t("failure.bug.advice");
  }
}
function failureCode({ code, status }: Failure) {
  if (status === null) return code;
  return code ? t("failure.code.service", { status, code }) : t("failure.code.status", { status });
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

interface Props {
  state: State;
  send: (intent: Intent) => void;
}
function Demo(props: Props) {
  const step = () => props.state.step;
  const working = () => props.state.busy;
  const progress = () => {
    const code = props.state.progress;
    return code ? t(`progress.${code}` as const) : "";
  };
  const election = () => props.state.election;
  const contest = () => election()?.contests[0];
  const options = () => [...(contest()?.[1] ?? []), t("ballot.blank")];
  const receipts = () => props.state.receipts;
  const result = () => props.state.result;
  const pending = () => props.state.pending !== null;
  const unmarked = () => props.state.unmarked;
  /** Why the step stopped, beside the control that started it. */
  function Stopped() {
    return (
      <Show when={props.state.failure} keyed>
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
            <Show when={failureCode(found)}>
              <p class="literal">
                <span>{t("failure.code")}</span> <code dir="ltr">{failureCode(found)}</code>
              </p>
            </Show>
            <p>{explanation(found)}</p>
            <Show when={props.state.underWay}>
              <Button
                variant="link"
                size="sm"
                class="justify-start text-start"
                disabled={working()}
                data-testid="begin"
                onClick={() => props.send({ type: "begin" })}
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
        when={props.state.linked}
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
          <Panel class="sheet" aria-busy={working()}>
            <Switch>
              <Match when={step() === 0}>
                <Stage label={t("start.eyebrow")}>{t("start.title")}</Stage>
                <p>{t("start.body")}</p>
                <p class="small">{t("start.note")}</p>
                <Stopped />
                <Button
                  class="main-action"
                  disabled={working()}
                  data-testid="begin"
                  onClick={() => props.send({ type: "begin" })}
                >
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
                <Show when={election()?.rules}>
                  {(rules) => <ElectionRules rules={rules()} locale={i18n.locale} />}
                </Show>
                <fieldset
                  id="choice"
                  role="radiogroup"
                  aria-labelledby="choice-legend"
                  aria-required="true"
                  aria-invalid={unmarked()}
                  aria-describedby={unmarked() ? "choice-error" : undefined}
                  disabled={working() || pending() || !election()?.rules.known}
                >
                  <legend id="choice-legend">{t("ballot.legend")}</legend>
                  <For each={options()}>
                    {(name, i) => (
                      <Choice
                        name="mark"
                        value={i()}
                        checked={props.state.selection === i()}
                        data-testid={"select/" + i()}
                        onChange={() => props.send({ type: "select", mark: i() })}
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
                <Button
                  class="main-action"
                  disabled={working() || !election()?.rules.known}
                  data-testid="cast"
                  onClick={() => props.send({ type: "cast" })}
                >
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
                <Button
                  class="main-action"
                  disabled={working()}
                  data-testid="close"
                  onClick={() => props.send({ type: "close" })}
                >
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
                      disabled={working()}
                      data-testid="begin"
                      onClick={() => props.send({ type: "begin" })}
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
                          disabled={working()}
                          data-testid={"receipt/" + i()}
                          onClick={() => props.send({ type: "receipt", index: i() })}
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
                <summary data-testid="fold.fingerprint">{t("fingerprint.summary")}</summary>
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
                        disabled={working()}
                        data-testid="original"
                        onClick={() => props.send({ type: "original" })}
                      >
                        {t("files.original")}
                      </Button>
                      <Button
                        class="justify-start"
                        variant="link"
                        size="sm"
                        disabled={working()}
                        data-testid="changed"
                        onClick={() => props.send({ type: "changed" })}
                      >
                        {t("files.changed")}
                      </Button>
                    </div>
                    <details>
                      <summary data-testid="fold.lean">{t("files.lean.summary")}</summary>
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
        <Progress message={progress()} />
      </Show>
    </>
  );
}
export function Page(props: Props): JSX.Element {
  return (
    <>
      <Masthead name={t("brand.name")} badge={t("brand.badge")} class="frame gap-x-5">
        <span class="workspace">{t("brand.workspace")}</span>
      </Masthead>
      <main class="frame">
        <Demo state={props.state} send={props.send} />
      </main>
      <footer class="frame">{t("footer.note")}</footer>
    </>
  );
}
