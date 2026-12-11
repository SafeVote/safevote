// Only authenticated presentation fields reach this dialog. No files,
// requests, identifiers, or signing capabilities are needed to choose.
import type { State } from "../../ui/format2-voter/session.ts";

export interface HolderBallot {
  readonly title: string;
  readonly question: string;
  readonly options: readonly { readonly id: "yes" | "no"; readonly label: string }[];
}
type Choice = "yes" | "no" | "skip";
interface HolderTerminal {
  choose(ballot: HolderBallot): Promise<Choice>;
  approve(ballot: HolderBallot, choice: Choice): Promise<boolean>;
  retry(
    state: Pick<State, "outsideWindow" | "recordingCheck">,
  ): Promise<"check" | "retry" | "stop">;
  retryRead(): Promise<boolean>;
  conflict(): void;
  receipt(path: string): void;
  refreshed(): void;
  declined(): void;
}

// Refuse the entire presentation before its first line if any label could
// move the cursor, change text direction, or start a new line. Quote exact
// strings to distinguish embedded punctuation and spaces from the prompts.
function printable(text: string) {
  if (typeof text !== "string" || !text.trim() || /[\p{C}\p{Zl}\p{Zp}]/u.test(text))
    throw Error("unsafe-display");
  return text;
}
function render(ballot: HolderBallot) {
  const title = JSON.stringify(printable(ballot.title));
  const question = JSON.stringify(printable(ballot.question));
  const options = ballot.options.map(({ id, label }) => {
    if (id !== "yes" && id !== "no") throw Error("unsafe-display");
    return { id, label: JSON.stringify(printable(label)) };
  });
  if (options.length !== 2 || options[0]?.id === options[1]?.id) throw Error("unsafe-display");
  return { title, question, options };
}

export function holderTerminal(
  prompt: (question: string) => Promise<string>,
  show: (line: string) => void,
): HolderTerminal {
  return {
    async choose(ballot) {
      const { title, question, options } = render(ballot);
      show("Election " + title);
      show("Question " + question);
      for (const { id, label } of options) show(id + "  " + label);
      show("skip  Leave this question blank");
      for (;;) {
        const answer = await prompt("Choose yes, no or skip");
        if (answer === "yes" || answer === "no" || answer === "skip") return answer;
      }
    },
    async approve(ballot, choice) {
      const { options } = render(ballot);
      const label = choice === "skip" ? "(blank)" : options.find(({ id }) => id === choice)?.label;
      if (!label) throw Error("unsafe-display");
      show("Your choice " + label);
      return (await prompt("Type cast to approve")) === "cast";
    },
    async retry({ outsideWindow, recordingCheck }) {
      if (outsideWindow)
        show(
          "Voting is outside the scheduled window. Only a request already reserved can still finish.",
        );
      switch (recordingCheck) {
        case "pending":
          show("The checked history ends before the saved ballot.");
          break;
        case "occupied":
          show("Another entry is at the expected position. The saved ballot is still unconfirmed.");
          break;
        case "unavailable":
          show("The voting history could not be checked.");
          break;
        case undefined:
          show("Your saved ballot is still unconfirmed.");
          break;
      }
      show(
        "Check the history, retry the exact saved ballot, or stop and keep the private folder for recovery.",
      );
      for (;;) {
        const answer = await prompt("Choose check, retry or stop");
        if (answer === "check" || answer === "retry" || answer === "stop") return answer;
      }
    },
    async retryRead() {
      show("The voter site didn’t respond. Your key is still here. Stopping now will discard it.");
      return (await prompt("Type retry to check the record again")) === "retry";
    },
    conflict() {
      show(
        "The checked history conflicts with your saved ballot. Keep your private folder and contact the organizer. Do not send your private files.",
      );
    },
    receipt(path) {
      show("Receipt " + printable(path));
    },
    refreshed() {
      show("The voting record changed. Check the question and choose again.");
    },
    declined() {
      show("Stopped. Keep the private folder if a ballot is still unconfirmed.");
    },
  };
}
