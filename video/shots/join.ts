// Shot 14. The invitation: clone it, run a whole election on a laptop, pick a place to start.
import { pane, put, text } from "../art/kit.ts";
import type { Draw } from "../engine/stage.ts";
import { column, enter } from "./parts.ts";

const width = 1000;
const height = 380;

// One line of the terminal: a prompt, then a command that types itself.
const line = (name: string, y: number): string =>
  text("$", 36, y, 29, "sage", { font: "mono", name: `${name}.prompt` }) +
  text("", 72, y, 29, "cream", { font: "mono", weight: 600, name });

export const join: Draw = (take) => {
  const { m, layer, art, say, plain, cue } = take;
  const work = [1, 2, 3, 4, 5, 6];
  const inside =
    line("clone", 72) +
    line("run", 132) +
    text(plain("note1"), 72, 214, 26, "sage", { font: "mono", name: "note" }) +
    text(plain("note2"), 72, 256, 26, "sage", { font: "mono", name: "note" });
  layer(
    column(take) +
      art(put("window", 1355, 360, pane("window", plain("window"), width, height, inside))) +
      `<div class="work"><p class="kicker" data-p="where">${say("where")}</p><ul class="pillars">` +
      work.map((item) => `<li data-p="work">${say(`work${item}`)}</li>`).join("") +
      `</ul></div>`,
  );
  enter(take);

  m.appear("window", cue("window") - 0.3, 0.7, 40);
  for (const name of ["clone", "run"]) {
    m.appear(`${name}.prompt`, cue(name) - 0.3, 0.3, 0);
    m.type(name, plain(name), cue(name), name === "clone" ? 1.8 : 1.1);
  }
  m.appear("note", cue("run") + 1.6, 0.5, 0);
  m.appear("where", cue("work") - 0.2, 0.5, 14);
  m.all("work").forEach((item, index) => m.appear(item, cue("work") + index * 0.3, 0.5, 18));
};
