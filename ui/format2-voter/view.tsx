import { ElectionRules } from "../components/election-rules.tsx";
import {
  createEffect,
  createMemo,
  createSignal,
  For,
  Match,
  on,
  onCleanup,
  Show,
  Switch,
  type JSX,
} from "solid-js";
import { Button } from "../components/button.tsx";
import { Panel } from "../components/card.tsx";
import { Choice } from "../components/choice.tsx";
import { Input } from "../components/input.tsx";
import { Masthead } from "../components/masthead.tsx";
import { LanguageSwitch } from "../components/language-switch.tsx";
import { voterCatalogues, type VoterMessages } from "../i18n/voter.ts";
import { OfficeCheckDialog } from "./office-check-view.tsx";
import type { OfficeCheck } from "./office-check.ts";
import type { Actions, State } from "./session.ts";

export type VoterActions = Omit<Actions, "admission" | "disputedHistory"> & {
  saveDisputedHistory(): void;
  saveAdmission(): number | undefined;
};

type Localized = { messages: VoterMessages };
function translator(props: Localized): VoterMessages["t"] {
  return (key, ...args) => props.messages.t(key, ...args);
}

function BallotIllustration(): JSX.Element {
  return (
    <svg class="voter-art" viewBox="0 0 156 122" aria-hidden="true" fill="none">
      <path d="M7 106a71 71 0 0 1 142 0" class="art-field" />
      <g stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
        <path d="M6 108h144M21 115h63m8 0h21" />
        <rect x="32" y="66" width="92" height="42" rx="5" class="art-paper" />
        <rect x="26" y="57" width="104" height="16" rx="4" class="art-shadow" />
        <path d="M46 65h64" />
        <path d="M55 65 45 22q-1-4 3-5l49-11q4-1 5 3l12 56Z" class="art-paper" />
        <path d="m62 37 10 7 16-24" stroke-width="5" />
        <path d="m65 54 32-7m-30 14 22-5M30 26v12m-6-6h12m89 4v10m-5-5h10" />
        <path d="M73 88v-3a5 5 0 0 1 10 0v3" />
        <rect x="69" y="88" width="18" height="12" rx="2" class="art-shadow" />
      </g>
    </svg>
  );
}

function Pick(
  props: Localized & {
    id: "assignment" | "signature" | "compare-history" | "compare-observer" | "observer-notice";
    hint: string;
    invalid?: boolean;
    choose: (file: File) => void;
  },
): JSX.Element {
  const t = translator(props);
  return (
    <div class="voter-file">
      <label for={props.id}>{t(props.id)}</label>
      <Input
        id={props.id}
        type="file"
        accept={
          props.id === "compare-history"
            ? ".sva"
            : props.id === "compare-observer"
              ? ".svj"
              : props.id === "observer-notice"
                ? ".json"
                : undefined
        }
        data-testid={props.id}
        aria-invalid={props.invalid || undefined}
        aria-describedby={props.hint}
        onChange={(event) => {
          const input = event.currentTarget;
          const file = input.files?.[0];
          input.value = "";
          if (file) props.choose(file);
        }}
      />
    </div>
  );
}

function ObserverInput(
  props: Localized & {
    id: "observer-code" | "observer-fingerprint";
    invalid: boolean;
    field: (element: HTMLTextAreaElement) => void;
  },
): JSX.Element {
  const t = translator(props);
  const approval = props.id === "observer-fingerprint";
  const help = (approval ? "notice-help " : "observer-help ") + props.id + "-help";
  return (
    <>
      <label for={props.id}>{t(approval ? "noticeFingerprint" : "observerCode")}</label>
      <textarea
        ref={props.field}
        id={props.id}
        data-testid={props.id}
        // Keep the full value visible when tabbing through a disclosure on a phone.
        onFocus={(event) => event.currentTarget.scrollIntoView({ block: "center" })}
        rows={3}
        dir="ltr"
        autocomplete="off"
        autocapitalize="none"
        autocorrect="off"
        spellcheck={false}
        required
        aria-invalid={props.invalid || undefined}
        aria-describedby={(props.invalid ? "observer-error " : "") + help}
      />
      <p class="voter-note" id={props.id + "-help"}>
        {t("codeHelp")}
      </p>
    </>
  );
}

