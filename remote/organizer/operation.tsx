// Public election data only. The host owns the reviewed request, session
// checks, idempotent retry and the bytes behind the download.
import {
  Match,
  Show,
  Switch,
  createEffect,
  createMemo,
  createUniqueId,
  on,
  type JSX,
} from "solid-js";
import { Button } from "../../ui/components/button.tsx";
import { Panel } from "../../ui/components/card.tsx";
import { createI18n } from "../../ui/i18n/index.ts";
import type { State } from "./logic/operation.ts";
import type { Operation, Result } from "./operation-port.ts";

const { t } = createI18n(
  {
    en: {
      replace: "Voting key replacement",
      finish: "Election close and count",
      "review.replace": "Replace a voter’s key",
      "review.finish": "Close voting and count ballots",
      "confirm.replace": "Confirm key replacement",
      "confirm.finish": "Confirm the close and count",
      "effect.replace":
        "The old key will stop working. Earlier ballots from this voter will no longer count. The voter must vote again with the replacement key.",
      "effect.finish":
        "Closing permanently stops new ballots and key replacements. SafeVote will count the eligible ballots in the record shown here.",
      check: "Compare these details with your independent copy before continuing.",
      definition: "Election definition",
      code: "Election code",
      target: "Voter’s public ID",
      replacement: "New voting key digest",
      size: "Entries in the reviewed record",
      root: "Root of the reviewed record",
      "proceed.replace": "Review key replacement",
      "proceed.finish": "Review close and count",
      "submit.replace": "Replace voting key",
      "submit.finish": "Close voting and count",
      cancel: "Cancel",
      working: "Waiting for confirmation…",
      progress: "Keep this page open while SafeVote checks the result.",
      "still-open": "Too early to close voting",
      closeLater:
        "SafeVote declined the close and count. At or after the scheduled closing time, refresh the assignment and review the latest record before trying again.",
      "outside-window": "Voting key replacement declined",
      votingHours:
        "Keys can only be replaced while voting is open. If voting has not started yet, refresh the assignment when it opens and review the latest record.",
      stale: "Review out of date",
      changed:
        "The election or record has changed. Refresh and review the latest details before deciding again.",
      forbidden: "This action is unavailable",
      account: "Check that you’re signed in to the assigned account, then refresh.",
      refresh: "Refresh assignment",
      uncertain: "Result unconfirmed",
      uncertainHelp:
        "The action may already have taken effect. Retry the same request to check its result. The election and reviewed record will stay the same.",
      retry: "Retry the same request",
      "done.replace": "Voting key replaced",
      "done.finish": "Voting closed and ballots counted",
      "next.replace":
        "Ask the voter to vote again using the replacement key. Save the updated election record for verification.",
      "next.finish":
        "Save the final record so others can verify the count. A blank ballot counts toward turnout without adding a Yes or No vote.",
      counted: "Ballots counted",
      yes: "Yes",
      no: "No",
      "download.replace": "Download updated election record",
      "download.finish": "Download final election record",
    },
  },
  { locale: "en" },
);

interface Props {
  operation: Operation;
  phase: State["phase"];
  result: Result | null;
  review: () => void;
  cancel: () => void;
  confirm: () => void;
  refresh: () => void;
  download: () => void;
}

function Details(props: { operation: Operation }): JSX.Element {
  return (
    <>
      <h3>
        <bdi>{props.operation.title}</bdi>
      </h3>
      <p>
        <bdi>{props.operation.question}</bdi>
      </p>
      <dl class="operation-details">
        <Show when={props.operation.action === "replace"}>
          <div>
            <dt>{t("target")}</dt>
            <dd>
              <code data-testid="operation.target" dir="ltr">
                {props.operation.target}
              </code>
            </dd>
          </div>
          <div>
            <dt>{t("replacement")}</dt>
            <dd>
              <code data-testid="operation.replacement" dir="ltr">
                {props.operation.replacement}
              </code>
            </dd>
          </div>
        </Show>
        <div>
          <dt>{t("definition")}</dt>
          <dd>
            <code dir="ltr">{props.operation.definition}</code>
          </dd>
        </div>
        <div>
          <dt>{t("code")}</dt>
          <dd>
            <code dir="ltr">{props.operation.election}</code>
          </dd>
        </div>
        <div>
          <dt>{t("size")}</dt>
          <dd class="operation-size" data-testid="operation.size">
            {props.operation.head.size}
          </dd>
        </div>
        <div>
          <dt>{t("root")}</dt>
          <dd>
            <code data-testid="operation.root" dir="ltr">
              {props.operation.head.root}
            </code>
          </dd>
        </div>
      </dl>
    </>
  );
}

