// The first screen. It points to the link in the election notice and takes the code instead.
import { Show, type JSX } from "solid-js";
import { i18n } from "../../../ui/i18n/voter.ts";
import type { On } from "../logic/state.ts";
import { Actions, Desk, Do, form } from "./desk.tsx";
import { CodeField, CodeHelp, typed } from "./fields.tsx";

const { t } = i18n;

export function Home(props: { state: On<"home"> }): JSX.Element {
  return (
    <Desk
      title={t("start.title")}
      description={props.state.offline ? t("start.offline") : t("start.description")}
    >
      <Show
        when={props.state.offline}
        fallback={
          <details open={props.state.codeOpen}>
            <summary data-testid="fold.code">{t("start.codeInstead")}</summary>
            <CodeField code={props.state.code} submit="find" />
            <Actions>
              <Do
                id="find"
                intent={form("election.find", () => ({
                  type: "election.find",
                  code: typed("code"),
                }))}
              >
                {t("start.find")}
              </Do>
            </Actions>
            <CodeHelp />
          </details>
        }
      >
        <Actions>
          <Do intent={{ type: "task.choose", task: "verify" }}>{t("start.checkRecord")}</Do>
          <Do kind="secondary" intent={{ type: "task.choose", task: "enroll" }}>
            {t("nav.enroll")}
          </Do>
        </Actions>
      </Show>
    </Desk>
  );
}
