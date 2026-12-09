// The form that makes a new voting key.
import { Show, type JSX } from "solid-js";
import { i18n } from "../../../ui/i18n/voter.ts";
import type { On } from "../logic/state.ts";
import { Callout } from "../parts.tsx";
import { Actions, Desk, Do, form } from "./desk.tsx";
import { SecretField, typed } from "./fields.tsx";

const { t, rich } = i18n;

export function Enroll(props: { state: On<"enroll"> }): JSX.Element {
  return (
    <Desk title={t("enroll.title")} description={t("enroll.description")}>
      <Show when={props.state.organizer} keyed>
        {(organizer) => (
          <Callout kind="notice">
            {rich("enroll.invitation", {
              link: (text) => (
                <a
                  href={organizer.registration}
                  target="_blank"
                  rel="noreferrer noopener"
                  data-testid="link.registration"
                >
                  {text}
                </a>
              ),
            })}
          </Callout>
        )}
      </Show>
      <SecretField
        field="new-passphrase"
        label={t("enroll.newPassphrase")}
        hint={t("enroll.passphraseHelp")}
        kind="new-password"
      />
      <SecretField
        field="repeat-passphrase"
        label={t("enroll.confirmPassphrase")}
        kind="new-password"
        submit="create"
      />
      <Actions>
        <Do
          id="create"
          intent={form("key.create", () => ({
            type: "key.create",
            passphrase: typed("new-passphrase"),
            repeat: typed("repeat-passphrase"),
          }))}
        >
          {t("enroll.create")}
        </Do>
      </Actions>
      <details>
        <summary data-testid="fold.existing-key">{t("enroll.existing.summary")}</summary>
        <p>{t("enroll.existing.help")}</p>
      </details>
    </Desk>
  );
}
