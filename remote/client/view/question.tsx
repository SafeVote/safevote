// The question of a state, on the native <dialog>. The browser keeps focus inside it, closes it on
// Escape and returns focus to where it was. It is drawn as `ask` in ui/components/confirm.tsx draws
// its question. That one is a function that waits for the answer, which a view of a state cannot
// use: here the question is shown for as long as the state holds it, and each answer is an intent.
import { createUniqueId, onMount, type JSX } from "solid-js";
import { Button } from "../../../ui/components/button.tsx";
import type { Question } from "../logic/state.ts";
import { useStage } from "./stage.tsx";
import { questionWords, type Asking } from "./words.ts";

/**
 * Asks the question of the state. The answer that keeps things as they are comes first, takes
 * focus and is what Escape means. A browser that cannot show the dialog answers the same.
 */
export function Asked(props: { question: Question }): JSX.Element {
  const { send } = useStage();
  const words = (): Asking => questionWords(props.question);
  const title = createUniqueId(),
    body = createUniqueId();
  let dialog: HTMLDialogElement | undefined;
  const answer = (proceed: boolean): void =>
    void send({ type: proceed ? "question.proceed" : "question.stay" });
  onMount(() => {
    try {
      if (!dialog) throw Error("missing-dialog");
      dialog.showModal();
    } catch (cause) {
      // Nothing could be shown, so nothing may be lost on the voter’s behalf.
      console.warn(cause);
      answer(false);
    }
  });
  return (
    <div>
      <dialog
        ref={(node) => {
          dialog = node;
        }}
        data-slot="confirm"
        aria-labelledby={title}
        aria-describedby={body}
        class="m-auto w-[min(100%-2rem,27rem)] rounded-2xl border border-solid border-border bg-card p-6 text-card-foreground shadow-panel backdrop:bg-inverse/55"
        onClose={(event) => answer(event.currentTarget.returnValue === "proceed")}
      >
        <h2 id={title} class="text-xl leading-snug">
          {words().title}
        </h2>
        <p id={body} class="mt-3">
          {words().body}
        </p>
        <div class="mt-6 flex flex-col gap-3">
          <Button
            data-testid="question.stay"
            onClick={(event) => event.currentTarget.closest("dialog")?.close("stay")}
          >
            {words().stay}
          </Button>
          <Button
            variant="danger"
            data-testid="question.proceed"
            onClick={(event) => event.currentTarget.closest("dialog")?.close("proceed")}
          >
            {words().proceed}
          </Button>
        </div>
      </dialog>
    </div>
  );
}
