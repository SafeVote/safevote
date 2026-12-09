// The election is the right one and voting has closed.
import { Show, type JSX } from "solid-js";
import { i18n } from "../../../ui/i18n/voter.ts";
import type { On } from "../logic/state.ts";
import { Callout } from "../parts.tsx";
import { Actions, Desk, Do } from "./desk.tsx";
import { moment } from "./words.ts";

const { t } = i18n;

const notices = { "saved-ballot-deleted": "retry.forgotten" } as const;

export function Closed(props: { state: On<"closed"> }): JSX.Element {
  return (
    <Desk
      title={t("open.closed.title")}
      election={props.state.election}
      description={t("open.closed.description", { stop: moment(props.state.closes) })}
    >
      <Show when={props.state.notice} keyed>
        {(notice) => <Callout kind="notice">{t(notices[notice])}</Callout>}
      </Show>
      <p class="help">{t("open.closed.help")}</p>
      <Actions>
        <Do intent={{ type: "task.choose", task: "verify" }}>{t("open.closed.check")}</Do>
        <Do kind="secondary" intent={{ type: "receipt.recover" }}>
          {t("open.closed.receipt")}
        </Do>
        <Do kind="text" intent={{ type: "election.leave" }}>
          {t("open.different")}
        </Do>
      </Actions>
    </Desk>
  );
}
