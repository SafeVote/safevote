// Browser history for screens that live in memory. Each forward step adds a
// history entry, so Back, a swipe or a phone’s back key returns to the screen
// before it. The page itself is never reloaded, and nothing a screen holds is
// written to the entry: it carries only its position in this list.

/** One place the reader can return to. */
export type Stop = {
  /** Shows the screen again from the state it belongs to. */
  readonly enter: () => void | Promise<void>;
  /** False once that state is gone, such as a ballot that has been sent. */
  readonly alive: () => boolean;
  /** The address for this entry, relative to the page. Omit to keep the current one. */
  readonly url?: string | undefined;
};

export type Trail<S extends Stop> = {
  /** Where the reader is. */
  current: () => S | undefined;
  /** Start again from this stop in the current history entry. */
  reset: (stop: S) => void;
  /** A forward step that Back returns from. */
  push: (stop: S) => void;
  /** The same step in a new state. Back skips the screen this replaces. */
  replace: (stop: S) => void;
  /**
   * Return to the nearest earlier stop that `wanted` accepts, as Back would.
   * Without one, `fallback` takes the place of the current stop.
   */
  back: (wanted: (stop: S) => boolean, fallback: S) => void;
};

export type TrailOptions<S extends Stop> = {
  /** Asked before Back or Forward leaves the current stop. False keeps the reader here. */
  mayLeave: (target: S) => Promise<boolean>;
  /** The stop for an entry this page did not write: a reload, or an address the reader typed. */
  stray: () => S;
  /** True while an action runs. A traversal is then undone, not queued. */
  busy: () => boolean;
};

/** What a history entry holds: which page load, which lap of it, and the position. */
type Mark = { sv: string; lap: number; at: number };
const isMark = (value: unknown): value is Mark =>
  typeof value === "object" &&
  value !== null &&
  "sv" in value &&
  typeof value.sv === "string" &&
  "lap" in value &&
  typeof value.lap === "number" &&
  "at" in value &&
  typeof value.at === "number";

export function createTrail<S extends Stop>(options: TrailOptions<S>): Trail<S> {
  // Entries written by an earlier load of the page outlive it. The token tells them apart.
  const token = String(Date.now()) + "." + String(Math.random());
  let stops: S[] = [];
  let at = 0;
  // Starting again makes every entry of the earlier lap a stray.
  let lap = 0;
  // A sandboxed frame or a page opened from disk may refuse history changes.
  let usable = true;
  let asking = false;
  // The stop an in-app Back is travelling to. It was already allowed.
  let expected: number | undefined;

  // Resolve an inherited address while the preceding stop is still known.
  // By the time a move is declined, the browser already shows the other address.
  function inherit(stop: S): S {
    const url = stops[at]?.url;
    return stop.url === undefined && url !== undefined ? { ...stop, url } : stop;
  }
  function replace(stop: S): void {
    const next = inherit(stop);
    stops[at] = next;
    write("replaceState", next);
  }
  function write(method: "pushState" | "replaceState", stop: S): void {
    if (!usable) return;
    const mark: Mark = { sv: token, lap, at };
    try {
      history[method](mark, "", stop.url);
    } catch (cause) {
      console.warn(cause);
      usable = false;
    }
  }
  /** The position of the entry the browser is on, or undefined for a stray. */
  function read(): number | undefined {
    const mark: unknown = history.state;
    return isMark(mark) && mark.sv === token && mark.lap === lap && mark.at < stops.length
      ? mark.at
      : undefined;
  }
  const alive = (index: number): boolean => stops[index]?.alive() === true;
  /** Where a traversal that reached `index` should end: an earlier live stop, or nowhere. */
  function destination(index: number): number | undefined {
    if (index > at) return alive(index) ? index : undefined;
    let to = index;
    // The first stop can itself be a ballot, for example after a declined link.
    while (to >= 0 && !alive(to)) to--;
    return to < 0 ? undefined : to;
  }
  /** Put the reader back on the current stop after a traversal that may not happen. */
  function restore(reached: number | undefined): void {
    if (reached !== undefined) {
      history.go(at - reached);
      return;
    }
    // Its distance is unknown. Replace the declined address so neither a
    // reload nor Back from an extra entry can open the rejected election.
    const here = stops[at];
    if (!here) return;
    lap++;
    stops = [here];
    at = 0;
    write("replaceState", here);
  }
  async function show(stop: S): Promise<void> {
    try {
      await stop.enter();
    } catch (cause) {
      // A stop shows its own failures. Anything that escapes is a defect.
      console.error(cause);
    }
  }
  async function arrive(reached: number | undefined): Promise<void> {
    if (reached === undefined) {
      const stop = options.stray();
      lap++;
      stops = [stop];
      at = 0;
      write("replaceState", stop);
      return show(stop);
    }
    const to = destination(reached);
    const stop = to === undefined ? undefined : stops[to];
    if (to === undefined || !stop) return restore(reached);
    // Skip the stops that are gone. The traversal this causes finds `at` already there.
    if (to !== reached) history.go(to - reached);
    at = to;
    return show(stop);
  }
  async function traverse(): Promise<void> {
    if (!usable || asking) return;
    const reached = read();
    if (reached === at) return;
    if (reached !== undefined && reached === expected) {
      expected = undefined;
      return arrive(reached);
    }
    expected = undefined;
    if (options.busy()) return restore(reached);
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
    // The reader may have moved again while being asked.
    const now = read();
    if (now === at) return;
    if (!leave) return restore(now);
    return arrive(now);
  }
  // One traversal can raise both events. Handle it once, after both have fired.
  let scheduled = false;
  function schedule(): void {
    if (scheduled) return;
    scheduled = true;
    setTimeout(() => {
      scheduled = false;
      void traverse();
    }, 0);
  }
  addEventListener("popstate", schedule);
  // A typed address or an opened link that differs only after the # arrives here.
  addEventListener("hashchange", schedule);

  return {
    current: () => stops[at],
    reset(stop) {
      lap++;
      stops = [stop];
      at = 0;
      write("replaceState", stop);
    },
    push(stop) {
      const next = inherit(stop);
      stops = [...stops.slice(0, at + 1), next];
      at++;
      write("pushState", next);
    },
    replace,
    back(wanted, fallback) {
      for (let to = at - 1; to >= 0; to--) {
        const stop = stops[to];
        if (!stop || !stop.alive() || !wanted(stop)) continue;
        if (usable) {
          expected = to;
          history.go(to - at);
        } else {
          at = to;
          void show(stop);
        }
        return;
      }
      replace(fallback);
      void show(fallback);
    },
  };
}