function Totals(props: { result: Extract<Result, { action: "finish" }> }): JSX.Element {
  return (
    <dl class="operation-totals">
      <div>
        <dt>{t("counted")}</dt>
        <dd data-testid="operation.total">{props.result.counted}</dd>
      </div>
      <div>
        <dt>{t("yes")}</dt>
        <dd data-testid="operation.column/1">{props.result.totals[0]}</dd>
      </div>
      <div>
        <dt>{t("no")}</dt>
        <dd data-testid="operation.column/2">{props.result.totals[1]}</dd>
      </div>
    </dl>
  );
}

export function OperationPanel(props: Props): JSX.Element {
  const id = createUniqueId();
  const action = () => props.operation.action;
  const phase = createMemo(() => props.phase);
  const title = () => {
    const step = phase();
    if (step === "review" || step === "confirm" || step === "done")
      return t(`${step}.${action()}` as const);
    return t(step);
  };
  const count = () => {
    const result = props.result;
    return result?.action === "finish" && action() === "finish" ? result : null;
  };
  let heading: HTMLHeadingElement | undefined;
  createEffect(
    on(
      phase,
      () => {
        // Never move focus directly onto the irreversible action.
        queueMicrotask(() => heading?.focus());
      },
      { defer: true },
    ),
  );
  return (
    <Panel class="panel operation-panel" data-testid="operation.panel" data-phase={phase()}>
      <section aria-labelledby={id}>
        <Show when={phase() !== "forbidden"}>
          <p class="eyebrow">{t(action())}</p>
        </Show>
        <h2
          id={id}
          tabIndex={-1}
          ref={(el) => {
            heading = el;
          }}
        >
          {title()}
        </h2>
        <Switch>
          <Match when={phase() === "review" || phase() === "confirm"}>
            <p class="operation-effect" id={id + "-effect"}>
              {t(`effect.${action()}` as const)}
            </p>
            <p>{t("check")}</p>
          </Match>
          <Match when={phase() === "working"}>
            <output>{t("progress")}</output>
          </Match>
          <Match when={phase() === "still-open"}>
            <p class="operation-effect">{t("closeLater")}</p>
          </Match>
          <Match when={phase() === "outside-window"}>
            <p class="operation-effect">{t("votingHours")}</p>
          </Match>
          <Match when={phase() === "stale"}>
            <p class="operation-effect">{t("changed")}</p>
          </Match>
          <Match when={phase() === "forbidden"}>
            <p>{t("account")}</p>
          </Match>
          <Match when={phase() === "uncertain"}>
            <p class="operation-effect" id={id + "-retry"}>
              {t("uncertainHelp")}
            </p>
          </Match>
          <Match when={phase() === "done"}>
            <p>{t(`next.${action()}` as const)}</p>
            <Show when={count()} keyed>
              {(result) => <Totals result={result} />}
            </Show>
          </Match>
        </Switch>
        <Show when={phase() !== "forbidden"}>
          <Details operation={props.operation} />
        </Show>
        <div class="operation-actions">
          <Switch>
            <Match when={phase() === "review"}>
              <Button data-testid="operation.review" onClick={() => props.review()}>
                {t(`proceed.${action()}` as const)}
              </Button>
            </Match>
            <Match when={phase() === "confirm"}>
              <Button
                variant="outline"
                data-testid="operation.cancel"
                onClick={() => props.cancel()}
              >
                {t("cancel")}
              </Button>
              <Button
                variant="destructive"
                data-testid="operation.confirm"
                aria-describedby={id + "-effect"}
                onClick={() => props.confirm()}
              >
                {t(`submit.${action()}` as const)}
              </Button>
            </Match>
            <Match
              when={
                phase() === "stale" ||
                phase() === "forbidden" ||
                phase() === "still-open" ||
                phase() === "outside-window"
              }
            >
              <Button data-testid="operation.refresh" onClick={() => props.refresh()}>
                {t("refresh")}
              </Button>
            </Match>
            <Match when={phase() === "uncertain"}>
              <Button
                data-testid="operation.confirm"
                aria-describedby={id + "-retry"}
                onClick={() => props.confirm()}
              >
                {t("retry")}
              </Button>
            </Match>
            <Match when={phase() === "done" && props.result?.action === action()}>
              <Button data-testid="operation.download" onClick={() => props.download()}>
                {t(`download.${action()}` as const)}
              </Button>
            </Match>
          </Switch>
        </div>
      </section>
    </Panel>
  );
}
