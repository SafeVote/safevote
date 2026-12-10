// What every screen of the voter view is built from: the heading with its step, the place where
// problems and failures are reported, and the buttons that send an intent.
import {
  createComputed,
  createContext,
  createEffect,
  createSignal,
  For,
  onCleanup,
  Show,
  useContext,
  type Accessor,
  type JSX,
} from "solid-js";
import { Dynamic } from "solid-js/web";
import { Button } from "../../../ui/components/button.tsx";
import { i18n } from "../../../ui/i18n/voter.ts";
import type { Failure, Intent } from "../logic/state.ts";
import { Icon, stepCount, Steps } from "../parts.tsx";
import { problemId, problemName, testId } from "./names.ts";
import { useStage } from "./stage.tsx";
import { failureWords, problemLabel } from "./words.ts";

const { t } = i18n;

type Kind = Intent["type"];

/** The intents that the controls of a part of the screen send, so a failure is shown beside them. */
interface Claims {
  readonly claim: (type: Kind) => void;
}
function createClaims(): [held: Accessor<readonly Kind[]>, claims: Claims] {
  const [held, setHeld] = createSignal<readonly Kind[]>([]);
  return [
    held,
    {
      claim(type) {
        setHeld((now) => [...now, type]);
        onCleanup(() => {
          setHeld((now) => {
            const at = now.indexOf(type);
            return now.filter((_, index) => index !== at);
          });
        });
      },
    },
  ];
}
const Screen = createContext<Claims>();
const Row = createContext<Claims>();

/**
 * Move to a field or a group of options, opening whatever disclosure hides it. A group takes
 * focus on its marked option, or on its first. False when nothing could take focus yet.
 */
export function focusField(id: string): boolean {
  const node = document.getElementById(id);
  if (!node) return false;
  for (
    let fold = node.closest("details");
    fold;
    fold = fold.parentElement?.closest("details") ?? null
  )
    fold.open = true;
  const marked = node.querySelector<HTMLElement>("input:checked");
  const target =
    node instanceof HTMLFieldSetElement
      ? (marked ?? node.querySelector<HTMLElement>("input") ?? node)
      : node;
  target.focus({ preventScroll: true });
  (marked ?? node).scrollIntoView({ block: "center" });
  return document.activeElement === target;
}

function FailureText(props: { failure: Failure | undefined }): JSX.Element {
  return (
    <Show when={props.failure} keyed>
      {(found) => (
        <div id="error" class="callout problem" role="alert" tabindex="-1">
          <Icon name="problem" label={t("icon.problem")} />
          <p>{failureWords(found)}</p>
        </div>
      )}
    </Show>
  );
}

/**
 * One screen: where the voter is among the steps, the task as the heading, then the body. Several
 * problems are listed under the heading. A failure that belongs to no button on screen is shown
 * there too.
 */
export function Desk(props: {
  /** The task, as the heading. */
  title: string;
  /** The election this screen is about, named under the heading. */
  election?: string | undefined;
  description?: string | undefined;
  children?: JSX.Element;
}): JSX.Element {
  const { state } = useStage();
  const [claimed, claims] = createClaims();
  const unclaimed = (): Failure | undefined => {
    const found = state.failure;
    if (found === null) return undefined;
    return found.intent === null || !claimed().includes(found.intent) ? found : undefined;
  };
  createEffect(() => {
    document.title = t("page.title", { title: props.title });
  });
  return (
    <Screen.Provider value={claims}>
      <Show when={state.step} keyed>
        {(step) => <Steps current={step} />}
      </Show>
      {/* The step is part of the heading, so a screen reader hears it when focus arrives. */}
      <Dynamic component={state.screen === "home" ? "h2" : "h1"} id="heading" tabindex="-1">
        <Show when={state.step} keyed>
          {(step) => (
            <span class="caption">{t("steps.caption", { number: step, total: stepCount })}</span>
          )}
        </Show>
        <span class="title">{props.title}</span>
      </Dynamic>
      <Show when={props.election}>
        <p class="election">{props.election}</p>
      </Show>
      <Show when={props.description}>
        <p class="description">{props.description}</p>
      </Show>
      <Show when={state.problems.length > 1}>
        <div id="problems" class="problems" role="alert" tabindex="-1">
          <h2>
            <Icon name="problem" />
            {t("problems.title", { count: state.problems.length })}
          </h2>
          <ul>
            <For each={state.problems}>
              {(entry) => (
                <li>
                  <Button
                    variant="link"
                    class="text"
                    data-testid={"goto." + problemName(entry)}
                    onClick={() => focusField(problemId(entry))}
                  >
                    {problemLabel(entry, state)}
                  </Button>
                </li>
              )}
            </For>
          </ul>
        </div>
      </Show>
      <FailureText failure={unclaimed()} />
      {props.children}
    </Screen.Provider>
  );
}

/** A row of buttons. A failure of one of them is reported just above the row. */
export function Actions(props: { children: JSX.Element }): JSX.Element {
  const { state } = useStage();
  const screen = useContext(Screen);
  const [mine, own] = createClaims();
  const claims: Claims = {
    claim(type) {
      own.claim(type);
      screen?.claim(type);
    },
  };
  const failed = (): Failure | undefined => {
    const found = state.failure;
    return found !== null && found.intent !== null && mine().includes(found.intent)
      ? found
      : undefined;
  };
  return (
    <Row.Provider value={claims}>
      <FailureText failure={failed()} />
      <div class="actions">{props.children}</div>
    </Row.Provider>
  );
}

/** What the button of a form sends: the type of the intent, and how to read the form when it is pressed. */
export interface Form {
  readonly type: Kind;
  readonly read: () => Intent;
}
export const form = <Type extends Kind>(
  type: Type,
  read: () => Extract<Intent, { readonly type: Type }>,
): Form => ({ type, read });
const isForm = (asked: Intent | Form): asked is Form => "read" in asked;

/** A button that sends one intent. Only the stop control stays available during a recount. */
export function Do(props: {
  /** The intent to send, or for the button of a form, how to read it from the fields. */
  intent: Intent | Form;
  children: JSX.Element;
  id?: string;
  kind?: "primary" | "secondary" | "text";
  /** What a screen reader hears in place of the visible words. */
  label?: string;
}): JSX.Element {
  const { state, send } = useStage();
  const row = useContext(Row);
  const kind = (): "primary" | "secondary" | "text" => props.kind ?? "primary";
  const asked = (): Intent | Form => props.intent;
  const name = (): string => {
    const found = asked();
    return isForm(found) ? found.type : testId(found);
  };
  createComputed(() => row?.claim(asked().type));
  return (
    <Button
      id={props.id}
      disabled={state.busy && asked().type !== "result.cancel"}
      class={kind()}
      variant={kind() === "primary" ? "default" : kind() === "text" ? "link" : "outline"}
      aria-label={props.label}
      data-testid={name()}
      onClick={() => {
        const found = asked();
        void send(isForm(found) ? found.read() : found);
      }}
    >
      {props.children}
    </Button>
  );
}

/** The line that confirms a file was handed to the browser to save. */
export function SavedAs(props: { words: string }): JSX.Element {
  return (
    <>
      <Icon name="done" />
      <span>{props.words}</span>
    </>
  );
}

/** A screen with nothing to do but wait. The heading and the progress line say what for. */
export function Waiting(): JSX.Element {
  return (
    <div class="waiting" aria-hidden="true">
      <span />
      <span />
      <span />
    </div>
  );
}
