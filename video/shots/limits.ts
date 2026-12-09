// Shot 13. Four open problems, stated plainly.
import { palette } from "../art/palette.ts";
import type { Draw } from "../engine/stage.ts";

const stroke = `fill="none" stroke="${palette.amber}" stroke-width="5" stroke-linecap="round" stroke-linejoin="round"`;
const icons = [
  // A phone with a warning.
  `<rect x="-26" y="-44" width="52" height="88" rx="10" ${stroke}/><path d="M0-20V4" ${stroke}/><circle cy="20" r="3.5" fill="${palette.amber}"/>`,
  // Someone standing over someone else.
  `<circle cx="-20" cy="-4" r="11" ${stroke}/><path d="M-42 40a22 22 0 0 1 44 0" ${stroke}/>` +
    `<circle cx="20" cy="-22" r="15" ${stroke}/><path d="M10 40a30 30 0 0 1 36-30" ${stroke}/>`,
  // A key with a question mark.
  `<circle cx="-24" cy="14" r="15" ${stroke}/><path d="M-9 14h50m-14 0v14m14-14v10" ${stroke}/>` +
    `<path d="M12-30a10 10 0 1 1 15 9q-5 3-5 8" ${stroke}/><circle cx="22" cy="-3" r="3.5" fill="${palette.amber}"/>`,
  // A magnifying glass.
  `<circle cx="-8" cy="-8" r="26" ${stroke}/><path d="M12 12l28 28" ${stroke}/>`,
];

export const limits: Draw = ({ m, layer, say, cue }) => {
  const cards = [1, 2, 3, 4];
  layer(
    `<div class="top"><p class="kicker" data-p="kicker">${say("kicker")}</p>` +
      `<h1 class="heading" data-p="heading">${say("heading")}</h1></div>` +
      `<div class="cards">` +
      cards
        .map(
          (card, index) =>
            `<div class="card" data-p="card${card}"><svg viewBox="-50 -50 100 100" aria-hidden="true">${icons[index] ?? ""}</svg>` +
            `<h2>${say(`card${card}`)}</h2><p>${say(`note${card}`)}</p></div>`,
        )
        .join("") +
      `</div><p class="foot" data-p="foot">${say("foot")}</p>`,
  );

  m.appear("kicker", 0.15).appear("heading", 0.3);
  for (const card of cards) m.appear(`card${card}`, cue(`card${card}`), 0.6, 40);
  m.appear("foot", cue("foot"));
};
