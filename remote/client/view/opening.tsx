// The election a link names is being loaded.
import type { JSX } from "solid-js";
import { i18n } from "../../../ui/i18n/voter.ts";
import { Desk, Waiting } from "./desk.tsx";

const { t } = i18n;

export function Opening(): JSX.Element {
  return (
    <Desk title={t("open.loading.title")} description={t("open.loading.description")}>
      <Waiting />
    </Desk>
  );
}
