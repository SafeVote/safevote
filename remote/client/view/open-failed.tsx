// The election a link names could not be opened.
import { Show, type JSX } from "solid-js";
import { i18n } from "../../../ui/i18n/voter.ts";
import type { On } from "../logic/state.ts";
import { Callout } from "../parts.tsx";
import { Actions, Desk, Do } from "./desk.tsx";

const { t } = i18n;

const reasons = {
  mismatch: "open.failed.mismatch",
  connection: "error.connection",
  other: "open.failed.other",
} as const;

export function OpenFailed(props: { state: On<"open-failed"> }): JSX.Element {
  // The same link gives the same answer, so trying again is offered for other failures only.
  const mismatch = (): boolean => props.state.reason === "mismatch";
  return (
    <Desk title={t("open.failed.title")}>
      <Callout kind="problem" alert>
        {t(reasons[props.state.reason])}
      </Callout>
      <Actions>
        <Show when={!mismatch()}>
          <Do intent={{ type: "election.reload" }}>{t("open.failed.again")}</Do>
        </Show>
        <Do kind={mismatch() ? "primary" : "secondary"} intent={{ type: "code.enter" }}>
          {t("open.failed.code")}
        </Do>
      </Actions>
    </Desk>
  );
}
