// Shot 8. What we will know, then the end card.
import { shield, tick } from "../art/kit.ts";
import type { Draw } from "../engine/stage.ts";

export const outro: Draw = ({ m, layer, say, cue }) => {
  const known = [1, 2, 3];
  layer(
    `<div class="known" data-p="known"><p class="lead" data-p="lead">${say("lead")}</p>` +
      known
        .map(
          (item) =>
            `<div class="know"><svg data-p="tick${item}" viewBox="-28 -28 56 56" aria-hidden="true">${tick(26)}</svg>` +
            `<div><h1 class="heading" data-p="know${item}">${say(`know${item}`)}</h1>` +
            `<p class="lede" data-p="note${item}">${say(`note${item}`)}</p></div></div>`,
        )
        .join("") +
      `</div>` +
      `<div class="centre card"><div class="lockup big" data-p="lockup">` +
      `<svg viewBox="-22 -22 44 44" aria-hidden="true">${shield(40)}</svg><span>${say("name")}</span></div>` +
      `<h1 class="display" data-p="close">${say("close")}</h1>` +
      `<p class="call"><span class="button" data-p="call">${say("call")}</span>` +
      `<span class="code" data-p="site">${say("site")}</span>` +
      `<span class="code" data-p="address">${say("address")}</span></p></div>` +
      `<p class="small" data-p="small">${say("small")}</p>`,
  );

  m.appear("lead", cue("lead"));
  for (const item of known) {
    const at = cue(`know${item}`);
    m.pop(`tick${item}`, at)
      .appear(`know${item}`, at + 0.1)
      .appear(`note${item}`, at + 0.45, 0.5, 14);
  }

  const card = cue("card");
  m.to("known", { opacity: 0, y: -30 }, card - 0.6, 0.5);
  m.pop("lockup", card, 0.7).appear("close", card + 0.6, 0.8, 34);
  m.pop("call", cue("call"), 0.6).appear("site", cue("call") + 0.4, 0.6, 0);
  m.appear("address", cue("call") + 0.55, 0.6, 0);
  m.appear("small", cue("call") + 1.0, 0.8, 0);
};
