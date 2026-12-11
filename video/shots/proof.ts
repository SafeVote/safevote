// Shot 6, step 2 of 5. A proof travels with the sealed ballot. Anyone can check that the
// ballot is valid, and the check shows nothing about the choice.
import { envelope, padlock, pane, put, text, tick } from "../art/kit.ts";
import { palette } from "../art/palette.ts";
import type { Draw } from "../engine/stage.ts";
import { column, enter } from "./parts.ts";

const ballot = { x: 1085, y: 430 };
const checker = { x: 1590, y: 470 };
const width = 520;
const height = 330;

export const proof: Draw = (take) => {
  const { m, layer, art, plain, cue } = take;
  const tag =
    `<rect x="-118" y="-36" width="236" height="72" rx="36" fill="${palette.mint}" stroke="${palette.ink}" stroke-width="2.4"/>` +
    text(plain("tag"), 0, 11, 30, "deep", { anchor: "middle", weight: 750 });
  const inside =
    `<g data-p="rule"><g transform="translate(50 70)">${tick(17)}</g>` +
    text(plain("rule"), 84, 80, 25, "cream", { font: "mono" }) +
    `</g>` +
    `<g data-p="hidden"><g transform="translate(50 140) scale(1.1)">${padlock("sage", "abyss")}</g>` +
    text(plain("hidden"), 84, 152, 25, "sage", { font: "mono" }) +
    `</g>` +
    text(plain("valid"), 34, 232, 30, "mint", { font: "mono", weight: 700, name: "valid" });
  layer(
    column(take, 2) +
      art(
        `<path data-p="feed" d="M${ballot.x + 122} ${ballot.y + 160}C${ballot.x + 230} ${ballot.y + 160} ${checker.x - width / 2 - 110} ${checker.y} ${checker.x - width / 2 - 8} ${checker.y}" fill="none" stroke="${palette.sage}" stroke-width="3.5" stroke-linecap="round"/>` +
          put("ballot", ballot.x, ballot.y, envelope("env") + put("tag", 0, 160, tag)) +
          put(
            "checker",
            checker.x,
            checker.y,
            pane("check", plain("checker"), width, height, inside),
          ) +
          put(
            "nothing",
            1340,
            880,
            `<rect x="-400" y="-44" width="800" height="88" rx="44" fill="${palette.panel}" stroke="${palette.mint}" stroke-width="3"/>` +
              `<g transform="translate(-350 0)">${padlock("mint", "panel")}</g>` +
              text(plain("nothing"), -312, 11, 33, "cream", { weight: 620 }),
          ),
      ),
  );
  enter(take, 2);

  // The sealed ballot, then the proof that travels with it.
  m.pop("ballot", cue("ballot"), 0.6);
  m.pop("tag", cue("proof"), 0.6);

  // Anyone can run the check. It passes, and the choice stays hidden.
  const check = cue("check");
  m.stroke("feed", check, 0.8);
  m.appear("checker", check + 0.3, 0.6, 30);
  m.set("rule", { opacity: 0 }).to("rule", { opacity: 1 }, check + 1.0, 0.4);
  m.appear("valid", cue("valid"), 0.4, 10);
  m.set("hidden", { opacity: 0 }).to("hidden", { opacity: 1 }, cue("hidden"), 0.4);
  m.pop("nothing", cue("hidden") + 0.5, 0.6);
};
