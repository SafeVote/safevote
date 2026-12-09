// A modal question on the native <dialog>. The browser keeps focus inside it,
// closes it on Escape and returns focus to where it was. Unlike window.confirm
// it is styled, names both answers and cannot be suppressed by a web view.
//
// `Confirm` is the question as a component: it is asked for as long as the
// component is on the page. A view that draws a state uses it. `ask` is the same
// question as a function that waits for the answer, for code that runs a step
// at a time.
import { createUniqueId, onMount, type JSX } from "solid-js";
import { render } from "solid-js/web";
import { Button } from "./button.tsx";

export type Question = {
  title: string;
  body: string;
  /** The answer that keeps things as they are. It comes first, takes focus and is what Escape means. */
  stay: string;
  /** The answer that goes ahead with something the reader may lose by. */
  proceed: string;
};

export type ConfirmProps = {
  question: Question;
  /**
   * Called with the answer: true only when the reader chooses to proceed. Escape means stay, and
   * so does a browser that cannot show the dialog. The question stays on the page until the
   * component is taken away.
   */
  onAnswer: (proceed: boolean) => void;
  /** The `data-testid` of each answer, for a test that has to press one. */
  testIds?: { readonly stay: string; readonly proceed: string };
};

/** Asks the question when it is put on the page. */
export function Confirm(props: ConfirmProps): JSX.Element {
  const title = createUniqueId(),
    body = createUniqueId();
  let dialog: HTMLDialogElement | undefined;
  onMount(() => {
    try {
      if (!dialog) throw Error("missing-dialog");
      dialog.showModal();
    } catch (cause) {
      // Nothing could be shown, so nothing may be lost on the reader’s behalf.
      console.warn(cause);
      props.onAnswer(false);
    }
  });
  return (
    <dialog
      ref={(node) => {
        dialog = node;
      }}
      data-slot="confirm"
      aria-labelledby={title}
      aria-describedby={body}
      class="m-auto w-[min(100%-2rem,27rem)] rounded-2xl border border-solid border-border bg-card p-6 text-card-foreground shadow-panel backdrop:bg-inverse/55"
      onClose={(event) => props.onAnswer(event.currentTarget.returnValue === "proceed")}
    >
      <h2 id={title} class="text-xl leading-snug">
        {props.question.title}
      </h2>
      <p id={body} class="mt-3">
        {props.question.body}
      </p>
      <div class="mt-6 flex flex-col gap-3">
        <Button
          data-testid={props.testIds?.stay}
          onClick={(event) => event.currentTarget.closest("dialog")?.close("stay")}
        >
          {props.question.stay}
        </Button>
        <Button
          variant="danger"
          data-testid={props.testIds?.proceed}
          onClick={(event) => event.currentTarget.closest("dialog")?.close("proceed")}
        >
          {props.question.proceed}
        </Button>
      </div>
    </dialog>
  );
}

/**
 * Asks one question and resolves true only when the reader chooses to proceed.
 * Escape means stay, and so does a browser that cannot show the dialog.
 */
export function ask(question: Question): Promise<boolean> {
  return new Promise((resolve) => {
    const host = document.createElement("div");
    document.body.append(host);
    let dispose: (() => void) | undefined;
    let answered = false;
    const answer = (proceed: boolean): void => {
      answered = true;
      dispose?.();
      host.remove();
      resolve(proceed);
    };
    try {
      dispose = render(() => <Confirm question={question} onAnswer={answer} />, host);
    } catch (cause) {
      // Nothing could be shown, so nothing may be lost on the reader’s behalf.
      console.warn(cause);
      answer(false);
      return;
    }
    // The dialog could not be shown, and the answer came before there was anything to take away.
    if (answered) dispose();
  });
}
