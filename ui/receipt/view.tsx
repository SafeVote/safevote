import { createEffect, For, Show, type JSX } from "solid-js";
import { Button } from "../components/button.tsx";
import { Input } from "../components/input.tsx";
import { Panel } from "../components/card.tsx";
import { Masthead } from "../components/masthead.tsx";
import { i18n } from "../i18n/receipt.ts";
import type { Picked } from "../session.ts";
import type { Intent, State } from "./session.ts";
const { t } = i18n;
interface Props {
  state: State;
  send: (intent: Intent) => void;
  pick: (file: File) => Picked;
}
export function View(props: Props): JSX.Element {
  const busy = () => props.state.status === "checking";
  const outcome = () => {
    const s = props.state.status;
    return s === "editing" || s === "checking" || s === "cancelled" ? null : s;
  };
  let form: HTMLFormElement | undefined, submit: HTMLButtonElement | undefined;
  createEffect(() => {
    if (props.state.status === "cancelled") queueMicrotask(() => submit?.focus());
  });
  return (
    <>
      <Masthead name={t("brand")} badge={t("badge")} class="receipt-width" />
      <main class="receipt-width">
        <h1>{t("title")}</h1>
        <p class="lead">{t("lead")}</p>
        <form
          ref={(el) => {
            form = el;
          }}
          onSubmit={(e) => {
            e.preventDefault();
            props.send({ type: "check" });
          }}
        >
          <div class="receipt-grid">
            <Panel class="receipt-group">
              <h2>{t("election")}</h2>
              <p>{t("source")}</p>
              <For each={["pin", "code"] as const}>
                {(key) => (
                  <label>
                    {t(key)}
                    <Input
                      id={key}
                      disabled={busy()}
                      spellcheck={false}
                      autocomplete="off"
                      autocapitalize="none"
                      aria-describedby="codes"
                      value={props.state[key]}
                      onInput={(e) => props.send({ type: key, value: e.currentTarget.value })}
                    />
                  </label>
                )}
              </For>
              <p id="codes" class="text-sm">
                {t("hint")}
              </p>
            </Panel>
            <Panel class="receipt-group">
              <h2>{t("files")}</h2>
              <p>{t("help")}</p>
              <For each={["receipt", "record"] as const}>
                {(key) => (
                  <label>
                    {t(key)}
                    <Input
                      id={key}
                      disabled={busy()}
                      type="file"
                      accept={key === "receipt" ? ".json" : ".svt"}
                      onChange={(e) => {
                        const file = e.currentTarget.files?.[0];
                        props.send({ type: key, file: file ? props.pick(file) : null });
                      }}
                    />
                  </label>
                )}
              </For>
            </Panel>
          </div>
          <div class="receipt-actions">
            <Button
              ref={(el) => {
                submit = el;
              }}
              type="submit"
              id="check"
              disabled={busy()}
            >
              {t("check")}
            </Button>
            <Show
              when={busy()}
              fallback={
                <Button
                  variant="outline"
                  onClick={() => {
                    form?.reset();
                    props.send({ type: "reset" });
                    form?.querySelector("input")?.focus();
                  }}
                >
                  {t("reset")}
                </Button>
              }
            >
              <Button variant="outline" onClick={() => props.send({ type: "cancel" })}>
                {t("cancel")}
              </Button>
            </Show>
            <output>
              {busy() ? t("checking") : props.state.status === "cancelled" ? t("cancelled") : ""}
            </output>
          </div>
        </form>
        <Show when={outcome()} keyed>
          {(status) => (
            <section data-status={status} class="receipt-result" aria-labelledby="verdict">
              <h2 id="verdict" tabIndex={-1} ref={(el) => queueMicrotask(() => el.focus())}>
                {t(status)}
              </h2>
              <p>{t(`body.${status}` as const)}</p>
              <Show when={props.state.tracker}>
                <p>
                  {t("revision")} <strong>{props.state.revision}</strong>
                </p>
                <p>
                  {t("tracker")} <code>{props.state.tracker}</code>
                </p>
              </Show>
              <Show when={props.state.unchecked.length}>
                <p>
                  {t("unchecked")} <code>{props.state.unchecked.join(", ")}</code>
                </p>
              </Show>
              <Show when={props.state.reason}>
                <p>
                  {t("reason")} <code>{props.state.reason}</code>
                </p>
              </Show>
            </section>
          )}
        </Show>
        <p class="text-sm text-muted-foreground">{t("limit")}</p>
      </main>
    </>
  );
}
