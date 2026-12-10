/* The seam between what an interface does and what draws it.

   The logic of an interface is a session. It holds the state a person can see and takes intents,
   which say what the person asked for. A view draws the state and sends intents. Both are plain
   data, so one view can be replaced by another, a state can be kept as a sample and an intent can
   be written down in a test. docs/interfaces.md has the rules. */

/** The logic of one interface, as its host and its views see it. */
export interface Session<State, Intent> {
  /** The state now. */
  readonly state: () => State;
  /**
   * Takes one intent. The promise resolves with the state once everything the intent set off has
   * finished, or once the session has put a question to the person, whose answer is an intent of
   * its own. It never rejects, because a failure is a state the person has to be shown.
   */
  readonly send: (intent: Intent) => Promise<State>;
  /** Calls the listener with every later state. Returns the function that stops it. */
  readonly subscribe: (listener: (state: State) => void) => () => void;
}

/**
 * A file the person picked. The host keeps the file and hands out this reference, which an intent
 * can carry. The logic reads the file through its host by the reference.
 */
export interface Picked {
  readonly id: string;
  readonly name: string;
  readonly size: number;
}