function HistoryPicker(props: Localized & { state: State; actions: VoterActions }): JSX.Element {
  const t = translator(props);
  const observerFailed = () => props.state.observer === "unavailable";
  const observerOnly = () => props.state.recordingCheck === "unavailable";
  const failed = () =>
    !observerFailed() &&
    (props.state.comparison === "unavailable" || !!props.state.comparisonFailed);
  const codeFailed = () => observerFailed() && !props.state.handoutFailed;
  const handoutFailed = () => observerFailed() && !!props.state.handoutFailed;
  function failureMessage() {
    const reason = props.state.handoutFailed;
    if (!reason) return t("observerUnavailable");
    return reason === true ? t("noticeUnavailable") : t(`notice.${reason}` as const);
  }
  let code: HTMLTextAreaElement | undefined;
  let fingerprint: HTMLTextAreaElement | undefined;
  function clear() {
    if (code) code.value = "";
    if (fingerprint) fingerprint.value = "";
  }
  onCleanup(() => {
    clear();
    code = undefined;
    fingerprint = undefined;
  });
  function compare(file: File) {
    if (!code) return;
    const expected = code.value;
    clear();
    props.actions.compareObserver(file, expected);
  }
  function review(file: File) {
    if (!fingerprint) return;
    const expected = fingerprint.value;
    clear();
    props.actions.reviewNotice(file, expected);
  }
  return (
    <div class="voter-file border-t border-border pt-4">
      <Show when={!observerOnly()}>
        <Pick
          messages={props.messages}
          id="compare-history"
          hint={failed() ? "compare-error compare-help" : "compare-help"}
          invalid={failed()}
          choose={(file) => props.actions.compareHistory(file)}
        />
        <p class="voter-note" id="compare-help">
          {t("compareHelp")}
        </p>
        <Show when={failed()}>
          <p id="compare-error" role="alert" data-testid="comparison-unavailable">
            {t("compareUnavailable")}
            <Show when={props.state.comparisonFailed}> {t("compareKept")}</Show>
          </p>
        </Show>
      </Show>
      <details
        class="mt-2"
        open={observerFailed()}
        onToggle={(event) => {
          if (!event.currentTarget.open) clear();
        }}
      >
        <summary class="py-2" data-testid="observer-options">
          {observerOnly() ? t("observerOnlyOptions") : t("observerOptions")}
        </summary>
        <div class="voter-file pt-2">
          <Show when={observerOnly()}>
            <p>{t("observerOnlyHelp")}</p>
          </Show>
          <p id="observer-help">{t("observerHelp")}</p>
          <Show when={observerFailed()}>
            <p
              class="voter-warning"
              id="observer-error"
              role="alert"
              data-testid="observer-unavailable"
            >
              {failureMessage()}
              <Show when={props.state.comparisonFailed}> {t("compareKept")}</Show>
            </p>
          </Show>
          <ObserverInput
            messages={props.messages}
            id="observer-code"
            field={(element) => {
              code = element;
            }}
            invalid={codeFailed()}
          />
          <Pick
            messages={props.messages}
            id="compare-observer"
            hint={codeFailed() ? "observer-error observer-privacy" : "observer-privacy"}
            invalid={codeFailed()}
            choose={compare}
          />
          <div class="voter-file border-t border-border pt-4">
            <p id="notice-help">{t("noticeHelp")}</p>
            <ObserverInput
              messages={props.messages}
              id="observer-fingerprint"
              field={(element) => {
                fingerprint = element;
              }}
              invalid={handoutFailed()}
            />
            <Pick
              messages={props.messages}
              id="observer-notice"
              hint={handoutFailed() ? "observer-error notice-help" : "notice-help"}
              invalid={handoutFailed()}
              choose={review}
            />
          </div>
          <p class="voter-note" id="observer-privacy">
            {t("observerPrivacy")}
          </p>
        </div>
      </details>
    </div>
  );
}

