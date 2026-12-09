// A ballot that is saved on this device and has no receipt yet: why, and what the voter can do.
import { Show, type JSX } from "solid-js";
import { i18n } from "../../../ui/i18n/voter.ts";
import type { On } from "../logic/state.ts";
import { Callout } from "../parts.tsx";
import { Actions, Desk, Do } from "./desk.tsx";
import { moment } from "./words.ts";

const { t } = i18n;

type Cause = On<"saved">["cause"];

/** Why there is no receipt, where the service or the network gave a reason. */
function reason(cause: Cause): string | undefined {
  if (cause.code === "saved" || cause.code === "waiting") return undefined;
  if (cause.code === "closed") return t("retry.cause.closed", { stop: moment(cause.closes) });
  return t(`retry.cause.${cause.code}`);
}

export function Saved(props: { state: On<"saved"> }): JSX.Element {
  const code = (): Cause["code"] => props.state.cause.code;
  const waiting = (): boolean => code() === "waiting";
  // The service answered and did not take this ballot.
  const refused = (): boolean =>
    code() === "revision-conflict" || code() === "outside-window" || code() === "closed";
  // A different ballot holds this revision, so this one can never be accepted.
  const stuck = (): boolean => code() === "revision-conflict";
  const again = (): boolean => props.state.cause.code === "waiting" && props.state.cause.again;
  return (
    <Desk
      title={
        waiting() ? t("pending.title") : refused() ? t("retry.refused.title") : t("retry.title")
      }
      election={props.state.election}
      description={
        waiting()
          ? t("retry.waiting.description")
          : refused()
            ? t("retry.refused.description")
            : t("retry.description")
      }
    >
      <Show when={reason(props.state.cause)} keyed>
        {(words) => (
          <Callout kind="warning" alert>
            {words}
          </Callout>
        )}
      </Show>
      <Show when={again()}>
        <Callout kind="notice" alert>
          {t("pending.still")}
        </Callout>
      </Show>
      <Show when={waiting()}>
        <p class="help">{t("retry.waiting.notice")}</p>
      </Show>
      <Actions>
        <Show when={!stuck()}>
          <Do intent={waiting() ? { type: "receipt.fetch" } : { type: "ballot.resend" }}>
            {waiting() ? t("pending.checkAgain") : t("retry.action")}
          </Do>
        </Show>
        <Show when={!waiting()}>
          <Do kind={stuck() ? "secondary" : "text"} intent={{ type: "ballot.forget" }}>
            {t("retry.forget")}
          </Do>
        </Show>
      </Actions>
    </Desk>
  );
}
