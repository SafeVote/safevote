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
import { createI18n } from "../i18n/index.ts";
import type { Actions, State } from "./session.ts";

export type VoterActions = Omit<Actions, "admission" | "disputedHistory"> & {
  saveDisputedHistory(): void;
  saveAdmission(): number | undefined;
};

// Keep locale selection independent of the browser's stored preferences.
const { t } = createI18n(
  {
    en: {
      brand: "SafeVote",
      badge: "Test only",
      "phase.start": "Open your test ballot",
      "phase.busy": "Working on your ballot…",
      "phase.choose": "Mark your ballot",
      "phase.review": "Check your answer",
      "phase.sign": "Sign and submit",
      "phase.retry": "Recording unconfirmed",
      "phase.conflict": "Your saved ballot needs review",
      "phase.recorded": "Ballot recorded",
      "phase.mismatch": "We couldn’t verify this assignment",
      "phase.error": "We couldn’t finish this step",
      start:
        "Paste the code you received from the organizer through a separate, trusted channel. Then choose your private assignment file.",
      code: "Assignment code (SHA-256)",
      codeHelp: "Use exactly 64 characters, only digits 0–9 and lowercase letters a–f.",
      mismatch:
        "The code is missing or doesn’t match the file. Paste all 64 characters and choose the original file again. If that fails, contact the organizer.",
      again: "Try again",
      assignment: "Open assignment file",
      private: "Keep this file private. Never select a signing key here.",
      warning: "Practice only. This election uses public test secrets. Your vote is not private.",
      choose: "Select one answer or choose “Leave blank”.",
      blank: "Leave blank",
      review: "Review answer",
      answer: "Your answer",
      edit: "Change answer",
      prepare: "Seal ballot for signing",
      before:
        "Check the question and your answer. Sealing prepares a file for your signing device. Your ballot hasn’t been sent yet.",
      visible:
        "Keep this page visible while you sign. Switching tabs or hiding the page can clear your ballot.",
      requestStep: "1. Sign on your other device",
      handoff:
        "Take the request file to your separate test signer. Sign it there, then bring the signature file back here.",
      request: "Download signing request",
      digest: "Compare this SHA-256 digest with the signer before approving",
      signatureStep: "2. Submit your signed ballot",
      submits:
        "Choosing the signature file immediately sends your ballot. Keep your private key on the signing device.",
      signature: "Choose signature file and submit",
      waiting: "Keep this page open and visible while SafeVote checks your ballot.",
      retry: "Retry the same ballot",
      checkRecording: "Check the record",
      outsideWindow:
        "The voting service says it’s outside voting hours. Check the schedule with your organizer.",
      uncertain: "Your ballot may have arrived. Check the signed record without sending it again.",
      "check.pending":
        "The record we checked ends just before your ballot’s expected position. You can retry the same signed ballot.",
      "check.occupied":
        "A different entry appears where your ballot was expected. Keep your saved ballot and contact the organizer for help.",
      "check.unavailable":
        "We couldn’t finish this check. Keep this page open and try again. If it keeps happening, contact the organizer.",
      stay: "To come back later, keep this browser’s site data and reopen the same assignment with its code.",
      "compare-history": "Compare another record (optional)",
      compareHelp:
        "Choose a witnessed voting history (.sva) you obtained separately. This comparison runs on your device and sends nothing.",
      compareUnavailable: "We couldn’t compare that file. Check the file and try again.",
      compareKept: "The previous comparison is still shown.",
      compareFirst: "From the voting service",
      compareSecond: "From your file",
      checkpointOptions: "Identify these records for a private review",
      checkpointHelp:
        "Save just the size and root of each record. The first is from the voting service and the second is from your file. A reviewer can use these references to locate the records.",
      checkpointPrivacy:
        "Keep the file private. The references may reveal when you voted. The file stays in Downloads after you clear this screen.",
      checkpointSave: "Save checkpoint references",
      forkOptions: "Keep both records",
      forkKeep:
        "Save the voting service’s record before closing this page. Keep it with the file you chose and note where each came from.",
      forkPrivacy:
        "Keep these files private. They contain voting records and may identify your ballot.",
      forkSave: "Save the first record",
      "original.pending": "This record ends just before your ballot’s expected position.",
      "original.occupied": "A different entry appears where your ballot was expected.",
      "conflict.exact":
        "Your signed ballot appears at the expected position. This check doesn’t issue a receipt or tell you whether your vote counted.",
      "conflict.unresolved": "This record doesn’t confirm what happened to your saved ballot.",
      "compared.same": "Both records have the same entries.",
      "compared.first-shorter": "The second record adds entries after the end of the first.",
      "compared.second-shorter": "The first record adds entries after the end of the second.",
      "compared.fork": "The signed records disagree.",
      difference: "First difference at position",
      compareLimits: "Check where each record came from and when it was issued.",
      zeroBased: "Positions start at zero.",
      "conflict.seen":
        "Your tracker appears in the record, but the signed entry at the expected position doesn’t match your saved ballot.",
      "conflict.changed":
        "This record lists a different voting credential for you. Your saved ballot was signed with an earlier credential.",
      "conflict.displaced":
        "In this record, a different ballot has already used your ballot number. Your saved ballot can never be accepted as this record grows.",
      conflictHelp:
        "Contact the organizer and tell them what this screen says. Don’t send your private files.",
      conflictKeep: "Keep this browser’s site data. Clearing it can erase your saved ballot.",
      conflictClose: "Close and keep my saved ballot",
      recorded:
        "SafeVote found your ballot in the verified election record. You can check whether it counted after the results are available.",
      tracker: "Your ballot tracker",
      save: "Keep this receipt private. Use it with the offline checker after the results are available.",
      download: "Save receipt",
      evidence: "Keep evidence for a dispute",
      evidenceHelp:
        "If your ballot is missing, a reviewer can compare this witnessed copy with the final record. Saving it also shows your ballot’s position on this screen.",
      evidencePrivacy:
        "Keeping this copy may link you to your ballot. The public test keys can reveal your choice. The file stays in Downloads after you clear this screen.",
      evidenceSave: "Save witnessed record",
      evidencePosition: "Your ballot’s position in the record",
      evidenceKeep: "Keep this number with the file and your receipt. Positions start at zero.",
      error:
        "Recording hasn’t been confirmed. Check your files and ask the organizer for help if you already submitted a ballot.",
      reset: "Start over",
      done: "Finish and clear this screen",
    },
  },
  { locale: "en" },
);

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