function comparisonOf(state: State) {
  return state.comparison === "unavailable" ? undefined : state.comparison;
}

function ObserverResult(
  props: Localized & {
    status: NonNullable<State["observerOnly"]>["recency"];
    revision: number | undefined;
    saved: boolean;
  },
): JSX.Element {
  const t = translator(props);
  return (
    <div id="observer-result" data-testid="observer-authenticated" class="grid gap-2">
      <p>{t("observerVerified")}</p>
      <Show when={props.saved}>
        <p data-testid="notice-saved">{t("noticeSaved")}</p>
      </Show>
      <Show when={props.revision !== undefined}>
        <p>
          {t("noticeRevision")}{" "}
          <strong data-testid="observer-revision" dir="ltr" translate="no">
            {props.revision}
          </strong>
        </p>
      </Show>
      <p>
        <strong data-testid={`observer-${props.status}`}>
          {t(`observer.${props.status}` as const)}
        </strong>{" "}
        {t("observerWindow")}
      </p>
      <p>{t("observerLimits")}</p>
    </div>
  );
}

function Findings(props: Localized & { state: State }): JSX.Element {
  const t = translator(props);
  const comparison = () => comparisonOf(props.state);
  const freshness = () => {
    const status = props.state.observer;
    return status === "unavailable" ? undefined : status;
  };
  const first = () => {
    const check = props.state.recordingCheck;
    return check === "pending" || check === "occupied"
      ? t(`original.${check}` as const)
      : t("conflict.unresolved");
  };
  return (
    <>
      <Show keyed when={comparison()}>
        {(result) => (
          <div class={result.relation === "fork" ? "voter-warning grid gap-2" : "voter-answer"}>
            <h2
              id="comparison-result"
              data-testid={`comparison-${result.relation}`}
              tabIndex={-1}
              aria-describedby={
                [
                  result.relation === "fork" &&
                    result.firstDifference !== null &&
                    "comparison-difference",
                  freshness() && "observer-result",
                ]
                  .filter(Boolean)
                  .join(" ") || undefined
              }
            >
              {t(`compared.${result.relation}` as const)}
            </h2>
            <Show when={result.relation === "fork" && result.firstDifference !== null}>
              <span id="comparison-difference">
                {t("difference")}{" "}
                <strong data-testid="first-difference">{result.firstDifference}</strong>.{" "}
                {t("zeroBased")}
              </span>
            </Show>
            <Show keyed when={freshness()} fallback={<p>{t("compareLimits")}</p>}>
              {(status) => (
                <ObserverResult
                  messages={props.messages}
                  revision={props.state.observerRevision}
                  saved={props.state.approvalMemory === "saved"}
                  status={status}
                />
              )}
            </Show>
          </div>
        )}
      </Show>
      <Show when={comparison()}>
        <h2>{t("compareFirst")}</h2>
      </Show>
      <Show
        when={props.state.conflict}
        fallback={<output data-testid="conflict-unresolved">{first()}</output>}
      >
        {(reason) => (
          <output data-testid={`conflict-${reason()}`}>{t(`conflict.${reason()}` as const)}</output>
        )}
      </Show>
      <Show keyed when={comparison()}>
        {(result) => (
          <>
            <h2>{t("compareSecond")}</h2>
            <output data-testid={`second-${result.second}`}>
              {t(`conflict.${result.second}` as const)}
            </output>
          </>
        )}
      </Show>
    </>
  );
}

