// The service holds a ballot from this key with no receipt yet, and this device has no copy of it.
import { Show, type JSX } from "solid-js";
import { i18n } from "../../../ui/i18n/voter.ts";
import type { On } from "../logic/state.ts";
import { Callout } from "../parts.tsx";
import { Actions, Desk, Do } from "./desk.tsx";

const { t } = i18n;

export function Pending(props: { state: On<"pending"> }): JSX.Element {
  return (
    <Desk
      title={t("pending.title")}
      election={props.state.election}
      description={t("pending.elsewhere.description")}
    >
      <Show when={props.state.again}>
        <Callout kind="notice" alert>
          {t("pending.still")}
        </Callout>
      </Show>
      <p class="help">{t("pending.elsewhere.notice")}</p>
      <Actions>
        <Do intent={{ type: "receipt.fetch" }}>{t("pending.checkAgain")}</Do>
      </Actions>
    </Desk>
  );
}
