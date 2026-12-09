// What several shots share: the column of words beside a drawing.
import type { Take } from "../engine/stage.ts";

/**
 * The column of words on the left: the storyboard's `kicker`, `heading` and `lede`. A step
 * from 1 to 7 adds the rail that shows how far through "How it works" the film is.
 */
export function column({ say }: Take, step = 0): string {
  const dots = [1, 2, 3, 4, 5, 6, 7]
    .map((dot) => `<i class="${dot < step ? "done" : dot === step ? "now" : ""}"></i>`)
    .join("");
  return (
    `<div class="column"><p class="kicker" data-p="kicker">${say("kicker")}</p>` +
    `<h1 class="heading" data-p="heading">${say("heading")}</h1>` +
    `<p class="lede" data-p="lede">${say("lede")}</p>` +
    (step === 0 ? "" : `<div class="rail" data-p="rail">${dots}</div>`) +
    `</div>`
  );
}

/** Brings the column in at the start of a shot. */
export function enter({ m }: Take, step = 0): void {
  m.appear("kicker", 0.15).appear("heading", 0.3).appear("lede", 0.6);
  if (step > 0) m.appear("rail", 0.85);
}