// A textarea wraps the full code and preserves pasted line breaks for validation.
function Assignment(props: Localized & { actions: VoterActions }): JSX.Element {
  const t = translator(props);
  let code: HTMLTextAreaElement | undefined;
  onCleanup(() => {
    if (code) code.value = "";
    code = undefined;
  });
  function open(file: File) {
    if (!code) return;
    const expected = code.value;
    code.value = "";
    props.actions.open(file, expected);
  }
  return (
    <>
      <p>{t("start")}</p>
      <div class="voter-file">
        <label for="assignment-code">{t("code")}</label>
        <textarea
          ref={(element) => {
            code = element;
          }}
          id="assignment-code"
          data-testid="assignment-code"
          rows={3}
          dir="ltr"
          autocomplete="off"
          autocapitalize="none"
          autocorrect="off"
          spellcheck={false}
          required
          aria-describedby="assignment-code-help"
        />
        <p class="voter-note" id="assignment-code-help">
          {t("codeHelp")}
        </p>
      </div>
      <Pick messages={props.messages} id="assignment" hint="assignment-help" choose={open} />
      <p class="voter-note" id="assignment-help">
        {t("private")}
      </p>
    </>
  );
}

function AdmissionDownload(
  props: Localized & { save: VoterActions["saveAdmission"] },
): JSX.Element {
  const t = translator(props);
  const [position, setPosition] = createSignal<number>();
  return (
    <details
      class="border-t border-border pt-2"
      onToggle={(event) => {
        if (!event.currentTarget.open) setPosition(undefined);
      }}
    >
      <summary class="py-2" data-testid="admission-options">
        {t("evidence")}
      </summary>
      <div class="grid gap-3 pt-2">
        <p>{t("evidenceHelp")}</p>
        <p class="voter-warning" id="evidence-privacy">
          {t("evidencePrivacy")}
        </p>
        <Button
          variant="outline"
          data-testid="admission-download"
          aria-describedby="evidence-privacy"
          onClick={() => setPosition(props.save())}
        >
          {t("evidenceSave")}
        </Button>
        <output aria-atomic="true">
          <Show when={position() !== undefined}>
            <span class="voter-answer">
              <span>{t("evidencePosition")}</span>
              <strong data-testid="admission-position" dir="ltr">
                {position()}
              </strong>
              <span>{t("evidenceKeep")}</span>
            </span>
          </Show>
        </output>
      </div>
    </details>
  );
}

function DraftTracker(props: Localized & { tracker: string }): JSX.Element {
  const t = translator(props);
  return (
    <div class="voter-answer">
      <span>{t("draft.tracker")}</span>
      <code dir="ltr" translate="no" data-testid="draft-tracker">
        {props.tracker}
      </code>
    </div>
  );
}

