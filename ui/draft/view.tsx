import { ElectionRules } from "../components/election-rules.tsx";
import { Index, Match, Show, Switch, createEffect, createMemo, on, type JSX } from "solid-js";
import { Button } from "../components/button.tsx";
import { Panel } from "../components/card.tsx";
import { Choice } from "../components/choice.tsx";
import { Masthead } from "../components/masthead.tsx";
import { i18n } from "../i18n/draft.ts";
import type { Contest, Intent, State } from "./session.ts";

const { t } = i18n;
type Props = { state: State; send: (intent: Intent) => void };

function BallotArt(): JSX.Element {
  return (
    <svg class="draft-art" viewBox="0 0 320 178" fill="none" aria-hidden="true">
      <ellipse cx="157" cy="162" rx="122" ry="7" class="fill-border" />
      <path d="M42 157a114 114 0 0 1 228 0" class="fill-secondary" />
      <g class="stroke-primary" stroke-linejoin="round" stroke-linecap="round">
        <path d="M19 157h284M35 151h42m162 0h45" />
        <g stroke-width="1.6">
          <path d="M93 155Q63 130 55 95m30 51q-15-24-13-49m143 57q31-20 40-52m-27 44q9-28 5-53" />
          <g class="fill-inverse-accent">
            <path d="M64 117Q38 108 44 77q20 16 20 40Zm11 7q-14-22 4-45 10 24-4 45Zm7 23q-32-1-43-21 29-2 43 21Z" />
            <path d="M232 124q-20-20-5-47 13 19 5 47Zm12 7q-1-30 27-44-4 26-27 44Zm-14 17q13-23 46-20-14 20-46 20Z" />
          </g>
        </g>
        <g transform="rotate(-8 143 86)" stroke-width="2.4">
          <rect x="94" y="22" width="109" height="131" rx="7" class="fill-inverse-accent" />
          <rect x="89" y="17" width="109" height="131" rx="7" class="fill-background" />
          <path d="M106 37h53" stroke-width="5" />
          <path d="M106 47h75" stroke-width="1.3" />
          <g class="fill-secondary">
            <circle cx="114" cy="68" r="8" />
            <circle cx="114" cy="95" r="8" />
            <circle cx="114" cy="122" r="8" />
          </g>
          <path d="M134 68h43m-43 27h32m-32 27h39" stroke-width="3" />
          <path d="m108 93 6 7 15-18" stroke-width="4.5" />
        </g>
        <g transform="rotate(31 210 92)" stroke-width="2.4">
          <path d="M199 47a10 10 0 0 1 20 0v86l-10 22-10-22Z" class="fill-badge" />
          <path d="M199 54h20v79l-10-3-10 3Z" class="fill-inverse-accent" />
          <path d="M209 55v75m-10-68h20" stroke-width="1.5" />
          <path d="m205 146 4 9 4-9Z" class="fill-primary" />
        </g>
        <path d="M44 47h16m-8-8v16m204 1h12m-6-6v12m-53-48h10m-5-5v10" stroke-width="2" />
      </g>
    </svg>
  );
}

function Arrow(): JSX.Element {
  return (
    <svg class="size-5 shrink-0" viewBox="0 0 20 20" aria-hidden="true" fill="none">
      <path
        d="M3 10h14m-6-6 6 6-6 6"
        stroke="currentColor"
        stroke-width="2"
        stroke-linecap="round"
        stroke-linejoin="round"
      />
    </svg>
  );
}

function Cancel(props: Props & { action: "cancel" | "reset" }): JSX.Element {
  return (
    <Button
      variant="ghost"
      data-testid={props.action}
      onClick={() => props.send({ type: props.action })}
    >
      {t("cancel")}
    </Button>
  );
}

