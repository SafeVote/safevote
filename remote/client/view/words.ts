// The words for the codes of a state. A state names things by code, and the catalogue has the words.
import { i18n } from "../../../ui/i18n/voter.ts";
import type { Failure, Problem, Progress, Question, State } from "../logic/state.ts";

const { t } = i18n;

/** A time of a state as the catalogue formats one. A state counts seconds since 1970. */
export const moment = (seconds: number): Date => new Date(seconds * 1000);

const working = {
  "reading-code": "code.reading",
  "checking-code": "code.checking",
  "checking-link": "code.checkingLink",
  "checking-key": "unlock.checking",
  "waiting-passkey": "unlock.waitingPasskey",
  "removing-saved-key": "unlock.removing",
  sealing: "mark.sealing",
  sending: "review.sending",
  "checking-draft": "review.challenge.checking",
  "fetching-receipt": "pending.checking",
  "checking-record": "verify.checking",
  "creating-key": "enroll.creating",
} as const;

/** What the page is doing, or nothing while it does nothing that takes long. */
export function progressWords(progress: Progress | null): string {
  if (progress === null) return "";
  if (progress.work === "checking-ballots")
    return t("verify.progress", { count: progress.checked });
  return t(working[progress.work]);
}

/** What is wrong at a field. */
export const problemWords = (problem: Problem): string => t(`error.${problem.reason}`);

/** How the list of several problems names one of them. A contest is named, a field says what is wrong. */
export function problemLabel(problem: Problem, state: State): string {
  if (problem.field !== "contest") return problemWords(problem);
  const contest = state.screen === "mark" ? (state.contests[problem.contest]?.name ?? "") : "";
  return t("mark.skipped", { contest });
}

/** Why an intent could not be carried out. */
export function failureWords(failure: Failure): string {
  if (failure.code === "result-before-close")
    return t("verify.beforeClose", { stop: moment(failure.closes) });
  if (failure.code === "result-after-close")
    return t("verify.afterClose", { stop: moment(failure.closes) });
  return t(`error.${failure.code}`);
}

/** A question in words: what is asked, and the two answers. */
export interface Asking {
  readonly title: string;
  readonly body: string;
  /** The answer that keeps things as they are. */
  readonly stay: string;
  /** The answer that goes ahead with something the voter may lose by. */
  readonly proceed: string;
}

export function questionWords(question: Question): Asking {
  switch (question) {
    case "leave-ballot":
      return {
        title: t("leave.ballot.title"),
        body: t("leave.ballot.body"),
        stay: t("leave.ballot.stay"),
        proceed: t("leave.ballot.leave"),
      };
    case "leave-receipt":
      return {
        title: t("leave.receipt.title"),
        body: t("leave.receipt.body"),
        stay: t("leave.receipt.stay"),
        proceed: t("leave.receipt.leave"),
      };
    case "leave-files":
      return {
        title: t("leave.files.title"),
        body: t("leave.files.body"),
        stay: t("leave.files.stay"),
        proceed: t("leave.files.leave"),
      };
    case "remove-saved-key":
      return {
        title: t("unlock.remove.title"),
        body: t("unlock.remove.body"),
        stay: t("unlock.remove.keep"),
        proceed: t("unlock.remove.confirm"),
      };
    case "delete-saved-ballot":
      return {
        title: t("retry.forget.title"),
        body: t("retry.forget.body"),
        stay: t("retry.forget.keep"),
        proceed: t("retry.forget.confirm"),
      };
  }
  return question satisfies never;
}
