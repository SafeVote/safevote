import { For, Show, type JSX } from "solid-js";
import { Button } from "../components/button.tsx";
import { Panel } from "../components/card.tsx";
import { Input } from "../components/input.tsx";
import { LanguageSwitch } from "../components/language-switch.tsx";
import { Masthead } from "../components/masthead.tsx";
import { compareCatalogues, type CompareMessages } from "../i18n/compare.ts";
import type { Picked } from "../session.ts";
import type { Checkpoint, Intent, Side, State } from "./session.ts";

type Props = {
  messages: CompareMessages;
  selectLanguage: (locale: string) => void;
  state: State;
  send: (intent: Intent) => void;
  pick: (file: File) => Picked;
};
const sides = ["left", "right"] as const;
// Keep each lookup reactive without remounting the file and clock controls.
function translator(props: Pick<Props, "messages">): CompareMessages["t"] {
  return (key, ...args) => props.messages.t(key, ...args);
}
const moment = (t: CompareMessages["t"], seconds: number) => {
  const time = new Date(seconds * 1000);
  return Number.isNaN(time.valueOf())
    ? t("report.seconds", { seconds: String(seconds) })
    : t("report.time", { time });
};

function TimeWindow(props: Props): JSX.Element {
  const t = translator(props);
  return (
    <div class="col-span-full grid gap-3">
      <label>
        <span class="flex min-h-10 cursor-pointer items-center gap-3 font-semibold">
          <input
            type="checkbox"
            class="size-5 shrink-0 accent-primary"
            data-testid="window"
            checked={props.state.window}
            onChange={(event) => props.send({ type: "window", value: event.currentTarget.checked })}
          />
          {t("window.enable")}
        </span>
      </label>
      <Show when={props.state.window}>
        <Panel class="compare-panel">
          <p id="window-help" class="text-sm">
            {t("window.help")}
          </p>
          <div class="grid gap-4 md:grid-cols-3">
            <For each={["now", "maxAge", "futureSkew"] as const}>
              {(key) => {
                const invalid = () => props.state[`${key}Invalid` as const];
                return (
                  <label class="grid-rows-[1fr_auto]">
                    <span>{t(`window.${key}` as const)}</span>
                    <Input
                      data-testid={key}
                      value={props.state[key]}
                      inputmode="numeric"
                      autocomplete="off"
                      required
                      aria-describedby="window-help"
                      aria-invalid={invalid()}
                      onInput={(event) =>
                        props.send({ type: key, value: event.currentTarget.value })
                      }
                    />
                    <Show when={invalid()}>
                      <span class="comparison-error">{t("window.invalid")}</span>
                    </Show>
                  </label>
                );
              }}
            </For>
          </div>
        </Panel>
      </Show>
    </div>
  );
}

function Details(props: Props): JSX.Element {
  const t = translator(props);
  return (
    <Panel class="compare-panel">
      <h2>{t("election.title")}</h2>
      <p>{t("election.help")}</p>
      <div class="compare-pair">
        <label>
          {t("election.format")}
          <select
            data-testid="format"
            value={props.state.format ?? ""}
            onChange={(event) => {
              const value = event.currentTarget.value;
              if (value === "SVT1" || value === "SVX1") props.send({ type: "format", value });
            }}
          >
            <option value="" disabled selected>
              {t("election.choose")}
            </option>
            <option value="SVT1">SVT1</option>
            <option value="SVX1">SVX1</option>
          </select>
        </label>
        <label>
          {t("election.mode")}
          <select
            data-testid="mode"
            value={props.state.mode ?? ""}
            onChange={(event) => {
              const value = event.currentTarget.value;
              if (value === "test" || value === "live") props.send({ type: "mode", value });
            }}
          >
            <option value="" disabled selected>
              {t("election.choose")}
            </option>
            <option value="test">{t("election.test")}</option>
            <option value="live">{t("election.live")}</option>
          </select>
        </label>
      </div>
      <For each={["pin", "code"] as const}>
        {(key) => {
          const invalid = () => (key === "pin" ? props.state.pinInvalid : props.state.codeInvalid);
          return (
            <label>
              {t(key === "pin" ? "election.pin" : "election.code")}
              <Input
                data-testid={key}
                value={props.state[key]}
                autocomplete="off"
                autocapitalize="off"
                spellcheck={false}
                aria-invalid={invalid()}
                placeholder={t("election.hint")}
                onInput={(event) => props.send({ type: key, value: event.currentTarget.value })}
              />
              <Show when={invalid()}>
                <span class="comparison-error">{t("election.invalid")}</span>
              </Show>
            </label>
          );
        }}
      </For>
      <p class="compare-guide">{t("election.original")}</p>
    </Panel>
  );
}