function Question(props: Props & { contest: Contest; index: number }): JSX.Element {
  const contest = () => props.contest;
  const selected = () => props.state.selections.find(([id]) => id === contest().id)?.[1];
  const single = () => contest().votesAllowed === 1;
  const name = () => `question-${props.index}`;
  const toggle = (option: string) => props.send({ type: "toggle", contest: contest().id, option });
  const skip = () => props.send({ type: "skip", contest: contest().id });
  return (
    <Panel class="draft-question">
      <fieldset disabled={!props.state.ballot?.rules.known} aria-describedby={name() + "-help"}>
        <legend>
          <bdi>{contest().title}</bdi>
        </legend>
        <p id={name() + "-help"}>
          {single() ? t("single") : t("multiple", { count: contest().votesAllowed })}
        </p>
        <div class="draft-options">
          <Index each={contest().options}>
            {(option) => {
              const checked = () => selected()?.includes(option().id) ?? false;
              const test = () => `toggle/${contest().id}/${option().id}`;
              return (
                <Show
                  when={single()}
                  fallback={
                    <label class="draft-check">
                      <input
                        type="checkbox"
                        checked={checked()}
                        data-testid={test()}
                        disabled={!checked() && selected()?.length === contest().votesAllowed}
                        onChange={() => toggle(option().id)}
                      />
                      <bdi>{option().title}</bdi>
                    </label>
                  }
                >
                  <Choice
                    name={name()}
                    data-testid={test()}
                    checked={checked()}
                    onChange={() => toggle(option().id)}
                  >
                    <bdi>{option().title}</bdi>
                  </Choice>
                </Show>
              );
            }}
          </Index>
          <Show
            when={single()}
            fallback={
              <Button
                variant="outline"
                aria-pressed={selected()?.length === 0}
                data-testid={`skip/${contest().id}`}
                onClick={skip}
              >
                {t("skip")}
              </Button>
            }
          >
            <Choice
              name={name()}
              checked={selected()?.length === 0}
              data-testid={`skip/${contest().id}`}
              onChange={skip}
            >
              {t("skip")}
            </Choice>
          </Show>
        </div>
      </fieldset>
    </Panel>
  );
}

function Answer(props: Props & { contest: Contest }): JSX.Element {
  const selected = () => props.state.selections.find(([id]) => id === props.contest.id)?.[1];
  return (
    <Panel class="draft-answer">
      <h2>
        <bdi>{props.contest.title}</bdi>
      </h2>
      <div class="draft-summary" data-testid={`answer/${props.contest.id}`}>
        <Show when={selected()?.length !== 0} fallback={<span>{t("skipped")}</span>}>
          <Index each={props.contest.options.filter((option) => selected()?.includes(option.id))}>
            {(option) => (
              <strong>
                <bdi>{option().title}</bdi>
              </strong>
            )}
          </Index>
        </Show>
      </div>
    </Panel>
  );
}

function BallotPage(props: Props): JSX.Element {
  const review = () => props.state.status === "review";
  return (
    <Show when={props.state.ballot}>
      {(ballot) => (
        <div class="draft-ballot">
          <div class="draft-step">
            <bdi>{ballot().title}</bdi>
            <span>{t("progress", { step: review() ? 2 : 1 })}</span>
          </div>
          <div class="draft-track" aria-hidden="true">
            <span />
            <span />
          </div>
          <h1 tabindex="-1" aria-describedby={props.state.updated ? "draft-update" : undefined}>
            {review() ? t("review") : t("choose")}
          </h1>
          <Show when={props.state.updated}>
            <p class="draft-update" id="draft-update" data-testid="updated">
              {review() ? t("updatedReview") : t("updated")}
            </p>
          </Show>
          <Show when={!review()}>
            <ElectionRules rules={ballot().rules} locale={i18n.locale} />
          </Show>
          <Index each={ballot().contests}>
            {(contest, index) => (
              <Show
                when={review()}
                fallback={<Question {...props} contest={contest()} index={index} />}
              >
                <Answer {...props} contest={contest()} />
              </Show>
            )}
          </Index>
          <div class="draft-actions">
            <Show
              when={review()}
              fallback={
                <Button
                  size="lg"
                  data-testid="prepare"
                  disabled={!props.state.ready}
                  onClick={() => props.send({ type: "prepare" })}
                >
                  {t("prepare")} <Arrow />
                </Button>
              }
            >
              <p>{t("discard")}</p>
              <Button
                size="lg"
                data-testid="confirm"
                onClick={() => props.send({ type: "confirm" })}
              >
                {t("confirm")}
              </Button>
              <Button
                variant="outline"
                data-testid="edit"
                onClick={() => props.send({ type: "edit" })}
              >
                {t("edit")}
              </Button>
            </Show>
            <Cancel {...props} action="reset" />
          </div>
        </div>
      )}
    </Show>
  );
}

