import { createI18n, type I18n } from "./index.ts";

const en = {
  brand: "SafeVote",
  badge: "Practice only",
  welcome: "Try a practice ballot",
  explanation: "Make a choice and review it on this device. Nothing is signed or sent.",
  privacy: "Switching away from this page clears your practice ballot.",
  start: "Start practice",
  startUpdate: "Practice with a correction",
  correction: "See what happens if the ballot changes after your first review.",
  updated: "The ballot was corrected. We cleared your earlier answers so you can choose again.",
  updatedReview: "These are your new choices on the corrected ballot.",
  back: "Back to start",
  choose: "Make your choices",
  review: "Review your choices",
  progress: "Step {step} of 2",
  single: "Choose one option or skip this question.",
  multiple: "Choose up to {count, number} options or skip this question.",
  skip: "Skip this question",
  skipped: "Skipped",
  prepare: "Review ballot",
  edit: "Edit choices",
  confirm: "Check for updates and finish",
  cancel: "Cancel practice",
  discard:
    "If the ballot has changed, you’ll choose again. Otherwise, we’ll clear the draft and finish practice.",
  loading: "Checking the practice ballot",
  preparing: "Preparing your review",
  retiring: "Closing this draft",
  refreshing: "Checking for ballot updates",
  wait: "This check runs on your device. It may take a moment.",
  done: "Practice complete",
  cleared: "Your draft was discarded. Nothing was signed or sent.",
  again: "Practice again",
  error: "Practice stopped",
  presentation: "We couldn’t check the practice ballot. Please start again.",
  refresh:
    "We couldn’t check for a corrected ballot. Your answers were cleared. Please start again.",
  preparation: "We couldn’t prepare a draft for review. Please start again.",
  retirement: "We couldn’t confirm that the draft closed. Start again with a fresh ballot.",
  retry: "Start again",
} as const;

// The offline practice page never reads site preferences.
export const i18n: I18n<typeof en> = createI18n({ en }, { locale: "en" });
