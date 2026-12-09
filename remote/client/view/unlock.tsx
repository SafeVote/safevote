// Step 2. The voting key is asked for: a passkey where this browser holds the key, the key file
// and its passphrase everywhere. After the close the same screen fetches a receipt again.
import { Show, type JSX } from "solid-js";
import { i18n } from "../../../ui/i18n/voter.ts";
import type { On } from "../logic/state.ts";
import { Callout } from "../parts.tsx";
import { Actions, Desk, Do, form } from "./desk.tsx";
import { FileField, picked, SecretField, typed } from "./fields.tsx";
import { useStage } from "./stage.tsx";

const { t } = i18n;

const notices = {
  "saved-key-unchecked": "unlock.savedCheckFailed",
  "saved-key-removed": "unlock.removed",
} as const;

export function Unlock(props: { state: On<"unlock"> }): JSX.Element {
  const { pick } = useStage();
  const recover = (): boolean => props.state.purpose === "receipt";
  const FileAccess = (): JSX.Element => (
    <>
      <FileField field="key-file" label={t("unlock.keyFile")} hint={t("unlock.keyFile.hint")} />
      <SecretField
        field="passphrase"
        label={t("unlock.passphrase")}
        kind="current-password"
        submit="open"
      />
      <Actions>
        <Do
          id="open"
          intent={form("key.open", () => ({
            type: "key.open",
            file: picked("key-file", pick),
            passphrase: typed("passphrase"),
          }))}
        >
          {recover() ? t("recover.open") : t("unlock.open")}
        </Do>
      </Actions>
    </>
  );
  return (
    <Desk
      title={recover() ? t("recover.title") : t("unlock.title")}
      election={props.state.election}
      description={recover() ? t("recover.description") : t("unlock.description")}
    >
      <Show when={props.state.notice} keyed>
        {(notice) => <Callout kind="notice">{t(notices[notice])}</Callout>}
      </Show>
      <Show
        when={props.state.passkey === "saved"}
        fallback={
          <>
            <Show when={props.state.passkey === "offered"}>
              <p class="help">{t("unlock.firstTime")}</p>
            </Show>
            <FileAccess />
            <details>
              <summary data-testid="fold.no-key">{t("unlock.noKey.summary")}</summary>
              <p>{t("unlock.noKey.help")}</p>
            </details>
          </>
        }
      >
        <p class="help">{t("unlock.passkeyHelp")}</p>
        <Actions>
          <Do intent={{ type: "passkey.use" }}>{t("unlock.usePasskey")}</Do>
        </Actions>
        <details>
          <summary data-testid="fold.key-file">{t("unlock.useFile")}</summary>
          <FileAccess />
        </details>
        <details>
          <summary data-testid="fold.saved-key">{t("unlock.manage")}</summary>
          <p>{t("unlock.manageHelp")}</p>
          <Actions>
            <Do kind="secondary" intent={{ type: "passkey.forget" }}>
              {t("unlock.remove")}
            </Do>
          </Actions>
        </details>
      </Show>
      <Actions>
        <Do kind="text" intent={{ type: "election.return" }}>
          {t("unlock.back")}
        </Do>
      </Actions>
    </Desk>
  );
}
