// Step 3. The ballot: one group of options for each contest.
import { For, Show, type JSX } from "solid-js";
import { i18n } from "../../../ui/i18n/voter.ts";
import { choiceName } from "../format.ts";
import type { On } from "../logic/state.ts";
import { Callout } from "../parts.tsx";
import { Actions, Desk, Do } from "./desk.tsx";
import { ProblemText } from "./fields.tsx";
import { contestId, testId } from "./names.ts";
import { useStage } from "./stage.tsx";
import { moment } from "./words.ts";

const { t } = i18n;

const notices = {
  "passkey-saved": "passkey.saved",
  "draft-matched": "review.challenge.matched",
} as const;

export function Mark(props: { state: On<"mark"> }): JSX.Element {
  const { send } = useStage();
  const skipped = (contest: number): boolean =>
    props.state.problems.some((one) => one.field === "contest" && one.contest === contest);
  return (
    <Desk
      title={t("mark.title")}
      election={props.state.election}
      description={t("mark.description")}
    >
      <Show when={props.state.notice} keyed>
        {(notice) => <Callout kind="notice">{t(notices[notice])}</Callout>}
      </Show>
      <Show when={props.state.replaces}>
        <Callout kind="warning">{t("mark.replacing")}</Callout>
      </Show>
      <p class="help">{t("mark.closes", { stop: moment(props.state.closes) })}</p>
      <For each={props.state.contests}>
        {(race, i) => (
          <fieldset
            id={contestId(i())}
            role="radiogroup"
            aria-labelledby={contestId(i()) + "-name"}
            aria-required="true"
            aria-invalid={skipped(i()) ? "true" : undefined}
            aria-describedby={skipped(i()) ? contestId(i()) + "-error" : undefined}
          >
            <legend id={contestId(i()) + "-name"}>{race.name}</legend>
            <ProblemText id={contestId(i())} />
            <For each={race.choices}>
              {(_, j) => (
                <label class="choice">
                  <input
                    type="radio"
                    name={"race" + i()}
                    disabled={props.state.busy}
                    checked={props.state.marks[i()] === j()}
                    data-testid={testId({ type: "ballot.mark", contest: i(), choice: j() })}
                    onChange={() => void send({ type: "ballot.mark", contest: i(), choice: j() })}
                  />
                  {/* The last choice leaves the contest blank, and the catalogue names it. */}
                  <span>{choiceName(race.choices, j(), t("ballot.blank"))}</span>
                </label>
              )}
            </For>
          </fieldset>
        )}
      </For>
      <Actions>
        <Do intent={{ type: "ballot.review" }}>{t("mark.review")}</Do>
      </Actions>
    </Desk>
  );
}
