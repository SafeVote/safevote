// A sealed draft did not open to the voter’s choices. Nothing was sent.
import type { JSX } from "solid-js";
import { i18n } from "../../../ui/i18n/voter.ts";
import type { On } from "../logic/state.ts";
import { Callout } from "../parts.tsx";
import { Actions, Desk, Do } from "./desk.tsx";

const { t } = i18n;

export function DraftFailed(props: { state: On<"draft-failed"> }): JSX.Element {
  return (
    <Desk
      title={t("review.challenge.failed.title")}
      election={props.state.election}
      description={t("review.challenge.failed.description")}
    >
      <Callout kind="warning" alert>
        {t("error.invalid-draft")}
      </Callout>
      <p class="help">{t("review.challenge.failed.report")}</p>
      <Actions>
        <Do kind="secondary" intent={{ type: "election.return" }}>
          {t("review.challenge.failed.again")}
        </Do>
      </Actions>
    </Desk>
  );
}
