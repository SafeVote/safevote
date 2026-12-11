import { createEffect, For, Show, type JSX } from "solid-js";
import { Button } from "../components/button.tsx";
import { Panel } from "../components/card.tsx";
import { Input } from "../components/input.tsx";
import { Masthead } from "../components/masthead.tsx";
import { i18n } from "../i18n/opening.ts";
import type { Picked } from "../session.ts";
import type { Intent, OpeningReport, State } from "./session.ts";

const { t } = i18n;
interface Props {
  state: State;
  send: (intent: Intent) => void;
  pick: (file: File) => Picked;
}

function Findings(props: { report: OpeningReport }): JSX.Element {
  const report = () => props.report;
  return (
    <>
      <div class="opening-grid">
        <div>
          <h3>{t("readiness")}</h3>
          <dl class="opening-facts">
            <div>
              <dt>{t("guardians")}</dt>
              <dd data-testid="guardians">{report().guardians.join(", ") || t("none")}</dd>
            </div>
            <div>
              <dt>{t("threshold")}</dt>
              <dd data-testid="threshold">{report().threshold}</dd>
            </div>
            <div>
              <dt>{t("quorum")}</dt>
              <dd data-testid="quorum" data-quorum={String(report().quorum)}>
                {t(report().quorum ? "met" : "short")}
              </dd>
            </div>
          </dl>
          <Show when={!report().quorum}>
            <p class="opening-note">{t(report().guardians.length ? "partial" : "missing")}</p>
          </Show>
        </div>
        <div data-testid="zero-reports">
          <h3>{t("reports")}</h3>
          <Show when={report().zeroReports.length} fallback={<p>{t("absent")}</p>}>
            <ul>
              <For each={report().zeroReports}>
                {(row) => (
                  <li data-position={row.position} data-size={row.size}>
                    {row.size
                      ? t("report", { position: row.position, count: row.size })
                      : t("empty", { position: row.position })}
                  </li>
                )}
              </For>
            </ul>
            <p class="opening-note">{t("numbering")}</p>
          </Show>
        </div>
      </div>
      <dl class="opening-checkpoint">
        <div>
          <dt>{t("size")}</dt>
          <dd data-testid="size">{report().size}</dd>
        </div>
        <div>
          <dt>{t("root")}</dt>
          <dd>
            <code data-testid="root">{report().root}</code>
          </dd>
        </div>
      </dl>
      <p class="opening-note">{t("scopeNote")}</p>
    </>
  );
}

export function View(props: Props): JSX.Element {
  const busy = () => props.state.status === "checking";
  const outcome = () => {
    const { status, report, reason } = props.state;
    // A repeated field error still needs a fresh focus target.
    if (status === "editing" || status === "checking" || status === "cancelled") return null;
    return { status, report, reason };
  };
  let mode: HTMLSelectElement | undefined, submit: HTMLButtonElement | undefined;
  createEffect(() => {
    if (props.state.status === "cancelled") queueMicrotask(() => submit?.focus());
  });
  return (
    <>
      <Masthead name={t("brand")} badge={t("badge")} class="opening-width" />
      <main class="opening-width">
        <div class="opening-intro">
          <p>{t("scope")}</p>
          <h1>{t("title")}</h1>
          <p>{t("lead")}</p>
        </div>
        <form
          autocomplete="off"
          data-state={props.state.status}
          onSubmit={(event) => {
            event.preventDefault();
            props.send({ type: "check" });
          }}
          onReset={() => {
            props.send({ type: "reset" });
            queueMicrotask(() => mode?.focus());
          }}
        >
          <fieldset class="opening-grid" disabled={busy()}>
            <Panel class="opening-group">
              <h2>{t("election")}</h2>
              <p>{t("source")}</p>
              <label>
                {t("mode")}
                <select
                  ref={(el) => {
                    mode = el;
                  }}
                  id="mode"
                  data-testid="mode"
                  value={props.state.mode ?? ""}
                  aria-invalid={props.state.status === "invalidMode"}
                  onChange={(event) => {
                    const value = event.currentTarget.value;
                    props.send({
                      type: "mode",
                      value: value === "test" || value === "live" ? value : null,
                    });
                  }}
                >
                  <option value="">{t("choose")}</option>
                  <option value="test">{t("test")}</option>
                  <option value="live">{t("live")}</option>
                </select>
              </label>
              <For each={["pin", "code"] as const}>
                {(key) => (
                  <label>
                    {t(key)}
                    <Input
                      id={key}
                      data-testid={key}
                      spellcheck={false}
                      autocapitalize="none"
                      aria-describedby="codes"
                      value={props.state[key]}
                      onInput={(event) =>
                        props.send({ type: key, value: event.currentTarget.value })
                      }
                    />
                  </label>
                )}
              </For>
              <p id="codes" class="opening-note">
                {t("hint")}
              </p>
            </Panel>
            <Panel class="opening-group">
              <h2>{t("file")}</h2>
              <p>{t("help")}</p>
              <label>
                {t("record")}
                <Input
                  id="record"
                  data-testid="record"
                  type="file"
                  accept=".svo"
                  aria-invalid={props.state.status === "invalidRecord"}
                  aria-describedby="file-help"
                  onChange={(event) => {
                    const file = event.currentTarget.files?.item(0);
                    props.send({ type: "record", file: file ? props.pick(file) : null });
                  }}
                />
              </label>
              <p id="file-help" class="opening-note">
                {t("format")}
              </p>
              <div class="opening-guide">
                <h3>{t("guide")}</h3>
                <p>{t("meaning")}</p>
              </div>
            </Panel>
          </fieldset>
          <div class="opening-actions">
            <Button
              ref={(el) => {
                submit = el;
              }}
              id="check"
              data-testid="check"
              type="submit"
              disabled={busy()}
            >
              {t("check")}
            </Button>
            <Show
              when={busy()}
              fallback={
                <Button id="reset" data-testid="reset" type="reset" variant="outline">
                  {t("reset")}
                </Button>
              }
            >
              <Button
                id="cancel"
                data-testid="cancel"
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
          {({ status, report, reason }) => (
            <section data-status={status} class="opening-result" aria-labelledby="verdict">
              <h2 id="verdict" tabIndex={-1} ref={(el) => queueMicrotask(() => el.focus())}>
                {t(status)}
              </h2>
              {status === "verified" ? (
                <Show when={report}>{(checked) => <Findings report={checked()} />}</Show>
              ) : (
                <>
                  <p>{t(`body.${status}` as const)}</p>
                  <Show when={reason}>
                    <p>
                      {t("reason")} <code data-testid="reason">{reason}</code>
                    </p>
                  </Show>
                </>
              )}
            </section>
          )}
        </Show>
      </main>
    </>
  );
}
