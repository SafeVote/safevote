// Voting has closed and the service holds no ballot from this key.
import type { JSX } from "solid-js";
import { i18n } from "../../../ui/i18n/voter.ts";
import type { On } from "../logic/state.ts";
import { Actions, Desk, Do } from "./desk.tsx";

const { t } = i18n;

export function NoBallot(props: { state: On<"no-ballot"> }): JSX.Element {
  return (
    <Desk
      title={t("recover.none.title")}
      election={props.state.election}
      description={t("recover.none.description")}
    >
      <Actions>
        <Do intent={{ type: "election.return" }}>{t("recover.none.back")}</Do>
      </Actions>
    </Desk>
  );
}
