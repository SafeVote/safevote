// The ballot is saved on this device and on its way. Nothing here can be pressed.
import type { JSX } from "solid-js";
import { i18n } from "../../../ui/i18n/voter.ts";
import type { On } from "../logic/state.ts";
import { Desk, Waiting } from "./desk.tsx";

const { t } = i18n;

export function Sending(props: { state: On<"sending"> }): JSX.Element {
  return (
    <Desk
      title={t("sending.title")}
      election={props.state.election}
      description={t("sending.description")}
    >
      <Waiting />
    </Desk>
  );
}
