/* The trail of screens a person can go back and forward through.

   A stop is one screen that can be returned to. A stop that says it is gone is passed over, so
   Back never lands on a screen that can no longer be shown. The trail keeps the list and writes
   each stop to the history port, which marks the entry with its place in the list. When the
   person moves, the mark of the entry they reached says where they are. */
import type { Address, History, Log } from "./ports.ts";

export interface Stop {
  /** False once the stop can no longer be shown. */
  readonly alive: () => boolean;
  /** What the address of the entry names. Null keeps the address of the entry before. */
  readonly address: Address | null;
}

export interface TrailOptions<S extends Stop> {
  readonly history: History;
  readonly log: Log;
  /** Asks before the person leaves the current stop for `target`. False keeps them there. */
  readonly mayLeave: (target: S) => Promise<boolean>;
  /** The stop for an entry that this trail did not write: what its address names. */
  readonly stray: () => S;
  /** Shows the screen of a stop the person moved to. It reports its own failures. */
  readonly enter: (stop: S) => Promise<void>;
}

export interface Trail<S extends Stop> {
  readonly current: () => S | undefined;
  /** Start over with one stop, in place of the entry the person is on. */
  readonly reset: (stop: S) => void;
  /** Go on to a new stop. The stops ahead of the current one are dropped. */
  readonly push: (stop: S) => void;
  /** Put a stop in place of the current one. */
  readonly replace: (stop: S) => void;
  /**
   * Go back to the nearest earlier stop that is alive and wanted. Where there is none, `fallback`
   * takes the place of the current stop. Resolves with the stop to show, once the person is there.
   */
  readonly back: (wanted: (stop: S) => boolean, fallback: S) => Promise<S>;
  /** The person moved while nothing else was under way. Asks, then shows where they are. */
  readonly traverse: () => Promise<void>;
  /** The person moved while something was under way. Puts them back on the current stop. */
  readonly undo: () => Promise<void>;
}

export function createTrail<S extends Stop>(options: TrailOptions<S>): Trail<S> {
  const { history, log } = options;
  let stops: S[] = [];
  let at = 0;
  // Starting again makes every entry of the earlier lap a stray.
  let lap = 0;
  // A sandboxed frame or a page opened from disk may refuse history changes.
  let usable = true;
  let asking = false;

  // Resolve an inherited address while the preceding stop is still known.
  // By the time a move is declined, the browser already shows the other address.
  function inherit(stop: S): S {
    const address = stops[at]?.address;
    return stop.address === null && address !== undefined && address !== null
      ? { ...stop, address }
      : stop;
  }
  function replace(stop: S): void {
    const next = inherit(stop);
    stops[at] = next;
    write("replace", next);
  }
  function write(method: "push" | "replace", stop: S): void {
    if (!usable) return;
    try {
      history[method]({ lap, at }, stop.address);
    } catch (cause) {
      log.refusal(cause);
      usable = false;
    }
  }
  /** The position of the entry the person is on, or undefined for a stray. */
  function read(): number | undefined {
    const mark = history.mark();
    return mark !== null && mark.lap === lap && mark.at < stops.length ? mark.at : undefined;
  }
  const alive = (index: number): boolean => stops[index]?.alive() === true;
  /**
   * Where a move that reached `index` should end: a live stop, or nowhere. A move back passes
   * over the stops that are gone, and ends nowhere when every stop on its way is gone.
   */
  function destination(index: number): number | undefined {
    if (index > at) return alive(index) ? index : undefined;
    let to = index;
    while (to >= 0 && !alive(to)) to--;
    return to < 0 ? undefined : to;
  }
  /** Put the person back on the current stop after a move that may not happen. */
  async function restore(reached: number | undefined): Promise<void> {
    if (reached !== undefined) {
      await history.go(at - reached);
      return;
    }
    // Its distance is unknown. Replace the declined address so neither a
    // reload nor Back from an extra entry can open the rejected election.
    const here = stops[at];
    if (!here) return;
    lap++;
    stops = [here];
    at = 0;
    write("replace", here);
  }
  async function arrive(reached: number | undefined): Promise<void> {
    if (reached === undefined) {
      const stop = options.stray();
      lap++;
      stops = [stop];
      at = 0;
      write("replace", stop);
      return options.enter(stop);
    }
    const to = destination(reached);
    const stop = to === undefined ? undefined : stops[to];
    if (to === undefined || !stop) return restore(reached);
    // The stops that are gone are skipped. The move this causes finds `at` already there.
    at = to;
    if (to !== reached) await history.go(to - reached);
    return options.enter(stop);
  }

  return {
    current: () => stops[at],
    reset(stop) {
      lap++;
      stops = [stop];
      at = 0;
      write("replace", stop);
    },
    push(stop) {
      const next = inherit(stop);
      stops = [...stops.slice(0, at + 1), next];
      at++;
      write("push", next);
    },
    replace,
    async back(wanted, fallback) {
      for (let to = at - 1; to >= 0; to--) {
        const stop = stops[to];
        if (!stop || !stop.alive() || !wanted(stop)) continue;
        const from = at;
        // The move this causes finds `at` already there.
        at = to;
        if (usable) await history.go(to - from);
        return stop;
      }
      replace(fallback);
      return fallback;
    },
    async traverse() {
      if (!usable) return;
      const reached = read();
      if (reached === at) return;
      const to = reached === undefined ? undefined : destination(reached);
      const target =
        reached === undefined ? options.stray() : to === undefined ? undefined : stops[to];
      if (!target) return restore(reached);
      asking = true;
      let leave = false;
      try {
        leave = await options.mayLeave(target);
      } finally {
        asking = false;
      }
      // The person may have moved again while being asked.
      const now = read();
      if (now === at) return;
      if (!leave) return restore(now);
      return arrive(now);
    },
    async undo() {
      // A move made while a question about moving waits is looked at once it is answered.
      if (!usable || asking) return;
      const reached = read();
      if (reached === at) return;
      return restore(reached);
    },
  };
}
