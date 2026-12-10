// The form that checks a receipt, or the totals alone, against the record of the election.
import { Show, type JSX } from "solid-js";
import { i18n } from "../../../ui/i18n/voter.ts";
import type { On } from "../logic/state.ts";
import { Callout } from "../parts.tsx";
import { Actions, Desk, Do, form } from "./desk.tsx";
import { CodeField, CodeHelp, FileField, picked, typed } from "./fields.tsx";
import { useStage } from "./stage.tsx";

const { t } = i18n;

export function Check(props: { state: On<"check"> }): JSX.Element {
  const { pick } = useStage();
  return (
    <Desk title={t("verify.title")} description={t("verify.description")}>
      <Show when={props.state.offline}>
        <Callout kind="notice">{t("verify.offline")}</Callout>
      </Show>
      <CodeField code={props.state.code} submit="check" />
      <Show when={props.state.selected}>
        <Callout kind="notice">{t("verify.selected")}</Callout>
        <Actions>
          <Do
            kind="text"
            intent={form("receipt.deselect", () => ({
              type: "receipt.deselect",
              code: typed("code"),
            }))}
          >
            {t("verify.clear")}
          </Do>
        </Actions>
      </Show>
      <FileField
        field="receipt-file"
        label={props.state.selected ? t("verify.receipt.different") : t("verify.receipt.optional")}
      />
      <Show
        when={props.state.offline}
        fallback={
          <details>
            <summary data-testid="fold.record-file">{t("verify.record.summary")}</summary>
            <FileField
              field="record-file"
              label={t("verify.record.optional")}
              hint={t("verify.record.onlineHelp")}
            />
          </details>
        }
      >
        <FileField
          field="record-file"
          label={t("verify.record.required")}
          hint={t("verify.record.offlineHelp")}
        />
      </Show>
      <Actions>
        <Do
          id="check"
          intent={form("result.check", () => ({
            type: "result.check",
            code: typed("code"),
            receipt: picked("receipt-file", pick),
            record: picked("record-file", pick),
          }))}
        >
          {t("verify.action")}
        </Do>
        <Show
          when={
            props.state.progress?.work === "checking-record" ||
            props.state.progress?.work === "checking-ballots"
          }
        >
          <Do kind="secondary" intent={{ type: "result.cancel" }}>
            {t("verify.cancel")}
          </Do>
        </Show>
      </Actions>
      <CodeHelp />
    </Desk>
  );
}
