// Presentational pieces of the voter client. They hold no voting state. The
// Tailwind build does not scan this folder, so every class here is one that
// remote/style.css defines.
import { For, type JSX } from "solid-js";
import { i18n } from "../../ui/i18n/voter.ts";
import { groupsOf } from "./format.ts";

const { t, rich } = i18n;

/** The plain-language account that the explanation links to. */
const howItWorks = "https://github.com/SafeVote/safevote/blob/main/docs/how-it-works.md";

const drawings = {
  note: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18ZM12 11v5.5M12 7.5v.01",
  warning: "M12 3.5 2.5 20h19ZM12 10v4.5M12 17.2v.01",
  problem: "M8.3 3h7.4L21 8.3v7.4L15.7 21H8.3L3 15.7V8.3ZM12 7.5V13M12 16.4v.01",
  done: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18ZM8 12.4l2.8 2.8L16 9.6",
  check: "m5 12.5 4.5 4.5L19 7.5",
  secure:
    "M6 10.5h12a2 2 0 0 1 2 2V19a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2v-6.5a2 2 0 0 1 2-2ZM8 10.5V8a4 4 0 0 1 8 0v2.5M12 14.5V17",
  verifiable: "M5 3h14v18l-3.5-2.5L12 21l-3.5-2.5L5 21ZM8.5 11.5l2.5 2.5 4.5-5",
  proven:
    "M12 15a6 6 0 1 0 0-12 6 6 0 0 0 0 12ZM9.5 9.2l1.8 1.8 3.2-3.6M8.5 14 7 21l5-2.5 5 2.5-1.5-7",
  open: "m8.5 7-5 5 5 5M15.5 7l5 5-5 5M13.5 4.5l-3 15",
} as const;
export type Drawing = keyof typeof drawings;

/**
 * A line drawing. With a label it is an image that a screen reader names.
 * Without one it is decoration beside text that says the same.
 */
export function Icon(props: { name: Drawing; label?: string | undefined }): JSX.Element {
  return (
    <svg
      class="icon"
      viewBox="0 0 24 24"
      role={props.label === undefined ? undefined : "img"}
      aria-label={props.label}
      aria-hidden={props.label === undefined ? "true" : undefined}
    >
      <path d={drawings[props.name]} />
    </svg>
  );
}

export type CalloutKind = "notice" | "warning" | "done" | "problem";
const calloutDrawing: Record<CalloutKind, Drawing> = {
  notice: "note",
  warning: "warning",
  done: "done",
  problem: "problem",
};

/** A boxed message. Its kind shows in the drawing and its name, not only in the colour. */
export function Callout(props: {
  kind: CalloutKind;
  children: JSX.Element;
  /** Announce the message as soon as it appears. */
  alert?: boolean;
}): JSX.Element {
  return (
    <div class={"callout " + props.kind} role={props.alert ? "alert" : undefined}>
      <Icon name={calloutDrawing[props.kind]} label={t(`icon.${props.kind}`)} />
      <p>{props.children}</p>
    </div>
  );
}

/** The five things a voter does, in order. */
export type StepNumber = 1 | 2 | 3 | 4 | 5;
export const stepCount = 5;
const stepNames = (): string[] => [
  t("steps.open"),
  t("steps.unlock"),
  t("steps.mark"),
  t("steps.review"),
  t("steps.receipt"),
];

/**
 * Where the voter is among the five steps. Sighted readers see the markers and
 * names. A screen reader hears one sentence for each step.
 */
export function Steps(props: { current: StepNumber }): JSX.Element {
  return (
    <ol class="steps" aria-label={t("steps.label")}>
      <For each={stepNames()}>
        {(name, index) => {
          const number = index() + 1;
          const state =
            number < props.current ? "done" : number === props.current ? "current" : "ahead";
          return (
            <li class={state} aria-current={state === "current" ? "step" : undefined}>
              <span class="marker" aria-hidden="true">
                {state === "done" ? <Icon name="check" /> : number}
              </span>
              <span class="name" aria-hidden="true">
                {name}
              </span>
              <span class="visually-hidden">{t(`steps.${state}`, { number, name })}</span>
            </li>
          );
        }}
      </For>
    </ol>
  );
}

/**
 * A long code in groups of four, as a notice prints it. The groups are set
 * apart by spacing alone, so a copy of the text is the unbroken code. A code
 * reads from left to right in every language.
 */
export function CodeText(props: { value: string }): JSX.Element {
  return (
    <code class="code-groups" dir="ltr">
      <For each={groupsOf(props.value)}>{(group) => <span>{group}</span>}</For>
    </code>
  );
}

/** The headline beside the first screen. */
export function Intro(): JSX.Element {
  return (
    <>
      <h1>{rich("intro.title", { em: (text) => <em>{text}</em> })}</h1>
      <p>{t("intro.lead")}</p>
    </>
  );
}

const assurances = ["secure", "verifiable", "proven", "open"] as const;

/** Why voting this way is safe, in the four assurances the project leads with. */
export function Guide(): JSX.Element {
  return (
    <div class="wrap">
      <h2 id="why">{t("guide.title")}</h2>
      <div class="explain">
        <For each={assurances}>
          {(name) => (
            <div>
              <Icon name={name} />
              <h3>{t(`guide.${name}.title`)}</h3>
              <p>{t(`guide.${name}.text`)}</p>
            </div>
          )}
        </For>
      </div>
      <p class="more">
        <a href={howItWorks} target="_blank" rel="noreferrer noopener">
          {t("guide.more")}
        </a>
      </p>
      <details>
        <summary>{t("guide.trust.summary")}</summary>
        <p>{t("guide.trust.device")}</p>
        <p>{t("guide.trust.record")}</p>
      </details>
    </div>
  );
}

/** One contest of a verified result. */
export function Totals(props: {
  name: string;
  choices: readonly { name: string; total: number }[];
}): JSX.Element {
  return (
    <table class="totals">
      <caption>{props.name}</caption>
      <thead class="visually-hidden">
        <tr>
          <th scope="col">{t("result.choice")}</th>
          <th scope="col">{t("result.votes")}</th>
        </tr>
      </thead>
      <tbody>
        <For each={props.choices}>
          {(choice) => (
            <tr>
              <th scope="row">{choice.name}</th>
              <td>{choice.total}</td>
            </tr>
          )}
        </For>
      </tbody>
    </table>
  );
}
