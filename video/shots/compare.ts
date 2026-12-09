// Shot 12. A ballot in the mail and SafeVote, side by side, one row at a time.
import { mail, shield, tick } from "../art/kit.ts";
import type { Draw } from "../engine/stage.ts";

export const compare: Draw = ({ m, layer, say, cue }) => {
  const rows = [1, 2, 3, 4, 5];
  layer(
    `<div class="table"><div class="row head">` +
      `<h1 class="heading" data-p="kicker">${say("kicker")}</h1>` +
      `<p data-p="mail"><svg viewBox="-125 -80 250 160" aria-hidden="true">${mail()}</svg>${say("mail")}</p>` +
      `<p data-p="safevote"><svg viewBox="-22 -22 44 44" aria-hidden="true">${shield(40)}</svg>${say("safevote")}</p></div>` +
      rows
        .map(
          (row) =>
            `<div class="row"><p class="topic" data-p="row${row}">${say(`row${row}`)}</p>` +
            `<p class="was" data-p="mail${row}">${say(`mail${row}`)}</p>` +
            `<p class="now" data-p="safe${row}"><svg viewBox="-28 -28 56 56" aria-hidden="true">${tick(26)}</svg>` +
            `<span>${say(`safe${row}`)}</span></p></div>`,
        )
        .join("") +
      `</div>`,
  );

  const head = cue("head");
  m.appear("kicker", head - 0.3)
    .appear("mail", head + 0.2)
    .appear("safevote", head + 0.5);
  for (const row of rows) {
    const at = cue(`row${row}`);
    m.appear(`row${row}`, at, 0.5, 16).appear(`mail${row}`, at + 0.15, 0.5, 16);
    m.set(`safe${row}`, { opacity: 0, x: -30 }).to(
      `safe${row}`,
      { opacity: 1, x: 0 },
      cue(`safe${row}`),
      0.6,
    );
  }
};
