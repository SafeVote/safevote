// A modal question on the native <dialog>. The browser keeps focus inside it,
// closes it on Escape and returns focus to where it was. Unlike window.confirm
// it is styled, names both answers and cannot be suppressed by a web view.
import { createUniqueId, type JSX } from "solid-js";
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

function Ask(props: { question: Question; answer: (proceed: boolean) => void }): JSX.Element {
  const title = createUniqueId(),
    body = createUniqueId();
  return (
    <dialog
      data-slot="confirm"
      aria-labelledby={title}
      aria-describedby={body}
      class="m-auto w-[min(100%-2rem,27rem)] rounded-2xl border border-solid border-border bg-card p-6 text-card-foreground shadow-panel backdrop:bg-inverse/55"
      onClose={(event) => props.answer(event.currentTarget.returnValue === "proceed")}
    >
      <h2 id={title} class="text-xl leading-snug">
        {props.question.title}
      </h2>
      <p id={body} class="mt-3">
        {props.question.body}
      </p>
      <div class="mt-6 flex flex-col gap-3">
        <Button onClick={(event) => event.currentTarget.closest("dialog")?.close("stay")}>
          {props.question.stay}
        </Button>
        <Button
          variant="danger"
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
    const answer = (proceed: boolean): void => {
      dispose?.();
      host.remove();
      resolve(proceed);
    };
    try {
      dispose = render(() => <Ask question={question} answer={answer} />, host);
      const dialog = host.querySelector("dialog");
      if (!dialog) throw Error("missing-dialog");
      dialog.showModal();
    } catch (cause) {
      // Nothing could be shown, so nothing may be lost on the reader’s behalf.
      console.warn(cause);
      answer(false);
    }
  });
}
