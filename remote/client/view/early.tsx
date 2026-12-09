// The election is the right one and voting has not opened.
import { Show, type JSX } from "solid-js";
import { i18n } from "../../../ui/i18n/voter.ts";
import type { On } from "../logic/state.ts";
import { Callout } from "../parts.tsx";
import { Actions, Desk, Do } from "./desk.tsx";
import { moment } from "./words.ts";

const { t } = i18n;

const notices = {
  "still-early": "open.early.still",
  "saved-ballot-deleted": "retry.forgotten",
} as const;

export function Early(props: { state: On<"early"> }): JSX.Element {
  return (
    <Desk
      title={t("open.early.title")}
      election={props.state.election}
      description={t("open.early.description", {
        start: moment(props.state.opens),
        stop: moment(props.state.closes),
      })}
    >
      <Show when={props.state.notice} keyed>
        {(notice) => <Callout kind="notice">{t(notices[notice])}</Callout>}
      </Show>
      <p class="help">{t("open.early.help")}</p>
      <Actions>
        <Do intent={{ type: "election.reload" }}>{t("open.early.again")}</Do>
        <Do kind="text" intent={{ type: "election.leave" }}>
          {t("open.different")}
        </Do>
      </Actions>
    </Desk>
  );
}
