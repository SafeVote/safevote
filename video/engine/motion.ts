// The animation of one shot. A shot declares every movement up front, then `seek` paints the
// frame for any second. Nothing depends on a clock or on the frame before, so the preview can
// scrub and the renderer can ask for frames in any order and get the same picture.
import { back, clamp, type Ease, inOut, into, linear, out } from "./ease.ts";
import { Track } from "./track.ts";

/**
 * What can be animated. `x` and `y` are pixels of the 1920 by 1080 frame, `rotate` is degrees
 * and `draw` is how much of a stroked path is drawn, from 0 to 1.
 */
export type Prop = "opacity" | "x" | "y" | "scale" | "scaleX" | "scaleY" | "rotate" | "draw";
/** Values for some of the animated properties. */
export type Props = { readonly [P in Prop]?: number };
/** An element of a shot. */
export type Part = HTMLElement | SVGElement;
/** A part, several parts, or the `data-p` name that one or more parts carry. */
export type Target = string | Part | readonly Part[];

const resting: Record<Prop, number> = {
  opacity: 1,
  x: 0,
  y: 0,
  scale: 1,
  scaleX: 1,
  scaleY: 1,
  rotate: 0,
  draw: 1,
};
const every: readonly Prop[] = ["opacity", "x", "y", "scale", "scaleX", "scaleY", "rotate", "draw"];
const placing: readonly Prop[] = ["x", "y", "scale", "scaleX", "scaleY", "rotate"];
const props = (values: Props): [Prop, number][] => {
  const found: [Prop, number][] = [];
  for (const prop of every) {
    const value = values[prop];
    if (value !== undefined) found.push([prop, value]);
  }
  return found;
};
const isPart = (element: Element): element is Part =>
  element instanceof HTMLElement || element instanceof SVGElement;
const round = (value: number): number => Math.round(value * 1000) / 1000;

type Call = { at: number; seconds: number; ease: Ease; paint: (progress: number) => void };

/** Every movement of one shot. Times are seconds from the start of the shot. */
export class Motion {
  /** The layer that holds the shot. */
  readonly root: HTMLElement;
  private readonly tracks = new Map<Part, Map<Prop, Track>>();
  private readonly calls: Call[] = [];

  constructor(root: HTMLElement) {
    this.root = root;
  }

  /** Every part named `name` with `data-p`. */
  all(name: string): Part[] {
    const found = [...this.root.querySelectorAll(`[data-p="${name}"]`)].filter(isPart);
    if (found.length === 0) throw Error(`No part named ${name} in shot ${this.root.id}`);
    return found;
  }

  /** The one part named `name`. */
  one(name: string): Part {
    const [first, second] = this.all(name);
    if (first === undefined || second !== undefined)
      throw Error(`Expected one part named ${name} in shot ${this.root.id}`);
    return first;
  }

  private parts(target: Target): readonly Part[] {
    if (typeof target === "string") return this.all(target);
    return target instanceof Element ? [target] : target;
  }

  private track(part: Part, prop: Prop): Track {
    let mine = this.tracks.get(part);
    if (mine === undefined) this.tracks.set(part, (mine = new Map<Prop, Track>()));
    let track = mine.get(prop);
    if (track === undefined) {
      mine.set(prop, (track = new Track(resting[prop])));
      if (prop === "draw") {
        part.setAttribute("pathLength", "1");
        part.style.strokeDasharray = "1";
      }
    }
    return track;
  }

  /** The values a part holds before its first move. */
  set(target: Target, values: Props): this {
    for (const part of this.parts(target))
      for (const [prop, value] of props(values)) this.track(part, prop).hold(value);
    return this;
  }

  /** Moves a part from wherever it is at `at` to `values`, over `seconds`. */
  to(target: Target, values: Props, at: number, seconds = 0.6, ease: Ease = out): this {
    for (const part of this.parts(target))
      for (const [prop, value] of props(values))
        this.track(part, prop).move(at, seconds, value, ease);
    return this;
  }

  /**
   * Calls `paint` on every frame with progress from 0 before `at` to 1 after `at + seconds`.
   * For what is not a number on an element: text that types itself, a counter, a colour.
   */
  run(at: number, seconds: number, paint: (progress: number) => void, ease: Ease = linear): this {
    this.calls.push({ at, seconds, ease, paint });
    return this;
  }

  /** Fades a hidden part in while it rises `rise` pixels into place. */
  appear(target: Target, at: number, seconds = 0.6, rise = 26): this {
    return this.set(target, { opacity: 0, y: rise }).to(target, { opacity: 1, y: 0 }, at, seconds);
  }

  /** Fades a part out. */
  vanish(target: Target, at: number, seconds = 0.4): this {
    return this.to(target, { opacity: 0 }, at, seconds, into);
  }

  /** Stamps a hidden part in with a small overshoot. */
  pop(target: Target, at: number, seconds = 0.5): this {
    return this.set(target, { opacity: 0, scale: 0.5 })
      .to(target, { opacity: 1 }, at, seconds * 0.4)
      .to(target, { scale: 1 }, at, seconds, back);
  }

  /** Draws a stroked path from its first point to its last. */
  stroke(target: Target, at: number, seconds = 0.6, ease: Ease = inOut): this {
    return this.set(target, { draw: 0 }).to(target, { draw: 1 }, at, seconds, ease);
  }

  /** Types `text` into a part, one character at a time. */
  type(target: Target, text: string, at: number, seconds: number): this {
    const parts = this.parts(target);
    return this.run(at, seconds, (progress) => {
      const shown = text.slice(0, Math.round(progress * text.length));
      for (const part of parts) if (part.textContent !== shown) part.textContent = shown;
    });
  }

  /** Counts a part's text from one whole number to another. */
  count(target: Target, from: number, to: number, at: number, seconds: number): this {
    const parts = this.parts(target);
    return this.run(
      at,
      seconds,
      (progress) => {
        const shown = Math.round(from + (to - from) * progress).toLocaleString("en-US");
        for (const part of parts) if (part.textContent !== shown) part.textContent = shown;
      },
      out,
    );
  }

  /** Paints the frame at `time` seconds into the shot. */
  seek(time: number): void {
    for (const [part, mine] of this.tracks) {
      const value = (prop: Prop): number => mine.get(prop)?.at(time) ?? resting[prop];
      if (mine.has("opacity")) part.style.opacity = String(round(value("opacity")));
      if (placing.some((prop) => mine.has(prop)))
        part.style.transform =
          `translate(${round(value("x"))}px, ${round(value("y"))}px) rotate(${round(value("rotate"))}deg) ` +
          `scale(${round(value("scale") * value("scaleX"))}, ${round(value("scale") * value("scaleY"))})`;
      if (mine.has("draw")) {
        const drawn = value("draw");
        part.style.strokeDashoffset = String(round(1 - drawn));
        part.style.visibility = drawn < 0.001 ? "hidden" : "visible";
      }
    }
    for (const call of this.calls)
      call.paint(
        call.ease(
          call.seconds <= 0 ? (time >= call.at ? 1 : 0) : clamp((time - call.at) / call.seconds),
        ),
      );
  }
}