export function DraftView(props: Props): JSX.Element {
  const status = createMemo(() => props.state.status);
  const busy = () => {
    const phase = status();
    return phase === "loading" ||
      phase === "preparing" ||
      phase === "retiring" ||
      phase === "refreshing"
      ? t(phase)
      : "";
  };
  let page: HTMLDivElement | undefined;
  // Only a phase change moves focus. Changing a radio keeps the user's place.
  createEffect(
    on(
      status,
      () => {
        page?.querySelector("h1")?.focus({ preventScroll: true });
        page?.scrollIntoView({ block: "start" });
      },
      { defer: true },
    ),
  );
  return (
    <div
      ref={(el) => {
        page = el;
      }}
      class="draft-page"
      data-status={status()}
    >
      <Masthead name={t("brand")} badge={t("badge")} class="draft-width max-sm:pb-2.5" />
      <main class="draft-width">
        <Switch>
          <Match when={status() === "choosing" || status() === "review"}>
            <BallotPage {...props} />
          </Match>
          <Match when={busy()}>
            <div class="draft-message">
              <span class="draft-spinner motion-safe:animate-spin" aria-hidden="true" />
              <h1 tabindex="-1" aria-live="polite">
                {busy()}
              </h1>
              <p>{t("wait")}</p>
              <Cancel {...props} action="cancel" />
            </div>
          </Match>
          <Match when={status() === "opening"}>
            <div class="draft-message">
              <BallotArt />
              <h1 tabindex="-1">{t("welcome")}</h1>
              <p>{t("explanation")}</p>
              <div class="draft-exercises">
                <Button size="lg" data-testid="start" onClick={() => props.send({ type: "start" })}>
                  {t("start")} <Arrow />
                </Button>
                <Button
                  variant="outline"
                  data-testid="start-update"
                  onClick={() => props.send({ type: "startUpdate" })}
                >
                  {t("startUpdate")}
                </Button>
                <Button
                  variant="outline"
                  data-testid="start-reissue"
                  onClick={() => props.send({ type: "startReissue" })}
                >
                  {t("startReissue")}
                </Button>
              </div>
              <p class="draft-privacy">{t("privacy")}</p>
            </div>
          </Match>
          <Match when={status() === "reissued"}>
            <div class="draft-message">
              <svg aria-hidden="true" class="draft-key" viewBox="0 0 80 80" fill="none">
                <circle cx="40" cy="40" r="39" class="fill-secondary" />
                <g stroke="currentColor" stroke-linecap="round" stroke-linejoin="round">
                  <path
                    d="M38 34a14 14 0 1 1 9 9l-5 5h-6v6h-6v6H20V51Z"
                    class="fill-inverse-accent"
                    stroke-width="2.5"
                  />
                  <circle cx="54" cy="26" r="4" class="fill-background" stroke-width="2.5" />
                  <path d="M19 27h10m-5-5v10m29 24h12m-6-6v12" stroke-width="2" />
                </g>
              </svg>
              <h1 tabindex="-1" aria-describedby="replacement-help">
                {t("reissued")}
              </h1>
              <p id="replacement-help">{t("replacementHelp")}</p>
              <Button
                size="lg"
                data-testid="use-replacement"
                onClick={() => props.send({ type: "useReplacement" })}
              >
                {t("useReplacement")} <Arrow />
              </Button>
              <Button
                variant="ghost"
                data-testid="reset"
                onClick={() => props.send({ type: "reset" })}
              >
                {t("back")}
              </Button>
            </div>
          </Match>
          <Match when={status() === "done" || status() === "error"}>
            <div class="draft-message">
              <Show when={status() === "done"}>
                <svg aria-hidden="true" class="draft-checkmark" viewBox="0 0 48 48" fill="none">
                  <path
                    d="m10 24 9 9 19-20"
                    stroke="currentColor"
                    stroke-width="4"
                    stroke-linecap="round"
                    stroke-linejoin="round"
                  />
                </svg>
              </Show>
              <h1 tabindex="-1">{status() === "done" ? t("done") : t("error")}</h1>
              <p>{status() === "done" ? t("cleared") : t(props.state.reason ?? "preparation")}</p>
              <Button size="lg" data-testid="start" onClick={() => props.send({ type: "start" })}>
                {status() === "done" ? t("again") : t("retry")}
              </Button>
              <Button
                variant="ghost"
                data-testid="reset"
                onClick={() => props.send({ type: "reset" })}
              >
                {t("back")}
              </Button>
            </div>
          </Match>
        </Switch>
      </main>
    </div>
  );
}
