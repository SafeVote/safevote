import { createEffect, For, Show, type JSX } from "solid-js";
import { Button } from "../components/button.tsx";
import { Input } from "../components/input.tsx";
import { Panel } from "../components/card.tsx";
import { Masthead } from "../components/masthead.tsx";
import { receiptCatalogues, type ReceiptMessages } from "../i18n/receipt.ts";
import type { Picked } from "../session.ts";
import type { Intent, State } from "./session.ts";
interface Props {
  messages: ReceiptMessages;
  selectLanguage: (locale: string) => void;
  state: State;
  send: (intent: Intent) => void;
  pick: (file: File) => Picked;
}
export function View(props: Props): JSX.Element {
  const t: ReceiptMessages["t"] = (key, ...args) => props.messages.t(key, ...args);
  const busy = () => props.state.status === "checking";
  const outcome = () => {
    const { status, next } = props.state;
    // A repeat submission of the same problem must refocus the result.
    return status === "editing" || status === "checking" || status === "cancelled" || !next
      ? null
      : { status, next };
  };
  let form: HTMLFormElement | undefined, submit: HTMLButtonElement | undefined;
  createEffect(() => {
    if (props.state.status === "cancelled") queueMicrotask(() => submit?.focus());
  });
  function Clear() {
    return (
      <Button
        id="clear"
        variant="outline"
        onClick={() => {
          form?.reset();
          props.send({ type: "reset" });
          form?.querySelector("input")?.focus();
        }}
      >
        {t("reset")}
      </Button>
    );
  }
  function follow(next: NonNullable<State["next"]>) {
    if (next === "check") return props.send({ type: "check" });
    const input = form?.querySelector<HTMLInputElement>("#" + next);
    if (!input) return;
    if (next === "record" || next === "receipt") {
      // Clear the old result even if the new chooser is dismissed.
      input.value = "";
      props.send({ type: next, file: null });
      input.focus();
      input.click();
    } else {
      input.focus();
      input.select();
      // WebKit can leave a selected, nonempty field above the viewport.
      input.scrollIntoView({ block: "center" });
    }
  }
  return (
    <>
      <Masthead name={t("brand")} badge={t("badge")} class="receipt-width max-sm:gap-x-2">
        <fieldset class="flex items-center gap-1 border-0 px-0 py-2">
          <legend class="sr-only">{t("language")}</legend>
          <For each={Object.entries(receiptCatalogues)}>
            {([locale, messages]) => (
              <Button
                size="sm"
                class="aria-pressed:underline aria-pressed:underline-offset-4"
                id={"language-" + locale}
                lang={locale}
                aria-pressed={props.messages.locale === locale}
                variant={props.messages.locale === locale ? "secondary" : "ghost"}
                onClick={() => props.selectLanguage(locale)}
              >
                {messages.languageName}
              </Button>
            )}
          </For>
        </fieldset>
      </Masthead>
      <main class="receipt-width">
        <h1>{t("title")}</h1>
        <p class="lead">{t("lead")}</p>
        <form
          autocomplete="off"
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
                      aria-invalid={props.state.next === key || undefined}
                      aria-describedby={
                        props.state.next === key ? "outcome-message codes" : "codes"
                      }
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
              <p id="file-help">{t("help")}</p>
              <For each={["record", "receipt"] as const}>
                {(key) => (
                  <label>
                    {t(key)}
                    <Input
                      id={key}
                      disabled={busy()}
                      type="file"
                      aria-describedby="file-help"
                      aria-invalid={
                        (props.state.status === "invalidReceipt" && key === "receipt") ||
                        (props.state.status === "invalidRecord" && key === "record") ||
                        undefined
                      }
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
            <Show when={!busy() && !outcome()}>
              <Clear />
            </Show>
            <Show when={busy()}>
              <Button
                id="cancel"
                ref={(el) => queueMicrotask(() => el.focus())}
                variant="outline"
                onClick={() => props.send({ type: "cancel" })}
              >
                {t("cancel")}
              </Button>
            </Show>
            <output>
              {busy() ? t("checking") : props.state.status === "cancelled" ? t("cancelled") : ""}
            </output>
          </div>
        </form>
        <Show when={outcome()} keyed>
          {({ status, next }) => (
            <section data-status={status} class="receipt-result" aria-labelledby="verdict">
              <h2
                id="verdict"
                tabIndex={-1}
                aria-describedby="outcome-message"
                ref={(el) => queueMicrotask(() => el.focus())}
              >
                {t(status)}
              </h2>
              <p id="outcome-message">{t(`body.${status}` as const)}</p>
              <Show when={props.state.tracker}>
                <p>
                  {props.messages.rich(
                    "revision",
                    { strong: (value) => <strong>{value}</strong> },
                    { revision: props.state.revision },
                  )}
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
              <div class="receipt-actions">
                <Button id="next" onClick={() => follow(next)}>
                  {next === "receipt" && props.state.tracker
                    ? t("another")
                    : t(`next.${next}` as const)}
                </Button>
                <Clear />
              </div>
            </section>
          )}
        </Show>
        <p class="text-sm text-muted-foreground">{t("limit")}</p>
      </main>
    </>
  );
}
