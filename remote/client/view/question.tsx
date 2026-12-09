// The question of a state. It is asked for as long as the state holds it, and each answer is an
// intent. The shared component draws it on the native <dialog>.
import type { JSX } from "solid-js";
import { Confirm } from "../../../ui/components/confirm.tsx";
import type { Question } from "../logic/state.ts";
import { useStage } from "./stage.tsx";
import { questionWords } from "./words.ts";

/**
 * Asks the question of the state. The answer that keeps things as they are comes first, takes
 * focus and is what Escape means. A browser that cannot show the dialog answers the same.
 */
export function Asked(props: { question: Question }): JSX.Element {
  const { send } = useStage();
  return (
    <div>
      <Confirm
        question={questionWords(props.question)}
        testIds={{ stay: "question.stay", proceed: "question.proceed" }}
        onAnswer={(proceed) => void send({ type: proceed ? "question.proceed" : "question.stay" })}
      />
    </div>
  );
}
