// The key is open, and this browser offers to keep a copy behind a passkey.
import type { JSX } from "solid-js";
import { i18n } from "../../../ui/i18n/voter.ts";
import type { On } from "../logic/state.ts";
import { Callout } from "../parts.tsx";
import { Actions, Desk, Do } from "./desk.tsx";

const { t } = i18n;

export function Passkey(props: { state: On<"passkey"> }): JSX.Element {
  return (
    <Desk
      title={t("passkey.title")}
      election={props.state.election}
      description={t("passkey.description")}
    >
      <Callout kind="notice">{t("passkey.notice")}</Callout>
      <Actions>
        <Do intent={{ type: "passkey.save" }}>{t("passkey.save")}</Do>
        <Do kind="secondary" intent={{ type: "passkey.skip" }}>
          {t("passkey.skip")}
        </Do>
      </Actions>
    </Desk>
  );
}
