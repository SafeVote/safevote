// Step 5. The signed receipt. A voter sees it straight after sending, again when unlocking a key
// that has been used, and when fetching it after the close.
import { Show, type JSX } from "solid-js";
import { i18n } from "../../../ui/i18n/voter.ts";
import type { On } from "../logic/state.ts";
import { Callout, CodeText } from "../parts.tsx";
import { Actions, Desk, Do, SavedAs } from "./desk.tsx";
import { moment } from "./words.ts";

const { t } = i18n;

const notices = { "passkey-saved": "passkey.saved" } as const;

export function Receipt(props: { state: On<"receipt"> }): JSX.Element {
  const unsaved = (): boolean => props.state.savedAs === null;
  return (
    <Desk
      title={t("receipt.title")}
      election={props.state.election}
      description={
        props.state.origin === "returning" ? t("receipt.returning") : t("receipt.description")
      }
    >
      <Show when={props.state.notice} keyed>
        {(notice) => <Callout kind="notice">{t(notices[notice])}</Callout>}
      </Show>
      <Show when={props.state.copyKept}>
        <Callout kind="warning">{t("receipt.retryLeft")}</Callout>
      </Show>
      <Callout kind="done">{t("receipt.accepted", { time: moment(props.state.received) })}</Callout>
      <Actions>
        <Do kind={unsaved() ? "primary" : "secondary"} intent={{ type: "receipt.save" }}>
          {unsaved() ? t("receipt.save") : t("receipt.saveAgain")}
        </Do>
      </Actions>
      <output id="saved" class="saved">
        <Show when={props.state.savedAs} keyed>
          {(file) => <SavedAs words={t("receipt.saved", { file })} />}
        </Show>
      </output>
      <p class="help">{t("receipt.private")}</p>
      <p class="help">{t("receipt.again")}</p>
      <details>
        <summary data-testid="fold.receipt-details">{t("receipt.details.summary")}</summary>
        <p>{t("receipt.details.help")}</p>
        <CodeText value={props.state.tracker} />
      </details>
      <Show when={props.state.markNew}>
        <p class="help">{t("receipt.replace")}</p>
      </Show>
      <Actions>
        <Show when={props.state.markNew}>
          <Do kind="secondary" intent={{ type: "ballot.begin" }}>
            {t("receipt.markNew")}
          </Do>
        </Show>
        <Do kind="secondary" intent={{ type: "task.choose", task: "verify" }}>
          {t("receipt.checkLater")}
        </Do>
        <Do kind="text" intent={{ type: "election.leave" }}>
          {t("receipt.finish")}
        </Do>
      </Actions>
    </Desk>
  );
}
