// A record that passed every check: what became of the receipt, and the totals.
import { For, Show, type JSX } from "solid-js";
import { i18n } from "../../../ui/i18n/voter.ts";
import { choiceName } from "../format.ts";
import type { On, Tally } from "../logic/state.ts";
import { Callout, CodeText, Totals } from "../parts.tsx";
import { Actions, Desk, Do, SavedAs } from "./desk.tsx";

const { t } = i18n;

/** Each choice of a contest with its votes. The blank choice is named by the catalogue. */
const rows = (race: Tally): { name: string; total: number }[] =>
  race.choices.map((_, index) => ({
    name: choiceName(race.choices, index, t("ballot.blank")),
    total: race.votes[index] ?? 0,
  }));

export function Result(props: { state: On<"result"> }): JSX.Element {
  // The receipt and the record disagree. That is for the organizer, and the voter keeps both.
  const dispute = (): boolean =>
    props.state.outcome === "outside-close" || props.state.outcome === "slot-conflict";
  return (
    <Desk
      title={t(`result.${props.state.outcome}.title`)}
      description={t(`result.${props.state.outcome}.description`)}
    >
      <Show when={dispute()}>
        <Callout kind="warning">{t("result.problem")}</Callout>
        <Show when={props.state.saveReceipt}>
          <Actions>
            <Do kind="secondary" intent={{ type: "receipt.save" }}>
              {props.state.savedAs === null ? t("result.saveReceipt") : t("receipt.saveAgain")}
            </Do>
          </Actions>
          <output id="saved" class="saved">
            <Show when={props.state.savedAs} keyed>
              {(file) => <SavedAs words={t("receipt.saved", { file })} />}
            </Show>
          </output>
        </Show>
      </Show>
      <h2>{props.state.election}</h2>
      <p class="small">{t("result.voters", { count: props.state.voters })}</p>
      <p class="small">{t("result.ballots", { count: props.state.ballots })}</p>
      <p class="small">{t("result.latest")}</p>
      <For each={props.state.contests}>
        {(race) => <Totals name={race.name} choices={rows(race)} />}
      </For>
      <Show when={props.state.record} keyed>
        {(address) => (
          <div class="actions">
            <a download={t("result.file") + ".ndjson"} href={address} data-testid="link.record">
              {t("result.download")}
            </a>
          </div>
        )}
      </Show>
      <details>
        <summary data-testid="fold.checked">{t("result.checked.summary")}</summary>
        <p>{t("result.checked.help")}</p>
        <p>{t("result.checked.compare")}</p>
        <CodeText value={props.state.closing} />
      </details>
      <Actions>
        <Do kind="secondary" intent={{ type: "result.another" }}>
          {t("result.another")}
        </Do>
      </Actions>
    </Desk>
  );
}
