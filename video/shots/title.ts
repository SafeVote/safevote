// Shot 3. The turn: the name, the question it asks and the four pillars, beside the
// banner's illustration.
import { banner, put, shield } from "../art/kit.ts";
import { inOut } from "../engine/ease.ts";
import type { Draw } from "../engine/stage.ts";

export const title: Draw = ({ m, layer, art, say, cue, shot }) => {
  const pillars = ["one", "two", "three", "four"];
  layer(
    art(put("hero", 1455, 560, banner, 2.25)) +
      `<div class="column wide"><div class="lockup big">` +
      `<svg data-p="logo" viewBox="-22 -22 44 44" aria-hidden="true">${shield(40)}</svg>` +
      `<span data-p="name">${say("name")}</span></div>` +
      `<h1 class="heading"><span data-p="first">${say("first")}</span><br>` +
      `<em data-p="second">${say("second")}</em></h1>` +
      `<ul class="pillars">${pillars.map((key) => `<li data-p="pillar">${say(key)}</li>`).join("")}</ul></div>`,
  );

  const logo = cue("logo");
  m.pop("logo", logo, 0.6).appear("name", logo + 0.15);
  m.appear("first", cue("first")).appear("second", cue("second"));
  m.all("pillar").forEach((pillar, index) =>
    m.appear(pillar, cue("pillars") + index * 0.28, 0.5, 18),
  );

  // The ballot settles into the envelope, the seal lands and the sparks twinkle.
  m.appear("hero", 0.5, 0.9, 40);
  m.set("banner.ballot", { y: -34 }).to("banner.ballot", { y: 0 }, logo + 0.8, 1.1, inOut);
  m.pop("banner.seal", cue("second"), 0.6);
  const sparks = m.one("banner.sparks");
  m.run(0, shot.seconds, (progress) => {
    sparks.style.opacity = String(0.55 + 0.45 * Math.sin(progress * shot.seconds * 3.2));
  });
};
