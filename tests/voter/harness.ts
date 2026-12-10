/* How a test runs the voter session: a made-up world, a session in it, and a watch on every
   state the session emits. A case sends intents and then compares states and recorded calls. */
import assert from "node:assert/strict";
import type { Ports } from "../../remote/client/logic/ports.ts";
import { createSession } from "../../remote/client/logic/session.ts";
import { faults } from "../../remote/client/logic/shape.ts";
import type { Intent, On, Screen, State } from "../../remote/client/logic/state.ts";
import type { Session } from "../../ui/session.ts";
import { cedar, secrets, World, type Logged, type Voter, type WorldOptions } from "./fakes.ts";

/**
 * Everything a value holds, as one text: its fields however deep, the words and the cause of an
 * error, a number of any size. A planted value that is anywhere in the value is in the text.
 */
export function everything(value: unknown, seen: WeakSet<object> = new WeakSet()): string {
  if (typeof value === "bigint") return value.toString();
  if (typeof value !== "object" || value === null) return String(value);
  if (seen.has(value)) return "";
  seen.add(value);
  const parts: string[] = [];
  if (value instanceof Map || value instanceof Set)
    for (const item of value) parts.push(everything(item, seen));
  for (const name of Reflect.ownKeys(value)) {
    const part: unknown = Reflect.get(value, name);
    parts.push(String(name), everything(part, seen));
  }
  return parts.join(" ");
}
/** The planted values that a state or a line of the log holds, by name. */
export const leaks = (value: unknown): string[] => {
  const whole = everything(value);
  return Object.entries(secrets)
    .filter(([, planted]) => whole.includes(planted))
    .map(([name]) => name);
};

function frozen(value: unknown): void {
  if (typeof value !== "object" || value === null || Object.isFrozen(value)) return;
  Object.freeze(value);
  for (const part of Object.values(value)) frozen(part);
}
const is = <Name extends Screen>(state: State, screen: Name): state is On<Name> =>
  state.screen === screen;

/** One session in a world of its own, with every state it emitted. */
export interface Run {
  readonly world: World;
  readonly session: Session<State, Intent>;
  /** Every state the session emitted, in order. */
  readonly states: State[];
  /** What was wrong with a state or with the order of two. A sound session leaves it empty. */
  readonly violations: string[];
  /** Sends one intent and waits until the session and the history have come to rest. */
  readonly send: (intent: Intent) => Promise<State>;
  /** Waits for something that was started, and then until everything has come to rest. */
  readonly rest: (pending: Promise<unknown>) => Promise<State>;
  /** The person goes back or forward in the history of the tab. */
  readonly travel: (delta: number) => Promise<State>;
  /** The person types an address that links another election, or none. */
  readonly visit: (linked: string | null) => Promise<State>;
  readonly state: () => State;
  /** The state, which must be of this screen. */
  readonly on: <Name extends Screen>(screen: Name) => On<Name>;
  /** The lines of the log that no earlier call returned. A test takes the ones it expects. */
  readonly logged: () => Logged[];
  /** Fails unless every state was sound and the log holds nothing planted. */
  readonly sound: () => void;
  /** Fails if the log holds a line that the test did not take. */
  readonly quiet: () => void;
}

/**
 * A session in this world, watched. It is given the ports of the world unless a case has others
 * for it, such as ports that fail.
 */
export function watch(world: World, ports: Ports = world.ports): Run {
  const session = createSession(ports);
  const states: State[] = [];
  const violations: string[] = [];
  let last = session.state();
  const examine = (next: State, before: State | null): void => {
    const where = `visit ${next.visit} ${next.screen}`;
    for (const fault of faults(next)) violations.push(`${where}: ${fault}`);
    try {
      // A state is plain data: what comes back from JSON is the same state.
      assert.deepEqual(JSON.parse(JSON.stringify(next)), next);
    } catch {
      violations.push(`${where}: it does not survive JSON`);
    }
    for (const planted of leaks(next)) violations.push(`${where}: it holds the planted ${planted}`);
    if (before === null) return;
    if (next.visit !== before.visit && next.visit !== before.visit + 1)
      violations.push(`${where}: the visit went from ${before.visit} to ${next.visit}`);
    if (next.attention.turn < before.attention.turn)
      violations.push(`${where}: the turn of attention went down`);
    if (
      next.visit === before.visit &&
      (next.screen !== before.screen || next.task !== before.task || next.step !== before.step)
    )
      violations.push(`${where}: another screen was shown under the same visit`);
  };
  examine(last, null);
  session.subscribe((next) => {
    // A listener that throws would be the session's to report, so this one only writes down.
    states.push(next);
    if (next.visit !== last.visit) world.calls.push({ name: `show ${next.screen}`, detail: null });
    examine(next, last);
    // A state that was handed out is never changed afterwards.
    frozen(next);
    last = next;
  });
  world.moved = () => session.send({ type: "history.moved" });
  const sound = (): void => {
    assert.deepEqual(violations, [], "a state was not sound");
    for (const line of world.logs)
      assert.deepEqual(leaks(line.cause), [], "the log holds a planted value");
    assert.equal(session.state(), last, "the state is not the one last emitted");
  };
  const rested = async (pending: Promise<unknown>): Promise<State> => {
    // A send never rejects, so a rejection here fails the case.
    await pending;
    await world.settled();
    sound();
    return session.state();
  };
  return {
    world,
    session,
    states,
    violations,
    send: (intent) => rested(session.send(intent)),
    rest: rested,
    travel: (delta) => rested(world.travel(delta)),
    visit: (linked) => rested(world.visit(linked)),
    state: () => session.state(),
    on(screen) {
      const now = session.state();
      if (!is(now, screen))
        assert.fail(`expected the ${screen} screen, and it is ${JSON.stringify(now)}`);
      return now;
    },
    logged: () => world.logged(),
    sound,
    quiet() {
      assert.deepEqual(
        world.logged().map((line) => `${line.kind}: ${everything(line.cause)}`),
        [],
        "the log holds lines the case did not expect",
      );
    },
  };
}

