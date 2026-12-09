/* The voter site as a function of its state. It draws the state and sends intents, and does
   nothing else: no network, no storage, no key. docs/interfaces.md has the rules.

   What the view keeps for itself is what the state does not decide: the text in a field until a
   button sends it, which disclosures are open, and where the page is scrolled. It forgets all of
   it when `visit` changes. */
import { createComputed, createEffect, createMemo, on, Show, type JSX } from "solid-js";
import { createStore, reconcile } from "solid-js/store";
import type { Send, Spot, State } from "../logic/state.ts";
import { Backup } from "./backup.tsx";
import { Check } from "./check.tsx";
import { Closed } from "./closed.tsx";
import { Damaged } from "./damaged.tsx";
import { focusField } from "./desk.tsx";
import { DraftFailed } from "./draft-failed.tsx";
import { Early } from "./early.tsx";
import { Enroll } from "./enroll.tsx";
import { Frame } from "./frame.tsx";
import { Home } from "./home.tsx";
import { Mark } from "./mark.tsx";
import { contestId, fieldIds } from "./names.ts";
import { NoBallot } from "./no-ballot.tsx";
import { OpenFailed } from "./open-failed.tsx";
import { Open } from "./open.tsx";
import { Opening } from "./opening.tsx";
import { Passkey } from "./passkey.tsx";
import { Pending } from "./pending.tsx";
import { Asked } from "./question.tsx";
import { Receipt } from "./receipt.tsx";
import { Result } from "./result.tsx";
import { Review } from "./review.tsx";
import { Saved } from "./saved.tsx";
import { Sending } from "./sending.tsx";
import { Staged, type Pick, type Stage } from "./stage.tsx";
import { Unlock } from "./unlock.tsx";

export type { Pick } from "./stage.tsx";

/** The view of one screen. A screen that is missing here does not compile. */
function Screen(props: { state: State }): JSX.Element {
  // The screen is drawn anew when it changes, so what is read here is the screen for good.
  const state = props.state;
  switch (state.screen) {
    case "home":
      return <Home state={state} />;
    case "opening":
      return <Opening />;
    case "open-failed":
      return <OpenFailed state={state} />;
    case "early":
      return <Early state={state} />;
    case "closed":
      return <Closed state={state} />;
    case "open":
      return <Open state={state} />;
    case "unlock":
      return <Unlock state={state} />;
    case "passkey":
      return <Passkey state={state} />;
    case "mark":
      return <Mark state={state} />;
    case "review":
      return <Review state={state} />;
    case "draft-failed":
      return <DraftFailed state={state} />;
    case "sending":
      return <Sending state={state} />;
    case "saved":
      return <Saved state={state} />;
    case "pending":
      return <Pending state={state} />;
    case "damaged":
      return <Damaged state={state} />;
    case "receipt":
      return <Receipt state={state} />;
    case "no-ballot":
      return <NoBallot state={state} />;
    case "check":
      return <Check state={state} />;
    case "result":
      return <Result state={state} />;
    case "enroll":
      return <Enroll state={state} />;
    case "backup":
      return <Backup state={state} />;
  }
  return state satisfies never;
}

/** The screen in view. It is drawn anew when another is shown, and when the same one is shown afresh. */
function Current(props: { state: State }): JSX.Element {
  const screen = createMemo(
    on(
      () => props.state.visit + " " + props.state.screen,
      () => <Screen state={props.state} />,
    ),
  );
  return <>{screen()}</>;
}

/** Put the keyboard focus, and with it a screen reader, on a place. False when it cannot go there yet. */
function attend(to: Spot): boolean {
  switch (to.part) {
    case "heading": {
      const heading = document.getElementById("heading");
      if (!heading) return false;
      heading.focus({ preventScroll: true });
      window.scrollTo(0, 0);
      return true;
    }
    case "problems":
    case "failure": {
      const target = document.getElementById(to.part === "problems" ? "problems" : "error");
      if (!target) return false;
      target.focus({ preventScroll: true });
      target.scrollIntoView({ block: "center" });
      return true;
    }
    case "field":
      return focusField(fieldIds[to.field]);
    case "contest":
      return focusField(contestId(to.contest));
  }
  return to satisfies never;
}

/**
 * The whole page of the voter site.
 *
 * `state` is the state to draw and `send` takes what the voter asks for. `pick` hands a picked
 * file to the host.
 */
export function Voter(props: { state: State; send: Send; pick: Pick }): JSX.Element {
  // A copy that changes part by part. A new state then redraws only what differs, and a field
  // keeps what the voter typed. The state that was handed over is never written to.
  const [state, setState] = createStore<State>(structuredClone(props.state));
  createComputed(
    on(
      () => props.state,
      (next) => setState(reconcile(structuredClone(next), { merge: true })),
      { defer: true },
    ),
  );
  const stage: Stage = {
    state,
    send: (intent) => props.send(intent),
    pick: (file) => props.pick(file),
  };
  // A button that is locked while it works loses the focus. It gets it back if nothing else took it.
  let pressed: Element | null = null;
  createComputed(
    on(
      () => state.busy,
      (busy) => {
        if (busy) pressed = document.activeElement;
      },
    ),
  );
  let attended: number | undefined;
  createEffect(() => {
    const { turn, to } = state.attention;
    const busy = state.busy;
    // A locked control cannot take the focus, so a call that failed is tried again when it unlocks.
    if (turn !== attended && attend(to)) attended = turn;
    if (busy) return;
    const before = pressed;
    pressed = null;
    if (
      before instanceof HTMLElement &&
      before.isConnected &&
      document.activeElement === document.body
    )
      before.focus({ preventScroll: true });
  });

  return (
    <Staged stage={stage}>
      <Frame>
        <Current state={state} />
      </Frame>
      <Show when={state.question} keyed>
        {(question) => <Asked question={question} />}
      </Show>
    </Staged>
  );
}