function Pick(props: {
  id: "assignment" | "signature" | "compare-history";
  hint: string;
  invalid?: boolean;
  choose: (file: File) => void;
}): JSX.Element {
  return (
    <div class="voter-file">
      <label for={props.id}>{t(props.id)}</label>
      <Input
        id={props.id}
        type="file"
        accept={props.id === "compare-history" ? ".sva" : undefined}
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

function HistoryPicker(props: { state: State; actions: VoterActions }): JSX.Element {
  const failed = () => props.state.comparison === "unavailable" || !!props.state.comparisonFailed;
  return (
    <div class="voter-file border-t border-border pt-4">
      <Pick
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
    </div>
  );
}

function comparisonOf(state: State) {
  return state.comparison === "unavailable" ? undefined : state.comparison;
}

function Findings(props: { state: State }): JSX.Element {
  const comparison = () => comparisonOf(props.state);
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
                result.relation === "fork" && result.firstDifference !== null
                  ? "comparison-difference"
                  : undefined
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
            <p>{t("compareLimits")}</p>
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
function Assignment(props: { actions: VoterActions }): JSX.Element {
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
      <Pick id="assignment" hint="assignment-help" choose={open} />
      <p class="voter-note" id="assignment-help">
        {t("private")}
      </p>
    </>
  );
}

function AdmissionDownload(props: { save: VoterActions["saveAdmission"] }): JSX.Element {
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

export function Voter(props: { state: State; actions: VoterActions }): JSX.Element {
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
            page?.querySelector<HTMLElement>('#compare-history[aria-invalid="true"]') ??
            page?.querySelector<HTMLElement>("#comparison-result") ??
            page?.querySelector("h1");
          target?.focus();
        });
      },
      { defer: true },
    ),
  );
  return (
    <>
      <Masthead class="voter-width" name={t("brand")} badge={t("badge")} />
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
            <bdi>{props.state.title}</bdi>
          </p>
        </Show>
        <h1 tabIndex={-1}>{t(`phase.${phase()}` as const)}</h1>
        <Panel class="voter-card">
          <Switch>
            <Match keyed when={props.state.phase === "start" && props.state}>
              <Assignment actions={props.actions} />
            </Match>
            <Match when={phase() === "mismatch"}>
              <p role="alert">{t("mismatch")}</p>
            </Match>
            <Match when={phase() === "busy"}>
              <output>{t("waiting")}</output>
            </Match>
            <Match when={phase() === "choose"}>
              <fieldset aria-describedby="choose-help">
                <legend data-testid="question">
                  <bdi>{props.state.question}</bdi>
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
                        <bdi>{option.label}</bdi>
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
            <Match when={phase() === "review"}>
              <h2>
                <bdi>{props.state.question}</bdi>
              </h2>
              <div class="voter-answer">
                <span>{t("answer")}</span>
                <strong>
                  <bdi>{answer()}</bdi>
                </strong>
              </div>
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
                id="signature"
                hint="signature-help"
                choose={(file) => props.actions.sign(file)}
              />
            </Match>
            <Match when={phase() === "retry"}>
              <Show when={props.state.outsideWindow}>
                <p>{t("outsideWindow")}</p>
              </Show>
              <output>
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
              <Show
                when={
                  props.state.recordingCheck === "pending" ||
                  props.state.recordingCheck === "occupied"
                }
              >
                <HistoryPicker state={props.state} actions={props.actions} />
              </Show>
            </Match>
            <Match when={phase() === "conflict"}>
              <Findings state={props.state} />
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
              <Show when={comparisonOf(props.state)?.relation !== "fork"}>
                <HistoryPicker state={props.state} actions={props.actions} />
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
              <AdmissionDownload save={() => props.actions.saveAdmission()} />
            </Match>
            <Match when={phase() === "error"}>
              <p role="alert">{t("error")}</p>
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
              variant={phase() === "error" || phase() === "mismatch" ? "outline" : "link"}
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
