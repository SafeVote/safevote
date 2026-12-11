// Shot 7, step 3 of 5. The sealed ballots are added together into one sealed total. The key
// holders open only that total, and attach a proof that they opened it correctly.
import { envelope, key, padlock, put, text, tick } from "../art/kit.ts";
import { palette } from "../art/palette.ts";
import { inOut } from "../engine/ease.ts";
import type { Draw } from "../engine/stage.ts";
import { column, enter } from "./parts.ts";

const box = { x: 1340, y: 500 };
const ballots = [1010, 1230, 1450, 1670];
const ballotY = 200;
const holders = [-200, 0, 200];
const holderY = 770;

export const sum: Draw = (take) => {
  const { m, layer, art, plain, cue } = take;
  const total =
    `<rect x="-250" y="-130" width="500" height="260" rx="24" fill="${palette.panel}" stroke="${palette.moss}" stroke-width="3"/>` +
    text(plain("total"), -210, -70, 36, "cream", { weight: 700 }) +
    `<g transform="translate(196 -82) scale(1.5)"><g data-p="lock">${padlock("gold", "panel")}</g></g>` +
    text(plain("still"), -210, 30, 30, "sage", { font: "mono", name: "still" }) +
    `<g data-p="totals">` +
    text(plain("first"), -210, 6, 30, "cream", { font: "mono" }) +
    text(plain("second"), -210, 56, 30, "cream", { font: "mono" }) +
    `</g>`;
  layer(
    column(take, 3) +
      art(
        ballots
          .map((x, index) => put(`ballot${index}`, x, ballotY, envelope(`e${index}`), 0.5))
          .join("") +
          put("total", box.x, box.y, total) +
          holders
            .map((x, index) => put(`holder${index}`, box.x + x, holderY, key("private"), 0.7))
            .join("") +
          put(
            "holders",
            box.x,
            holderY + 78,
            text(plain("holders"), 0, 0, 29, "sage", { anchor: "middle", weight: 620 }),
          ) +
          put(
            "proven",
            box.x,
            950,
            `<rect x="-330" y="-44" width="660" height="88" rx="44" fill="${palette.panel}" stroke="${palette.mint}" stroke-width="3"/>` +
              `<g transform="translate(-280 0)">${tick(22)}</g>` +
              text(plain("proven"), -238, 11, 33, "cream", { weight: 620 }),
          ),
      ),
  );
  enter(take, 3);

  // Sealed ballots arrive, then slide together into one sealed total.
  const arrive = cue("ballots");
  const add = cue("add");
  ballots.forEach((x, index) => {
    m.pop(`ballot${index}`, arrive + index * 0.12, 0.5);
    m.to(
      `ballot${index}`,
      { x: box.x - x, y: box.y - ballotY - 40, scale: 0.35, opacity: 0 },
      add + index * 0.14,
      0.8,
      inOut,
    );
  });
  m.appear("total", add - 0.2, 0.6, 30);
  m.set("totals", { opacity: 0 });
  m.appear("still", add + 0.9, 0.4, 10);

  // The key holders open only the total, and prove that they opened it correctly.
  const keys = cue("keys");
  holders.forEach((_, index) => m.pop(`holder${index}`, keys + index * 0.15, 0.5));
  m.appear("holders", keys + 0.4, 0.5, 10);
  const open = cue("open");
  holders.forEach((x, index) =>
    m.to(`holder${index}`, { x: -x * 0.25, y: -92 }, open + index * 0.1, 0.7, inOut),
  );
  m.to("holders", { y: -92 }, open, 0.7, inOut);
  m.vanish("lock", open + 0.7, 0.3);
  m.vanish("still", open + 0.7, 0.3);
  m.to("totals", { opacity: 1 }, open + 1.0, 0.4);
  m.pop("proven", cue("proven"), 0.6);
};
