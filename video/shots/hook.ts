// Shot 1. The question. A marked ballot drops into a box and is gone, and the film asks what
// the voter cannot answer: was it counted?
import { ballot, put, shield, text } from "../art/kit.ts";
import { palette } from "../art/palette.ts";
import { inOut } from "../engine/ease.ts";
import type { Draw } from "../engine/stage.ts";

const middle = 1470;

// The box is drawn over the ballot, so the ballot goes out of sight as it passes the slot.
const box =
  `<rect x="${middle - 230}" y="716" width="460" height="420" rx="10" fill="${palette.hill}" stroke="${palette.sage}" stroke-width="4"/>` +
  `<rect x="${middle - 256}" y="686" width="512" height="44" rx="10" fill="${palette.panel}" stroke="${palette.sage}" stroke-width="4"/>` +
  `<path d="M${middle - 170} 708h340" stroke="${palette.abyss}" stroke-width="10" stroke-linecap="round"/>`;

export const hook: Draw = ({ m, layer, art, say, cue }) => {
  layer(
    art(
      put("paper", middle, 400, ballot("paper"), 1.2) +
        box +
        put(
          "query",
          middle,
          900,
          text("?", 0, 78, 230, "gold", { anchor: "middle", font: "serif" }),
        ),
    ) +
      `<div class="words"><p class="heading" data-p="you">${say("you")}</p>` +
      `<h1 class="display" data-p="ask">${say("ask")}</h1>` +
      `<div class="lockup" data-p="name">` +
      `<svg viewBox="-22 -22 44 44" aria-hidden="true">${shield(40)}</svg>` +
      `<span>${say("name")}</span></div>` +
      `<p class="note" data-p="note">${say("note")}</p></div>`,
  );

  // The voter marks the ballot and casts it.
  // The ballot, the box and the first words are there from the first frame, which is the
  // picture a link to the film is shown with.
  m.stroke("paper.first", 0.3, 0.25).stroke("paper.second", 0.55, 0.25);
  m.to("paper", { y: 540 }, cue("cast"), 0.9, inOut);

  m.appear("ask", cue("ask")).pop("query", cue("ask") + 0.5, 0.6);
  m.appear("name", cue("name")).appear("note", cue("name") + 0.35, 0.5, 14);
};
