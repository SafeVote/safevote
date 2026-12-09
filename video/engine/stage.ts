// The film as one element that can show any second. The stage stacks a backdrop that never
// cuts, one layer for each shot, the small SafeVote mark and a curtain for the last
// moments. The film opens on its first picture, with no fade, so that a preview shows it. `seek` shows the right layer and asks its motion for the frame.
import { patterns, safe, shield } from "../art/kit.ts";
import { palette } from "../art/palette.ts";
import { clamp } from "./ease.ts";
import type { Film, Shot } from "./film.ts";
import { Motion } from "./motion.ts";
import { lengthOf, place, type Placed } from "./schedule.ts";

/** What a shot's drawing is given to work with. */
export type Take = {
  /** The shot's entry in the storyboard. */
  readonly shot: Shot;
  /** Declares the shot's movements. */
  readonly m: Motion;
  /** Fills the shot's layer with markup. Call it once, before declaring movements. */
  readonly layer: (markup: string) => void;
  /** Wraps drawing markup in a full-frame SVG. */
  readonly art: (markup: string) => string;
  /** A word from the storyboard for HTML, with `*stars*` turned into an accent. */
  readonly say: (key: string) => string;
  /** A word from the storyboard as plain text, for a label inside a drawing. */
  readonly plain: (key: string) => string;
  /** The second of the shot at which a cue from the storyboard happens. */
  readonly cue: (name: string) => number;
};

/** Draws one shot: fills its layer and declares its movements. */
export type Draw = (take: Take) => void;

type Mounted = Placed & { readonly root: HTMLElement; readonly motion: Motion };

const fadeIn = 0.5;
const fadeOut = 0.45;

function take(shot: Shot, root: HTMLElement, film: Film): Take {
  const word = (key: string): string => {
    const found = shot.words[key];
    if (found === undefined) throw Error(`Shot ${shot.id} has no word named ${key}`);
    return found;
  };
  return {
    shot,
    m: new Motion(root),
    layer: (markup) => {
      root.innerHTML = markup;
    },
    art: (markup) =>
      `<svg class="art" viewBox="0 0 ${film.width} ${film.height}" aria-hidden="true">${markup}</svg>`,
    say: (key) => safe(word(key)).replace(/\*([^*]+)\*/g, "<em>$1</em>"),
    plain: (key) => word(key).replaceAll("*", ""),
    cue: (name) => {
      const found = shot.cues[name];
      if (found === undefined) throw Error(`Shot ${shot.id} has no cue named ${name}`);
      return found;
    },
  };
}

const ring = (radius: number, dash: string): string =>
  `<circle r="${radius}" fill="none" stroke="${palette.line}" stroke-width="2.6"${dash}/>`;

/** The whole film, ready to show any second of itself. */
export class Stage {
  /** The frame. It is `film.width` by `film.height` pixels and is scaled by whoever shows it. */
  readonly element: HTMLElement;
  /** The length of the film in seconds. */
  readonly seconds: number;
  /** Every shot with its start and end. */
  readonly shots: readonly Placed[];
  private readonly mounted: Mounted[] = [];
  private readonly rings: SVGElement;
  private readonly mark: HTMLElement;
  private readonly curtain: HTMLElement;

  constructor(film: Film, draws: Readonly<Record<string, Draw>>) {
    this.seconds = lengthOf(film);
    this.shots = place(film);
    this.element = document.createElement("div");
    this.element.className = "stage";
    this.element.style.width = `${film.width}px`;
    this.element.style.height = `${film.height}px`;
    for (const [name, value] of Object.entries(palette))
      this.element.style.setProperty(`--${name}`, value);

    this.element.innerHTML =
      `<svg class="defs" width="0" height="0" aria-hidden="true"><defs>${patterns}</defs></svg>` +
      `<svg class="backdrop" viewBox="0 0 ${film.width} ${film.height}" aria-hidden="true">` +
      `<g transform="translate(${film.width * 0.77} ${film.height / 2})"><g class="rings">` +
      ring(420, "") +
      ring(468, ` stroke-dasharray="4 15" stroke-linecap="round"`) +
      ring(517, "") +
      ring(563, "") +
      `</g></g></svg>` +
      `<div class="mark"><svg viewBox="-22 -22 44 44" aria-hidden="true">${shield(40)}</svg>SafeVote</div>` +
      `<div class="curtain"></div>`;
    const rings = this.element.querySelector(".rings");
    const mark = this.element.querySelector(".mark");
    const curtain = this.element.querySelector(".curtain");
    if (
      !(rings instanceof SVGElement) ||
      !(mark instanceof HTMLElement) ||
      !(curtain instanceof HTMLElement)
    )
      throw Error("The stage did not build");
    this.rings = rings;
    this.mark = mark;
    this.curtain = curtain;

    for (const placed of this.shots) {
      const draw = draws[placed.shot.id];
      if (draw === undefined) throw Error(`No drawing for shot ${placed.shot.id} in video/shots/`);
      const root = document.createElement("section");
      root.className = "shot";
      root.id = placed.shot.id;
      this.element.insertBefore(root, this.mark);
      const given = take(placed.shot, root, film);
      draw(given);
      this.mounted.push({ ...placed, root, motion: given.m });
    }
    this.seek(0);
  }

  /** Shows the frame at `time` seconds into the film. */
  seek(time: number): void {
    const now = Math.min(Math.max(time, 0), this.seconds);
    let marked = 0;
    for (const { shot, index, start, end, root, motion } of this.mounted) {
      const last = index === this.mounted.length - 1;
      const on = now >= start && (now < end || last);
      root.style.display = on ? "" : "none";
      if (!on) continue;
      const local = now - start;
      const arriving = index === 0 ? 1 : clamp(local / fadeIn);
      const leaving = last ? 1 : clamp((end - now) / fadeOut);
      root.style.opacity = String(Math.min(arriving, leaving));
      motion.seek(local);
      const before = this.mounted[index - 1]?.shot.mark ?? false;
      const after = this.mounted[index + 1]?.shot.mark ?? false;
      marked = shot.mark ? Math.min(before ? 1 : arriving, after ? 1 : leaving) : 0;
    }
    this.mark.style.opacity = String(marked * 0.92);
    this.rings.style.transform = `rotate(${(now * 1.5).toFixed(3)}deg)`;
    this.curtain.style.opacity = String(clamp((now - (this.seconds - 0.9)) / 0.9));
  }
}
