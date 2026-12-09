// Shot 11. The counting rules are proven in Lean 4. Five of the theorems tick off, then the
// command that replays every proof.
import { pane, put, safe, text, tick } from "../art/kit.ts";
import { palette } from "../art/palette.ts";
import type { Draw } from "../engine/stage.ts";
import { column, enter } from "./parts.ts";

const width = 980;
const height = 690;
const rowY = (index: number): number => 76 + index * 100;

export const proven: Draw = (take) => {
  const { m, layer, art, plain, cue } = take;
  const theorems = [1, 2, 3, 4, 5]
    .map((number, index) => {
      const y = rowY(index);
      return (
        `<g data-p="theorem">` +
        `<text class="t-mono" x="36" y="${y}" font-size="30" font-weight="600" fill="${palette.cream}">` +
        `<tspan fill="${palette.amber}">theorem</tspan> ${safe(plain(`theorem${number}`))}</text>` +
        text(`-- ${plain(`means${number}`)}`, 36, y + 38, 24, "sage", { font: "mono" }) +
        `</g>` +
        put(`proved${number}`, width - 56, y + 8, tick(21))
      );
    })
    .join("");
  const foot = rowY(5) + 26;
  const inside =
    theorems +
    `<path d="M0 ${foot - 52}h${width}" stroke="${palette.line}" stroke-width="2"/>` +
    text("$", 36, foot, 28, "sage", { font: "mono", name: "prompt" }) +
    text("", 70, foot, 28, "cream", { font: "mono", weight: 600, name: "command" }) +
    text(plain("rules"), width - 36, foot, 23, "mint", {
      font: "mono",
      anchor: "end",
      name: "rules",
    });
  layer(
    column(take) +
      art(put("window", 1350, 545, pane("window", plain("window"), width, height, inside))),
  );
  enter(take);

  m.appear("window", cue("code") - 0.4, 0.7, 40);
  m.all("theorem").forEach((theorem, index) =>
    m.appear(theorem, cue("code") + index * 0.16, 0.45, 12),
  );
  [1, 2, 3, 4, 5].forEach((number, index) => m.pop(`proved${number}`, cue("checks") + index * 0.6));
  const command = cue("command");
  m.appear("prompt", command - 0.3, 0.3, 0);
  m.type("command", plain("command"), command, 0.7);
  m.appear("rules", command + 1.1, 0.5, 0);
};