export function Voter(
  props: Localized & {
    selectLanguage: (locale: string) => void;
    office?: {
      enabled: boolean;
      select: (value: boolean) => void;
      prompt: OfficeCheck | undefined;
    };
    state: State;
    actions: VoterActions;
  },
): JSX.Element {
  const t = translator(props);
  const phase = createMemo(() => props.state.phase);
  const answer = () =>
    props.state.choice === null
      ? t("blank")
      : props.state.options.find((option) => option.id === props.state.choice)?.label;
  let page: HTMLElement | undefined;
  createEffect(
    on(
      phase,
      () => {
        queueMicrotask(() => {
          // A rejected file leaves any earlier result on screen. Return to
          // the picker so the next keystroke cannot activate a retry.
          const target =
            page?.querySelector<HTMLElement>('#observer-fingerprint[aria-invalid="true"]') ??
            page?.querySelector<HTMLElement>('#observer-code[aria-invalid="true"]') ??
            page?.querySelector<HTMLElement>('#compare-history[aria-invalid="true"]') ??
            page?.querySelector<HTMLElement>("#comparison-result") ??
            page?.querySelector("h1");
          if (!page?.querySelector("dialog[open]")) target?.focus();
        });
      },
      { defer: true },
    ),
  );
  return (
    <>
      <Masthead class="voter-width max-sm:gap-x-2" name={t("brand")} badge={t("badge")}>
        <LanguageSwitch
          catalogues={voterCatalogues}
          label={t("language")}
          locale={props.messages.locale}
          select={props.selectLanguage}
        />
      </Masthead>
      <main
        ref={(element) => {
          page = element;
        }}
        class="voter-width voter-main"
        data-phase={phase()}
      >
        <Show when={phase() === "start"}>
          <BallotIllustration />
        </Show>
        <Show when={props.state.title && phase() !== "start" && phase() !== "error"}>
          <p class="voter-title">
            <bdi translate="no">{props.state.title}</bdi>
          </p>
        </Show>
        <h1 tabIndex={-1}>{t(`phase.${phase()}` as const)}</h1>
        <Show keyed when={props.office?.prompt}>
          {(check) => <OfficeCheckDialog messages={props.messages} check={check} />}
        </Show>
        <Panel class="voter-card">
          <Switch>
            <Match keyed when={props.state.phase === "start" && props.state}>
              <Show when={props.office}>
                {(host) => (
                  <div class="voter-file">
                    <label>
                      <input
                        id="enable-office"
                        type="checkbox"
                        checked={host().enabled}
                        onChange={(event) => host().select(event.currentTarget.checked)}
                      />{" "}
                      {t("officeEnable")}
                    </label>
                    <p class="voter-note">{t("officeEnableHelp")}</p>
                  </div>
                )}
              </Show>
              <Assignment messages={props.messages} actions={props.actions} />
              <details class="border-t border-border pt-2">
                <summary class="py-2" data-testid="approval-settings">
                  {t("noticeSettings")}
                </summary>
                <p id="forget-help" class="voter-warning mb-3">
                  {t("noticeForgetHelp")}
                </p>
                <Button
                  variant="danger"
                  data-testid="forget-approvals"
                  aria-describedby="forget-help"
                  onClick={() => props.actions.forgetApprovals()}
                >
                  {t("noticeForget")}
                </Button>
              </details>
              <Show when={props.state.forgotten}>
                {(result) => (
                  <output data-testid="approval-cleared">{t(`forget.${result()}` as const)}</output>
                )}
              </Show>
            </Match>
            <Match when={phase() === "mismatch"}>
              <p role="alert">{t("mismatch")}</p>
            </Match>
            <Match keyed when={props.state.notice}>
              {(notice) => (
                <>
                  <div id="notice-details" class="voter-answer">
                    <span>{t("noticeIdentity")}</span>
                    <strong data-testid="notice-identity" dir="ltr" translate="no">
                      {notice.identity}
                    </strong>
                    <span>{t("noticeSource")}</span>
                    <strong data-testid="notice-source" dir="ltr" translate="no">
                      {notice.source}
                    </strong>
                    <span>{t("observerCode")}</span>
                    <code data-testid="notice-code" dir="ltr" translate="no">
                      {notice.observerCode}
                    </code>
                    <span>{t("noticeRevision")}</span>
                    <strong data-testid="observer-revision" dir="ltr" translate="no">
                      {props.state.observerRevision}
                    </strong>
                  </div>
                  <Show
                    when={phase() === "notice"}
                    fallback={
                      <>
                        <p id="notice-privacy">{t("observerPrivacy")}</p>
                        <Pick
                          messages={props.messages}
                          id="compare-observer"
                          hint="notice-details notice-privacy"
                          choose={(file) => props.actions.compareWithNotice(file)}
                        />
                      </>
                    }
                  >
                    <p class="voter-warning" id="notice-trust">
                      {t("noticeTrust")}
                    </p>
                    <Show when={props.state.approvalMemory}>
                      <p data-testid="approval-continuity" id="approval-continuity">
                        {t(props.state.approvalMemory === "next" ? "noticeNext" : "noticeSame")}
                      </p>
                    </Show>
                    <Show when={props.state.approvalMemory !== "next"}>
                      <Button
                        data-testid="approve-notice"
                        aria-describedby={
                          props.state.approvalMemory
                            ? "notice-details notice-trust approval-continuity"
                            : "notice-details notice-trust"
                        }
                        onClick={() => props.actions.approveNotice()}
                      >
                        {t("noticeApprove")}
                      </Button>
                    </Show>
                    <Show when={props.state.approvalMemory !== "same"}>
                      <p id="remember-help" class="voter-note">
                        {t("noticeRememberHelp")}
                      </p>
                      <Button
                        variant="outline"
                        data-testid="remember-approval"
                        aria-describedby={
                          props.state.approvalMemory
                            ? "notice-details notice-trust approval-continuity remember-help"
                            : "notice-details notice-trust remember-help"
                        }
                        onClick={() => props.actions.approveNotice(true)}
                      >
                        {t(
                          props.state.approvalMemory === "next"
                            ? "noticeAdvance"
                            : "noticeRemember",
                        )}
                      </Button>
                    </Show>
                  </Show>
                  <Button
                    variant="outline"
                    data-testid="cancel-notice"
                    onClick={() => props.actions.cancelNotice()}
                  >
                    {t("noticeCancel")}
                  </Button>
                </>
              )}
            </Match>
            <Match when={phase() === "busy"}>
              <output>{t("waiting")}</output>
              <Show when={props.state.passkey}>
                <Button
                  data-testid="cancel-passkey"
                  variant="outline"
                  onClick={() => props.actions.reset()}
                >
                  {t("passkeyCancel")}
                </Button>
              </Show>
            </Match>
            <Match when={phase() === "choose"}>
              <Show when={props.state.signingFreshness === "renew"}>
                <output>{t("officeRenew")}</output>
              </Show>
              <Show when={props.state.rules}>
                {(rules) => <ElectionRules rules={rules()} locale={props.messages.locale} />}
              </Show>
              <fieldset aria-describedby="choose-help" disabled={!props.state.rules?.known}>
                <legend data-testid="question">
                  <bdi translate="no">{props.state.question}</bdi>
                </legend>
                <p id="choose-help">{t("choose")}</p>
                <div class="voter-options">
                  <For each={props.state.options}>
                    {(option) => (
                      <Choice
                        name="answer"
                        data-testid={option.id}
                        value={option.id}
                        checked={props.state.choice === option.id}
                        onChange={() => props.actions.select(option.id)}
                      >
                        <bdi translate="no">{option.label}</bdi>
                      </Choice>
                    )}
                  </For>
                  <Choice
                    name="answer"
                    value="blank"
                    data-testid="blank"
                    checked={props.state.choice === null}
                    onChange={() => props.actions.select(null)}
                  >
                    {t("blank")}
                  </Choice>
                </div>
              </fieldset>
              <Button
                data-testid="review"
                disabled={props.state.choice === "unset"}
                onClick={() => props.actions.review()}
              >
                {t("review")}
              </Button>
            </Match>
            <Match when={phase() === "review" || phase() === "sealed" || phase() === "checked"}>
              <h2>
                <bdi translate="no">{props.state.question}</bdi>
              </h2>
              <div class="voter-answer">
                <span>{t(phase() === "checked" ? "draft.checkedAnswer" : "answer")}</span>
                <strong data-testid="draft-answer">
                  <bdi translate={props.state.choice === null ? "yes" : "no"}>{answer()}</bdi>
                </strong>
              </div>
              <Show when={phase() !== "review"}>
                <DraftTracker messages={props.messages} tracker={props.state.tracker} />
              </Show>
              <Switch>
                <Match when={phase() === "review"}>
                  <p>{t("before")}</p>
                  <Button
                    data-testid="prepare"
                    disabled={!answer()}
                    onClick={() => props.actions.prepare()}
                  >
                    {t("prepare")}
                  </Button>
                  <Button variant="outline" data-testid="edit" onClick={() => props.actions.edit()}>
                    {t("edit")}
                  </Button>
                </Match>
                <Match when={phase() === "sealed"}>
                  <p id="draft-deadline" class="voter-note">
                    {t("draft.deadline")}
                  </p>
                  <p id="proceed-help">{t("draft.proceedHelp")}</p>
                  <Button
                    data-testid="proceed"
                    aria-describedby="proceed-help draft-deadline"
                    onClick={() => props.actions.proceed()}
                  >
                    {t("draft.proceed")}
                  </Button>
                  <p id="challenge-help">{t("draft.checkHelp")}</p>
                  <Button
                    data-testid="challenge"
                    variant="outline"
                    aria-describedby="challenge-help draft-deadline"
                    onClick={() => props.actions.challenge()}
                  >
                    {t("draft.check")}
                  </Button>
                </Match>
                <Match when={phase() === "checked"}>
                  <p>{t("draft.checkedHelp")}</p>
                  <Button data-testid="review-again" onClick={() => props.actions.review()}>
                    {t("draft.reviewAgain")}
                  </Button>
                  <Button variant="outline" data-testid="edit" onClick={() => props.actions.edit()}>
                    {t("edit")}
                  </Button>
                </Match>
              </Switch>
            </Match>
            <Match when={phase() === "draft-mismatch"}>
              <p class="voter-warning">{t("draft.mismatchHelp")}</p>
              <DraftTracker messages={props.messages} tracker={props.state.tracker} />
            </Match>
            <Match when={phase() === "sign" && props.state.passkey}>
              <p id="passkey-submit-help">{t("passkeyHelp")}</p>
              <DraftTracker messages={props.messages} tracker={props.state.requestDigest} />
              <Button
                data-testid="sign-passkey"
                aria-describedby="passkey-submit-help"
                onClick={() => props.actions.signPasskey()}
              >
                {t("passkeySign")}
              </Button>
            </Match>
            <Match when={phase() === "sign"}>
              <p class="voter-warning">{t("visible")}</p>
              <h2>{t("requestStep")}</h2>
              <p>{t("handoff")}</p>
              <Button data-testid="request" onClick={() => props.actions.request()}>
                {t("request")}
              </Button>
              <div class="voter-answer">
                <p>{t("digest")}</p>
                <code data-testid="request-digest" dir="ltr">
                  {props.state.requestDigest}
                </code>
              </div>
              <h2 class="voter-next">{t("signatureStep")}</h2>
              <p id="signature-help">{t("submits")}</p>
              <Pick
                messages={props.messages}
                id="signature"
                hint="signature-help"
                choose={(file) => props.actions.sign(file)}
              />
            </Match>
            <Match when={phase() === "retry"}>
              <Show when={props.state.outsideWindow}>
                <p>{t("outsideWindow")}</p>
              </Show>
              <output data-check={props.state.recordingCheck}>
                <Show when={props.state.recordingCheck} fallback={t("uncertain")}>
                  {(result) => t(`check.${result()}` as const)}
                </Show>
              </output>
              <p class="voter-warning">{t("stay")}</p>
              <Button data-testid="check-recording" onClick={() => props.actions.checkRecording()}>
                {t("checkRecording")}
              </Button>
              <Button variant="outline" data-testid="retry" onClick={() => props.actions.retry()}>
                {t("retry")}
              </Button>
              <Show when={props.state.recordingCheck}>
                <HistoryPicker
                  messages={props.messages}
                  state={props.state}
                  actions={props.actions}
                />
              </Show>
            </Match>
            <Match when={phase() === "conflict"}>
              <Show
                keyed
                when={props.state.observerOnly}
                fallback={<Findings messages={props.messages} state={props.state} />}
              >
                {(result) => (
                  <div class="voter-answer">
                    <h2
                      id="comparison-result"
                      data-testid="observer-only"
                      tabIndex={-1}
                      aria-describedby="observer-finding observer-result"
                    >
                      {t("observerOnlyHeading")}
                    </h2>
                    <output id="observer-finding" data-testid={`observer-only-${result.finding}`}>
                      {result.finding === "pending"
                        ? t("original.pending")
                        : t(`conflict.${result.finding}` as const)}
                    </output>
                    <ObserverResult
                      messages={props.messages}
                      revision={props.state.observerRevision}
                      saved={props.state.approvalMemory === "saved"}
                      status={result.recency}
                    />
                  </div>
                )}
              </Show>
              <p>{t("conflictHelp")}</p>
              <p class="voter-warning">{t("conflictKeep")}</p>
              <Show when={comparisonOf(props.state)}>
                <details class="border-t border-border pt-2">
                  <summary class="py-2" data-testid="checkpoint-options">
                    {t("checkpointOptions")}
                  </summary>
                  <div class="grid gap-3 pt-2">
                    <p id="checkpoint-help">{t("checkpointHelp")}</p>
                    <p id="checkpoint-privacy" class="voter-warning">
                      {t("checkpointPrivacy")}
                    </p>
                    <Button
                      variant="outline"
                      data-testid="checkpoint-download"
                      aria-describedby="checkpoint-help checkpoint-privacy"
                      onClick={() => props.actions.saveCheckpoints()}
                    >
                      {t("checkpointSave")}
                    </Button>
                  </div>
                </details>
              </Show>
              <Show when={comparisonOf(props.state)?.relation === "fork"}>
                <details class="border-t border-border pt-2">
                  <summary class="py-2" data-testid="fork-options">
                    {t("forkOptions")}
                  </summary>
                  <div class="grid gap-3 pt-2">
                    <p>{t("forkKeep")}</p>
                    <p id="fork-privacy" class="voter-warning">
                      {t("forkPrivacy")}
                    </p>
                    <Button
                      variant="outline"
                      data-testid="fork-download"
                      aria-describedby="fork-privacy"
                      onClick={() => props.actions.saveDisputedHistory()}
                    >
                      {t("forkSave")}
                    </Button>
                  </div>
                </details>
              </Show>
              <Show
                when={!props.state.observerOnly && comparisonOf(props.state)?.relation !== "fork"}
              >
                <HistoryPicker
                  messages={props.messages}
                  state={props.state}
                  actions={props.actions}
                />
              </Show>
              <Button data-testid="reset" onClick={() => props.actions.reset()}>
                {t("conflictClose")}
              </Button>
            </Match>
            <Match when={phase() === "recorded"}>
              <p>{t("recorded")}</p>
              <div class="voter-answer">
                <h2>{t("tracker")}</h2>
                <code dir="ltr" data-testid="tracker">
                  {props.state.tracker}
                </code>
              </div>
              <p>{t("save")}</p>
              <Button data-testid="receipt" onClick={() => props.actions.receipt()}>
                {t("download")}
              </Button>
              <AdmissionDownload
                messages={props.messages}
                save={() => props.actions.saveAdmission()}
              />
            </Match>
            <Match when={phase() === "error"}>
              <p role="alert">
                {t(props.state.signingFreshness === "stopped" ? "officeStopped" : "error")}
              </p>
            </Match>
          </Switch>
          <Show
            when={
              phase() !== "start" &&
              phase() !== "busy" &&
              phase() !== "retry" &&
              phase() !== "conflict"
            }
          >
            <Button
              data-testid="reset"
              variant={
                phase() === "draft-mismatch"
                  ? "default"
                  : phase() === "error" || phase() === "mismatch"
                    ? "outline"
                    : "link"
              }
              onClick={() => props.actions.reset()}
            >
              {phase() === "recorded"
                ? t("done")
                : phase() === "mismatch"
                  ? t("again")
                  : t("reset")}
            </Button>
          </Show>
        </Panel>
        <p class="voter-note">{t("warning")}</p>
      </main>
    </>
  );
}
