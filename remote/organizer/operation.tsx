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
import { i18n } from "../../ui/i18n/organizer.ts";
import type { State } from "./logic/operation.ts";
import type { Operation, Result } from "./operation-port.ts";

const { t } = i18n;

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
            <dt>{t("operation.target")}</dt>
            <dd>
              <code data-testid="operation.target" dir="ltr">
                {props.operation.target}
              </code>
            </dd>
          </div>
          <div>
            <dt>{t("operation.replacement")}</dt>
            <dd>
              <code data-testid="operation.replacement" dir="ltr">
                {props.operation.replacement}
              </code>
            </dd>
          </div>
        </Show>
        <div>
          <dt>{t("operation.definition")}</dt>
          <dd>
            <code dir="ltr">{props.operation.definition}</code>
          </dd>
        </div>
        <div>
          <dt>{t("operation.code")}</dt>
          <dd>
            <code dir="ltr">{props.operation.election}</code>
          </dd>
        </div>
        <div>
          <dt>{t("operation.size")}</dt>
          <dd class="operation-size" data-testid="operation.size">
            {props.operation.head.size}
          </dd>
        </div>
        <div>
          <dt>{t("operation.root")}</dt>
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
        <dt>{t("operation.counted")}</dt>
        <dd data-testid="operation.total">{props.result.counted}</dd>
      </div>
      <div>
        <dt>{t("operation.yes")}</dt>
        <dd data-testid="operation.column/1">{props.result.totals[0]}</dd>
      </div>
      <div>
        <dt>{t("operation.no")}</dt>
        <dd data-testid="operation.column/2">{props.result.totals[1]}</dd>
      </div>
    </dl>
  );
}

export function OperationPanel(props: Props): JSX.Element {
  const id = createUniqueId();
  const action = () => props.operation.action;
  const consequence = () => props.operation.effect ?? "finish";
  const phase = createMemo(() => props.phase);
  const title = () => {
    const step = phase();
    if (step === "review" || step === "confirm" || step === "done")
      return t(`operation.${step}.${action()}` as const);
    return t(`operation.${step}` as const);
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
          <p class="eyebrow">{t(`operation.${action()}` as const)}</p>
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
              {t(`operation.effect.${consequence()}` as const)}
            </p>
            <p>{t("operation.check")}</p>
          </Match>
          <Match when={phase() === "working"}>
            <output>{t("operation.progress")}</output>
          </Match>
          <Match when={phase() === "still-open"}>
            <p class="operation-effect">{t("operation.closeLater")}</p>
          </Match>
          <Match when={phase() === "outside-window"}>
            <p class="operation-effect">{t("operation.votingHours")}</p>
          </Match>
          <Match when={phase() === "stale"}>
            <p class="operation-effect">{t("operation.changed")}</p>
          </Match>
          <Match when={phase() === "forbidden"}>
            <p>{t("operation.account")}</p>
          </Match>
          <Match when={phase() === "uncertain"}>
            <p class="operation-effect" id={id + "-retry"}>
              {t("operation.uncertainHelp")}
            </p>
          </Match>
          <Match when={phase() === "done"}>
            <p>{t(`operation.next.${consequence()}` as const)}</p>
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
                {t(`operation.proceed.${action()}` as const)}
              </Button>
            </Match>
            <Match when={phase() === "confirm"}>
              <Button
                variant="outline"
                data-testid="operation.cancel"
                onClick={() => props.cancel()}
              >
                {t("operation.cancel")}
              </Button>
              <Button
                variant="destructive"
                data-testid="operation.confirm"
                aria-describedby={id + "-effect"}
                onClick={() => props.confirm()}
              >
                {t(`operation.submit.${action()}` as const)}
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
                {t("operation.refresh")}
              </Button>
            </Match>
            <Match when={phase() === "uncertain"}>
              <Button
                data-testid="operation.confirm"
                aria-describedby={id + "-retry"}
                onClick={() => props.confirm()}
              >
                {t("operation.retry")}
              </Button>
            </Match>
            <Match when={phase() === "done" && props.result?.action === action()}>
              <Button data-testid="operation.download" onClick={() => props.download()}>
                {t(`operation.download.${action()}` as const)}
              </Button>
            </Match>
          </Switch>
        </div>
      </section>
    </Panel>
  );
}
