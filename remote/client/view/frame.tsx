// The page around every screen: the masthead with the two tasks, the panel that holds the screen,
// the progress line, the account of how a vote is protected, and the footer.
import type { JSX } from "solid-js";
import { i18n } from "../../../ui/i18n/voter.ts";
import type { Task } from "../logic/state.ts";
import { Guide, Intro } from "../parts.tsx";
import { Envelope, Shield } from "./art.tsx";
import { testId } from "./names.ts";
import { useStage } from "./stage.tsx";
import { progressWords } from "./words.ts";

const { t } = i18n;

/** One of the three tasks, as a button that says whether it is the task in hand. */
function TaskButton(props: { task: Task; children: JSX.Element }): JSX.Element {
  const { state, send } = useStage();
  return (
    <button
      id={props.task}
      type="button"
      aria-current={state.task === props.task ? "page" : undefined}
      data-testid={testId({ type: "task.choose", task: props.task })}
      onClick={() => void send({ type: "task.choose", task: props.task })}
    >
      {props.children}
    </button>
  );
}

export function Frame(props: { children: JSX.Element }): JSX.Element {
  const { state } = useStage();
  return (
    <>
      <a
        id="skip"
        class="skip"
        href="#heading"
        data-testid="goto.heading"
        // A plain link to the heading would write a new address and read as leaving the page.
        onClick={(event) => {
          event.preventDefault();
          document.getElementById("heading")?.focus();
        }}
      >
        {t("frame.skip")}
      </a>
      <header>
        <div class="mast wrap">
          <div class="identity">
            <Shield />
            {/* The product is called the same in every language. */}
            SafeVote
          </div>
          <nav id="tasks" aria-label={t("nav.label")}>
            <TaskButton task="vote">{t("nav.vote")}</TaskButton>
            <TaskButton task="verify">{t("nav.verify")}</TaskButton>
          </nav>
          <span id="badge" class="badge">
            {t("frame.badge")}
          </span>
        </div>
      </header>
      <main>
        <div class="layout wrap">
          <div id="intro" hidden={state.screen !== "home"}>
            <div id="intro-words">
              <Intro />
            </div>
            <Envelope />
          </div>
          <div id="panel">
            <section
              id="desk"
              aria-labelledby="heading"
              aria-busy={state.busy ? "true" : undefined}
            >
              {props.children}
            </section>
            {/* An output is announced as a status. It is laid out as the block a paragraph is. */}
            <output id="progress" class="block" aria-live="polite">
              {progressWords(state.progress)}
            </output>
          </div>
        </div>
        <section
          id="guide"
          hidden={state.screen !== "home" && state.screen !== "open"}
          aria-labelledby="why"
        >
          <Guide />
        </section>
      </main>
      <footer class="wrap">
        <p id="practice">{t("frame.practice")}</p>
        <div id="links">
          <TaskButton task="enroll">{t("nav.enroll")}</TaskButton>
          <a
            id="organizer"
            hidden={state.organizer === null}
            href={state.organizer?.site}
            target="_blank"
            rel="noreferrer noopener"
            data-testid="link.organizer"
          >
            {t("frame.organize")}
          </a>
        </div>
      </footer>
    </>
  );
}
