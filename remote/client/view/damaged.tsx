// The ballot saved on this device cannot be read, so it can never be sent.
import type { JSX } from "solid-js";
import { i18n } from "../../../ui/i18n/voter.ts";
import type { On } from "../logic/state.ts";
import { Callout } from "../parts.tsx";
import { Actions, Desk, Do } from "./desk.tsx";

const { t } = i18n;

export function Damaged(props: { state: On<"damaged"> }): JSX.Element {
  return (
    <Desk
      title={t("damaged.title")}
      election={props.state.election}
      description={t("damaged.description")}
    >
      <Callout kind="warning">{t("error.corrupt-pending")}</Callout>
      <Actions>
        <Do kind="secondary" intent={{ type: "ballot.forget" }}>
          {t("retry.forget")}
        </Do>
      </Actions>
    </Desk>
  );
}
