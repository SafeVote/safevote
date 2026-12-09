// A new key exists on this screen only, until both of its files are saved.
import { Show, type JSX } from "solid-js";
import { i18n } from "../../../ui/i18n/voter.ts";
import type { On } from "../logic/state.ts";
import { Actions, Desk, Do, SavedAs } from "./desk.tsx";

const { t } = i18n;

export function Backup(props: { state: On<"backup"> }): JSX.Element {
  return (
    <Desk title={t("backup.title")} description={t("backup.description")}>
      <h2>{t("backup.private.title")}</h2>
      <p>{t("backup.private.help")}</p>
      <Actions>
        <Do intent={{ type: "key.save", part: "key" }}>{t("backup.private.save")}</Do>
      </Actions>
      <output class="saved">
        <Show when={props.state.keySavedAs} keyed>
          {(file) => <SavedAs words={t("backup.saved", { file })} />}
        </Show>
      </output>
      <h2>{t("backup.public.title")}</h2>
      <p>{t("backup.public.help")}</p>
      <Actions>
        <Do kind="secondary" intent={{ type: "key.save", part: "public-key" }}>
          {t("backup.public.save")}
        </Do>
      </Actions>
      <output class="saved">
        <Show when={props.state.publicKeySavedAs} keyed>
          {(file) => <SavedAs words={t("backup.saved", { file })} />}
        </Show>
      </output>
      <details>
        <summary data-testid="fold.public-key">{t("backup.public.view")}</summary>
        <code class="compact">{props.state.publicKey}</code>
      </details>
      <Show when={props.state.passkeyLater}>
        <p class="help">{t("backup.passkeyLater")}</p>
      </Show>
    </Desk>
  );
}
