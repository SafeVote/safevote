import { For, Index, Show, type JSX } from "solid-js";
import { buttonVariants } from "../../ui/components/button.tsx";
import { Panel } from "../../ui/components/card.tsx";
import { i18n } from "../../ui/i18n/organizer.ts";
import type { OpenCountReport } from "./open-count-port.ts";

const { t } = i18n;

export function OpenCountView(props: { report: OpenCountReport }): JSX.Element {
  return (
    <Panel class="panel open-count" data-testid="open-count.panel">
      <h2>{t("openCount.title")}</h2>
      <dl class="operation-totals">
        <div>
          <dt>{t("operation.counted")}</dt>
          <dd data-testid="open-count.counted">{props.report.counted}</dd>
        </div>
      </dl>
      <Show when={props.report.contests.length}>
        <p>{t("openCount.order")}</p>
      </Show>
      <For each={props.report.contests} fallback={<p>{t("openCount.empty")}</p>}>
        {(contest) => (
          <section class="open-count-contest" data-testid="open-count.contest">
            <h3>
              {t("openCount.contest")} <bdi data-testid="open-count.id">{contest.id}</bdi>
            </h3>
            <dl class="open-count-columns">
              <Index each={contest.totals}>
                {(votes, index) => (
                  <div>
                    <dt>{t("openCount.column", { number: index + 1 })}</dt>
                    <dd data-testid="open-count.column">{votes()}</dd>
                  </div>
                )}
              </Index>
            </dl>
            <Show
              when={contest.writeIns.length}
              fallback={<p class="muted">{t("openCount.noWriteIns")}</p>}
            >
              <table class="open-count-names">
                <caption>{t("openCount.writeIns")}</caption>
                <thead>
                  <tr>
                    <th scope="col">{t("openCount.name")}</th>
                    <th scope="col">{t("openCount.votes")}</th>
                  </tr>
                </thead>
                <tbody>
                  <For each={contest.writeIns}>
                    {(entry) => (
                      <tr data-testid="open-count.write-in">
                        <th scope="row">
                          <bdi data-testid="open-count.name">{entry.name}</bdi>
                        </th>
                        <td data-testid="open-count.votes">{entry.votes}</td>
                      </tr>
                    )}
                  </For>
                </tbody>
              </table>
            </Show>
          </section>
        )}
      </For>
      <dl class="operation-details">
        <div>
          <dt>{t("review.definition")}</dt>
          <dd>
            <code dir="ltr" data-testid="open-count.definition">
              {props.report.definition}
            </code>
          </dd>
        </div>
        <div>
          <dt>{t("review.code")}</dt>
          <dd>
            <code dir="ltr" data-testid="open-count.election">
              {props.report.election}
            </code>
          </dd>
        </div>
        <div>
          <dt>{t("openCount.digest")}</dt>
          <dd>
            <code dir="ltr" data-testid="open-count.digest">
              {props.report.digest}
            </code>
          </dd>
        </div>
      </dl>
      <div class="operation-actions">
        <a
          class={buttonVariants({ variant: "outline" })}
          href={"/manage/open-count/" + props.report.digest + ".svu"}
          download="record.svu"
          data-testid="open-count.download"
        >
          {t("openCount.download")}
        </a>
      </div>
    </Panel>
  );
}
