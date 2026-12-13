import { For, Show, type JSX } from "solid-js";
import { Panel } from "../../ui/components/card.tsx";
import { i18n } from "../../ui/i18n/organizer.ts";
import { mixedTestRp } from "../format2/ballot-profile.ts";
import type { proposalModes, SetupState } from "./logic/setup.ts";
import type { ElectionReview as Review } from "./review-port.ts";

const { t } = i18n;
// Review the same UTC instant as the terminal, even in a different local zone.
const inUTC = new Intl.DateTimeFormat(i18n.formatLocale, {
  dateStyle: "long",
  timeStyle: "medium",
  timeZone: "UTC",
  hourCycle: "h23",
});

export function SetupView(props: {
  state:
    | Exclude<SetupState, Parameters<typeof proposalModes>[0]>
    | ReturnType<typeof proposalModes>;
  hideUnassigned: boolean;
  form: (allowMixed: boolean, allowOpen: boolean) => JSX.Element;
  reload: () => Promise<void>;
  signIn: () => Promise<void>;
  approve: (shown: Review) => Promise<void>;
  action: (
    testId: string,
    label: string,
    run: () => Promise<void>,
    progress?: string,
  ) => JSX.Element;
}): JSX.Element {
  return (
    <Show when={!(props.hideUnassigned && props.state === "unassigned") && props.state} keyed>
      {(value) => (
        <Panel class="panel assigned-review" data-testid="review.panel">
          {typeof value === "object" && "mixed" in value ? (
            props.form(value.mixed, value.open)
          ) : typeof value === "string" ? (
            <>
              <h2 id="review-problem">
                {value === "stale"
                  ? t("error.stale-review")
                  : value === "forbidden"
                    ? t("error.review-forbidden")
                    : t(`review.${value}` as const)}
              </h2>
              {value === "signin"
                ? props.action("review.reload", t("session.signIn"), props.signIn)
                : props.action("review.reload", t("review.reload"), props.reload)}
            </>
          ) : (
            <ReviewDetails
              review={value}
              button={() =>
                props.action(
                  "review.approve",
                  value.tally === "open"
                    ? t("review.approveOpen")
                    : value.schedule
                      ? t("review.approveSchedule")
                      : t("review.approve"),
                  () => props.approve(value),
                  t("review.approving"),
                )
              }
            />
          )}
        </Panel>
      )}
    </Show>
  );
}

function ReviewDetails(props: { review: Review; button: () => JSX.Element }) {
  const review = props.review;
  return (
    <>
      <p class="eyebrow">{t("review.heading")}</p>
      <h2 id="review-title">
        <bdi>{review.title}</bdi>
      </h2>
      <p class="review-question">
        <bdi>{review.question}</bdi>
      </p>
      <Show when={review.tally === "open"}>
        <div data-testid="review.openTally">
          <h3>{t("review.openTally")}</h3>
          <p>{t("review.openHelp")}</p>
        </div>
      </Show>
      <Show when={review.ballotProfile === "mixed-test"}>
        <div data-testid="review.ballotProfile">
          <h3>{t("review.mixedVoting")}</h3>
          <p>{t("proposal.mixedHelp", { site: mixedTestRp })}</p>
        </div>
      </Show>
      <Show
        when={review.schedule}
        keyed
        fallback={
          <>
            <h3>{t("review.manual")}</h3>
            <p class="muted">{t("review.noSchedule")}</p>
          </>
        }
      >
        {(schedule) => (
          <>
            <h3>{t("review.schedule")}</h3>
            <dl class="review-columns" data-testid="review.schedule">
              <For each={["opens", "closes", "publicUntil", "archiveUntil"] as const}>
                {(field) => {
                  const instant = new Date(schedule[field] * 1000);
                  const iso = instant.toISOString().replace(".000Z", "Z");
                  return (
                    <div>
                      <dt>{t(`review.${field}` as const)}</dt>
                      <dd>
                        <div>{inUTC.format(instant)}</div>
                        <time class="muted" dir="ltr" datetime={iso}>
                          {iso}
                        </time>
                      </dd>
                    </div>
                  );
                }}
              </For>
            </dl>
          </>
        )}
      </Show>
      <div class="review-columns">
        <div>
          <h3>{t("review.voters")}</h3>
          <p class="muted">{t("review.handles")}</p>
          <ol>
            <For each={review.registrations}>
              {(voter) => (
                <li>
                  {t("review.style", { style: voter.style })}
                  <code dir="ltr">{voter.handle}</code>
                </li>
              )}
            </For>
          </ol>
        </div>
        <div>
          <h3>{t("review.codes")}</h3>
          <p class="muted">{t("review.compare")}</p>
          <dl>
            <dt>{t("review.definition")}</dt>
            <dd>
              <code dir="ltr">{review.definition}</code>
            </dd>
            <dt>{t("review.roll")}</dt>
            <dd>
              <code dir="ltr">{review.roll}</code>
            </dd>
            <dt>{t("review.code")}</dt>
            <dd>
              <code dir="ltr">{review.code}</code>
            </dd>
          </dl>
        </div>
      </div>
      <Show
        when={!review.approved}
        fallback={
          <p class="done" data-testid="review.approved" id="review-approved">
            {review.tally === "open"
              ? t("review.openApproved")
              : review.schedule
                ? t("review.scheduleApproved")
                : t("review.approved")}
          </p>
        }
      >
        {props.button()}
      </Show>
    </>
  );
}
