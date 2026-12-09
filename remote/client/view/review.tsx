// Step 4. The choices, sealed and not yet sent.
import { For, Show, type JSX } from "solid-js";
import { i18n } from "../../../ui/i18n/voter.ts";
import { choiceName } from "../format.ts";
import type { On } from "../logic/state.ts";
import { Callout } from "../parts.tsx";
import { Actions, Desk, Do } from "./desk.tsx";

const { t } = i18n;

export function Review(props: { state: On<"review"> }): JSX.Element {
  return (
    <Desk
      title={t("review.title")}
      election={props.state.election}
      description={t("review.description")}
    >
      <For each={props.state.contests}>
        {(race, i) => (
          <div class="review-row">
            <p>{race.name}</p>
            <div class="pair">
              <strong>
                {choiceName(race.choices, props.state.marks[i()] ?? -1, t("ballot.blank"))}
              </strong>
              <Do
                kind="text"
                label={t("review.editContest", { contest: race.name })}
                intent={{ type: "ballot.edit", contest: i() }}
              >
                {t("review.edit")}
              </Do>
            </div>
          </div>
        )}
      </For>
      <Show when={props.state.replaces} fallback={<p class="help">{t("review.stillHere")}</p>}>
        <Callout kind="warning">{t("review.replaces")}</Callout>
      </Show>
      <Actions>
        <Do intent={{ type: "ballot.cast" }}>
          {props.state.replaces ? t("review.castReplacement") : t("review.cast")}
        </Do>
        <Do kind="secondary" intent={{ type: "ballot.edit", contest: null }}>
          {t("review.back")}
        </Do>
      </Actions>
      <details>
        <summary data-testid="fold.draft-check">{t("review.challenge.summary")}</summary>
        <p>{t("review.challenge.help")}</p>
        <Actions>
          <Do kind="secondary" intent={{ type: "draft.check" }}>
            {t("review.challenge.action")}
          </Do>
        </Actions>
      </details>
    </Desk>
  );
}
