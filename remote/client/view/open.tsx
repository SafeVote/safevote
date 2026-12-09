// Step 1. Voting is open, and the voter confirms that this is the election in the notice.
import { Show, type JSX } from "solid-js";
import { i18n } from "../../../ui/i18n/voter.ts";
import type { On } from "../logic/state.ts";
import { Callout, CodeText } from "../parts.tsx";
import { Actions, Desk, Do } from "./desk.tsx";
import { moment } from "./words.ts";

const { t } = i18n;

const notices = { "saved-ballot-deleted": "retry.forgotten" } as const;

export function Open(props: { state: On<"open"> }): JSX.Element {
  return (
    // The election is the heading here, so it is not named again below it.
    <Desk title={props.state.election} description={t("open.confirm")}>
      <Show when={props.state.notice} keyed>
        {(notice) => <Callout kind="notice">{t(notices[notice])}</Callout>}
      </Show>
      <Callout kind="done">{t("open.status", { stop: moment(props.state.closes) })}</Callout>
      <Actions>
        <Do intent={{ type: "election.confirm" }}>{t("open.continue")}</Do>
        <Do kind="text" intent={{ type: "election.leave" }}>
          {t("open.different")}
        </Do>
      </Actions>
      <details>
        <summary data-testid="fold.election-code">{t("open.code.summary")}</summary>
        <p>{t("open.code.help")}</p>
        <CodeText value={props.state.code} />
      </details>
    </Desk>
  );
}