function Records(props: Props): JSX.Element {
  const t = translator(props);
  return (
    <Panel class="compare-panel">
      <h2>{t("source.title")}</h2>
      <label class="flex min-h-10 items-center gap-3">
        <input
          type="checkbox"
          class="size-5 shrink-0 accent-primary"
          data-testid="signed"
          checked={props.state.signed}
          onChange={(e) => props.send({ type: "signed", value: e.currentTarget.checked })}
        />
        {t("delivery.enable")}
      </label>
      <Show when={props.state.signed} fallback={<p>{t("source.help")}</p>}>
        <p id="delivery-help">{t("delivery.help")}</p>
        <label>
          {t("delivery.request")}
          <Input
            data-testid="request-file"
            type="file"
            aria-describedby="delivery-help"
            aria-invalid={props.state.requestFileInvalid}
            onChange={(e) => {
              const f = e.currentTarget.files?.item(0);
              props.send({ type: "requestFile", file: f ? props.pick(f) : null });
            }}
          />
        </label>
        <Show when={props.state.requestFileInvalid}>
          <p class="comparison-error">{t("result.source.policy")}</p>
        </Show>
      </Show>
      <For each={sides}>
        {(side) => {
          const source = () => props.state[side];
          return (
            <div class="source-block">
              <label>
                {t(side === "left" ? "source.left" : "source.right")}
                <Input
                  data-testid={side}
                  type="file"
                  aria-invalid={source().problem !== null}
                  onChange={(event) => {
                    const file = event.currentTarget.files?.item(0);
                    props.send({ type: "file", side, file: file ? props.pick(file) : null });
                  }}
                />
              </label>
              <Show when={source().problem}>
                {(problem) => (
                  <span class="comparison-error">
                    {t(
                      problem() === "empty"
                        ? "source.empty"
                        : props.state.signed
                          ? "delivery.oversize"
                          : "source.oversize",
                    )}
                  </span>
                )}
              </Show>
              <label class="source-label">
                {t(side === "left" ? "source.leftLabel" : "source.rightLabel")}
                <Input
                  data-testid={`label/${side}`}
                  value={source().label}
                  placeholder={t("source.placeholder")}
                  autocomplete="off"
                  onInput={(event) =>
                    props.send({ type: "label", side, value: event.currentTarget.value })
                  }
                />
              </label>
            </div>
          );
        }}
      </For>
    </Panel>
  );
}

function Stamp(props: {
  messages: CompareMessages;
  side: Side;
  stage: "throughCanvass" | "final";
  entry: Checkpoint;
}): JSX.Element {
  const t = translator(props);
  const c = () => props.entry;
  return (
    <section
      class="comparison-stamp"
      data-testid={`${props.side}-${props.stage}`}
      data-root={c().root}
      data-size={c().size}
    >
      <h3>{t(props.stage === "final" ? "report.final" : "report.throughCanvass")}</h3>
      <p>{t("report.entries", { count: c().size })}</p>
      <dl>
        <dt>{t("report.root")}</dt>
        <dd>
          <code>{c().root}</code>
        </dd>
        <dt>{t("report.intake")}</dt>
        <dd>{moment(t, c().intakeSignedAt)}</dd>
        <For each={c().witnesses}>
          {(w) => (
            <>
              <dt>{t("report.witness", { number: w.index + 1 })}</dt>
              <dd data-signed-at={w.signedAt}>{moment(t, w.signedAt)}</dd>
            </>
          )}
        </For>
      </dl>
      <details>
        <summary>{t("report.details")}</summary>
        <p>{t("report.origin")}</p>
        <code>{c().origin}</code>
        <For each={c().witnesses}>
          {(w) => (
            <p>
              <b>{w.index + 1}</b> <code>{w.name}</code>
            </p>
          )}
        </For>
      </details>
    </section>
  );
}

