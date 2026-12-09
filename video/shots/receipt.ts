// Shot 6, step 3 of 7. The intake service may confirm a ballot only after a separately run
// archive holds an exact copy. Then it prints a signed receipt with no choices on it.
import { letter, machine, put, slip, text, tick } from "../art/kit.ts";
import { palette } from "../art/palette.ts";
import { inOut } from "../engine/ease.ts";
import type { Draw } from "../engine/stage.ts";
import { column, enter } from "./parts.ts";

const intake = 1090;
const archive = 1630;
const shelf = 330;

export const receipt: Draw = (take) => {
  const { m, layer, art, say, plain, cue } = take;
  const wall = (intake + archive) / 2;
  layer(
    column(take, 3) +
      art(
        `<path data-p="wall" d="M${wall} 150V600" stroke="${palette.moss}" stroke-width="3" stroke-dasharray="4 12" stroke-linecap="round"/>` +
          `<path data-p="across" d="M${intake + 80} 160H${archive - 80}" stroke="${palette.sage}" stroke-width="3" stroke-linecap="round"/>` +
          `<path data-p="back" d="M${archive - 160} ${shelf}H${intake + 172}m16-14-18 14 18 14" fill="none" stroke="${palette.mint}" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/>` +
          put(
            "receipt",
            intake,
            800,
            slip(plain("receipt"), [plain("position"), plain("tracker"), plain("signature")]),
            1.12,
          ) +
          put("intake", intake, shelf, machine("intake", plain("intake"), plain("intakeNote"))) +
          put(
            "archive",
            archive,
            shelf,
            machine("archive", plain("archive"), plain("archiveNote")),
          ) +
          put("copy", intake, 160, letter(), 1.5) +
          put("ballot", intake, 160, letter(), 1.5) +
          put(
            "stored",
            archive,
            610,
            `<g transform="translate(-150 -10)">${tick(20)}</g>` +
              text(plain("copy"), -116, 1, 32, "glow", { weight: 650 }),
          ),
      ) +
      `<p class="aside" data-p="none">${say("none")}</p>`,
  );
  enter(take, 3);

  m.appear("intake", 0.3).appear("archive", 0.5).appear("wall", 0.5, 0.6, 0);
  const arrive = cue("arrive");
  m.set("ballot", { opacity: 0, x: -230, y: -40 }).to(
    "ballot",
    { opacity: 1, x: 0, y: 0 },
    arrive,
    0.9,
  );

  // A copy crosses to the archive, which confirms it. Only then does the receipt print.
  const copy = cue("copy");
  m.stroke("across", copy, 1.1);
  m.set("copy", { opacity: 0 }).to("copy", { opacity: 1 }, copy, 0.2);
  m.to("copy", { x: archive - intake }, copy, 1.2, inOut);
  const confirm = cue("confirm");
  m.pop("stored", confirm);
  m.set("archive.light", { scale: 1 })
    .to("archive.light", { scale: 2.2 }, confirm, 0.25)
    .to("archive.light", { scale: 1 }, confirm + 0.25, 0.4);
  m.stroke("back", confirm + 0.7, 0.8);

  const print = cue("print");
  m.set("receipt", { opacity: 0, y: -110 }).to("receipt", { opacity: 1 }, print, 0.4);
  m.to("receipt", { y: 0 }, print, 1.1, inOut);
  m.appear("none", cue("none"));
};