/** What a case is given to work with. */
export interface Bench {
  /** A session in a world of its own, not yet started. A case can hand it other ports than the world's. */
  readonly open: (options?: WorldOptions, ports?: (world: World) => Ports) => Run;
  /** A session that has started. */
  readonly start: (options?: WorldOptions) => Promise<Run>;
  /** The page is loaded again: a new session in the world of an earlier one, started. */
  readonly again: (earlier: Run) => Promise<Run>;
}
export interface Case {
  readonly name: string;
  readonly run: (bench: Bench) => Promise<void>;
}
export const test = (name: string, run: Case["run"]): Case => ({ name, run });

/**
 * Runs the cases and says how they went. With `--list` it only names them, and with
 * `--only <words>` it runs the cases whose name has the words.
 */
export async function runCases(title: string, cases: readonly Case[]): Promise<void> {
  const args = process.argv.slice(2);
  if (args.includes("--list")) {
    for (const one of cases) console.log(one.name);
    return;
  }
  const only = args.includes("--only") ? args[args.indexOf("--only") + 1] : undefined;
  const chosen = only === undefined ? cases : cases.filter((one) => one.name.includes(only));
  const names = new Set<string>();
  for (const one of cases) {
    assert.ok(!names.has(one.name), `two cases are named ${one.name}`);
    names.add(one.name);
  }
  const began = performance.now();
  let states = 0;
  const failed: string[] = [];
  // A send that never resolves leaves Node with nothing to wait for, and it stops. Say where.
  let running: string | undefined;
  process.once("exit", () => {
    if (running !== undefined) console.error(`NEVER FINISHED ${running}`);
  });
  for (const one of chosen) {
    running = one.name;
    const runs: Run[] = [];
    const open = (options?: WorldOptions, ports?: (world: World) => Ports): Run => {
      const world = new World(options);
      const run = watch(world, ports?.(world));
      runs.push(run);
      return run;
    };
    try {
      await one.run({
        open,
        async start(options) {
          const run = open(options);
          await run.send({ type: "start" });
          return run;
        },
        async again(earlier) {
          await earlier.world.settled();
          earlier.world.reload();
          const run = watch(earlier.world);
          runs.push(run);
          await run.send({ type: "start" });
          return run;
        },
      });
      for (const run of runs) {
        await run.world.settled();
        run.sound();
        run.quiet();
      }
    } catch (cause) {
      failed.push(one.name);
      console.error(`FAILED ${one.name}`);
      console.error(cause);
    }
    for (const run of runs) states += run.states.length;
  }
  running = undefined;
  const took = Math.round(performance.now() - began);
  console.log(
    `${title}: ${chosen.length - failed.length} of ${chosen.length} cases passed, ` +
      `${states} states checked, ${took} ms`,
  );
  if (failed.length > 0) process.exitCode = 1;
}

/* The ways into the screens that many cases start from. */

/** A voter's own link opens the election, and voting is open. */
export async function opened(bench: Bench, options: WorldOptions = {}): Promise<Run> {
  const run = await bench.start({ linked: cedar.pin, ...options });
  run.on("open");
  return run;
}
/** The voter confirmed the election and is asked for the key. */
export async function asked(bench: Bench, options: WorldOptions = {}): Promise<Run> {
  const run = await opened(bench, options);
  await run.send({ type: "election.confirm" });
  run.on("unlock");
  return run;
}
/** Opens the key file of a voter with its passphrase. */
export const unlocking = (voter: Voter): Intent => ({
  type: "key.open",
  file: voter.picked,
  passphrase: voter.passphrase,
});
/** The key is open and the ballot is in front of the voter. */
export async function marking(
  bench: Bench,
  options: WorldOptions = {},
): Promise<{ readonly run: Run; readonly voter: Voter }> {
  const run = await asked(bench, options);
  const voter = run.world.voter();
  await run.send(unlocking(voter));
  run.on("mark");
  return { run, voter };
}
/** Marks one choice in each contest. */
export async function mark(run: Run, choices: readonly number[] = [1, 0]): Promise<void> {
  for (const [contest, choice] of choices.entries())
    await run.send({ type: "ballot.mark", contest, choice });
}
/** The ballot is marked, sealed and shown for review. */
export async function reviewing(
  bench: Bench,
  options: WorldOptions = {},
  choices: readonly number[] = [1, 0],
): Promise<{ readonly run: Run; readonly voter: Voter }> {
  const there = await marking(bench, options);
  await mark(there.run, choices);
  await there.run.send({ type: "ballot.review" });
  there.run.on("review");
  return there;
}
/** The ballot was sent and its receipt is shown. */
export async function received(
  bench: Bench,
  options: WorldOptions = {},
): Promise<{ readonly run: Run; readonly voter: Voter }> {
  const there = await reviewing(bench, options);
  await there.run.send({ type: "ballot.cast" });
  there.run.on("receipt");
  return there;
}
