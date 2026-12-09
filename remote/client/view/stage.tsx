// What every part of the voter view works with: the state on screen, the way to send an intent and
// the way to hand a picked file to the host.
import { createContext, useContext, type JSX } from "solid-js";
import type { Picked } from "../../../ui/session.ts";
import type { Send, State } from "../logic/state.ts";

/**
 * Hands a file the voter picked to the host. The host keeps the file, and the logic reads it
 * through a port under the id that comes back. A web view needs this beside `send`, because the
 * browser gives a picked file to the page and to nothing else.
 */
export type Pick = (file: File) => Picked;

export interface Stage {
  /** The state on screen. Reading a part of it follows that part as it changes. */
  readonly state: State;
  readonly send: Send;
  readonly pick: Pick;
}

const Context = createContext<Stage>();

export function Staged(props: { stage: Stage; children: JSX.Element }): JSX.Element {
  return <Context.Provider value={props.stage}>{props.children}</Context.Provider>;
}

export function useStage(): Stage {
  const stage = useContext(Context);
  if (!stage) throw Error("missing-stage");
  return stage;
}