function Result(props: Props): JSX.Element {
  const t = translator(props);
  const s = () => props.state;
  return (
    <section data-testid="result" class="comparison-result">
      <div class="summary-band" data-verdict={s().status}>
        <h2>{props.messages.lookup("status." + s().status)}</h2>
        <Show when={s().conflict}>
          {(reason) => <strong>{props.messages.lookup("conflict." + reason())}</strong>}
        </Show>
        <p>
          {s().status === "incomplete"
            ? (props.messages.lookup("result." + s().reason) ?? t("result.incomplete"))
            : props.messages.lookup("result." + s().status)}
        </p>
        <Show when={s().reason}>
          {(reason) => (
            <p>
              {t("result.reason")} <code>{reason()}</code>
            </p>
          )}
        </Show>
        <Show when={s().report}>
          <p>{t("result.caution")}</p>
        </Show>
      </div>
      <Show when={s().report}>
        {(report) => (
          <>
            <Show when={s().review}>
              {(review) => (
                <section
                  class="summary-band"
                  data-testid="window-result"
                  data-satisfied={String(review().satisfied)}
                  data-verdict={review().satisfied ? "agreed" : "incomplete"}
                >
                  <h2>{t(review().satisfied ? "window.met" : "window.missed")}</h2>
                  <p>
                    {review().policy.sourcesRequired
                      ? t(review().satisfied ? "delivery.success" : "delivery.failure")
                      : t(review().satisfied ? "window.success" : "window.failure")}
                  </p>
                  <p class="text-sm">
                    {t("window.policy", {
                      now: String(review().policy.now),
                      age: review().policy.maxAge,
                      skew: review().policy.futureSkew,
                    })}
                  </p>
                </section>
              )}
            </Show>
            <p>{t("report.note")}</p>
            <div class="compare-grid">
              <For each={sides}>
                {(side) => {
                  const source = () => s()[side];
                  return (
                    <Panel class="compare-panel">
                      <h2>
                        {source().label || t(side === "left" ? "source.left" : "source.right")}
                      </h2>
                      <p>
                        <bdi>{source().file?.name}</bdi>
                      </p>
                      <Show when={source().selectedAt !== null}>
                        <p>
                          {t("source.local", { time: new Date((source().selectedAt ?? 0) * 1000) })}
                        </p>
                      </Show>
                      <Show when={s().review?.assessment[side]}>
                        {(assessment) => (
                          <div
                            class="compare-guide mt-0 data-[quorum=false]:bg-warning-surface data-[quorum=false]:text-warning-ink"
                            data-testid={`${side}-window`}
                            data-quorum={String(assessment().quorum)}
                          >
                            <Show when={assessment().source}>
                              {(delivery) => (
                                <div
                                  data-testid={`${side}-delivery`}
                                  data-current={String(delivery().inWindow)}
                                >
                                  <p>
                                    {t(
                                      delivery().inWindow ? "delivery.timely" : "delivery.outside",
                                    )}
                                  </p>
                                  <p>
                                    {t("delivery.issued")} {moment(t, delivery().issuedAt)}
                                  </p>
                                  <p class="break-all">
                                    {t("delivery.key")} <bdi>{delivery().keyDigest}</bdi>
                                  </p>
                                </div>
                              )}
                            </Show>
                            <strong>
                              {t(assessment().quorum ? "window.enough" : "window.short")}
                            </strong>
                            <p>
                              {t("window.counts", {
                                needed: assessment().threshold,
                                signed: assessment().inWindow.length,
                                early: assessment().stale.length,
                                late: assessment().future.length,
                              })}
                            </p>
                          </div>
                        )}
                      </Show>
                      <Stamp
                        messages={props.messages}
                        side={side}
                        stage="throughCanvass"
                        entry={report()[side].throughCanvass}
                      />
                      <Stamp
                        messages={props.messages}
                        side={side}
                        stage="final"
                        entry={report()[side].final}
                      />
                    </Panel>
                  );
                }}
              </For>
            </div>
          </>
        )}
      </Show>
    </section>
  );
}

export function View(props: Props): JSX.Element {
  const t = translator(props);
  const busy = () => props.state.status === "checking";
  const stage = () => {
    const status = props.state.status;
    if (status === "checking") return "running";
    if (status === "editing" || status === "cancelled") return "idle";
    return status;
  };
  return (
    <>
      <Masthead
        name={t("brand.name")}
        badge={t("brand.badge")}
        class="compare-width max-sm:gap-x-2"
      >
        <LanguageSwitch
          catalogues={compareCatalogues}
          label={t("language")}
          locale={props.messages.locale}
          select={props.selectLanguage}
        />
      </Masthead>
      <main class="compare-width">
        <div class="compare-intro">
          <p>{t("intro.scope")}</p>
          <h1>{t("intro.title")}</h1>
          <p>{t("intro.body")}</p>
        </div>
        <form
          autocomplete="off"
          onSubmit={(e) => {
            e.preventDefault();
            props.send({ type: "compare" });
          }}
          onReset={() => props.send({ type: "reset" })}
        >
          <fieldset class="compare-grid" disabled={busy()}>
            <Details {...props} />
            <Records {...props} />
            <Show when={!props.state.signed}>
              <TimeWindow {...props} />
            </Show>
          </fieldset>
          <div class="compare-actions">
            <Show
              when={busy()}
              fallback={
                <Button type="submit" data-testid="compare" disabled={!props.state.ready}>
                  {t("action.compare")}
                </Button>
              }
            >
              <Button
                data-testid="cancel"
                variant="outline"
                onClick={() => props.send({ type: "cancel" })}
              >
                {t("action.cancel")}
              </Button>
            </Show>
            <Button type="reset" variant="ghost" disabled={busy()} data-testid="reset">
              {t("action.reset")}
            </Button>
            <output
              data-testid="status"
              data-state={stage()}
              data-reason={props.state.reason ?? undefined}
            >
              {props.state.status === "editing" && props.state.ready
                ? t("status.ready")
                : props.state.status === "editing" && props.state.signed
                  ? t("delivery.prompt")
                  : props.state.status === "editing" && props.state.window
                    ? t("window.prompt")
                    : props.messages.lookup("status." + props.state.status)}
              <Show when={props.state.review}>
                {(review) => (
                  <span class="sr-only">
                    {" "}
                    {t(review().satisfied ? "window.met" : "window.missed")}
                  </span>
                )}
              </Show>
            </output>
          </div>
        </form>
        <Show when={stage() !== "idle" && !busy()}>
          <Result {...props} />
        </Show>
      </main>
    </>
  );
}
