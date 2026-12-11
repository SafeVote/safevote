// Shot 8, step 4 of 5. The public record is one file. Anyone can run the verifier on their
// own copy: here a voter and an observer do, and agree. When one number in the file is
// changed, the verifier rejects it wherever it runs. The rules it counts by are proven.
import { pane, put, sheet, text, tick } from "../art/kit.ts";
import { palette } from "../art/palette.ts";
import type { Draw } from "../engine/stage.ts";
import { column, enter } from "./parts.ts";

const file = { x: 1350, y: 235 };
const panes = [
  { name: "mine", x: 1105 },
  { name: "observer", x: 1595 },
] as const;
const width = 460;
const height = 350;
const paneY = 640;

export const recount: Draw = (take) => {
  const { m, layer, art, plain, cue } = take;
  const inside = (name: string): string =>
    text("", 32, 62, 25, "sage", { font: "mono", name: `${name}.reading` }) +
    `<g data-p="${name}.totals">` +
    text(plain("first"), 32, 124, 28, "cream", { font: "mono" }) +
    text(plain("second"), 32, 168, 28, "cream", { font: "mono" }) +
    `</g>` +
    text(plain("verified"), 32, 244, 30, "mint", {
      font: "mono",
      weight: 700,
      name: `${name}.verified`,
    }) +
    text(plain("rejected"), 32, 244, 32, "coral", {
      font: "mono",
      weight: 700,
      name: `${name}.rejected`,
    }) +
    `<rect data-p="${name}.alarm" x="0" y="-54" width="${width}" height="${height}" rx="18" fill="none" stroke="${palette.coral}" stroke-width="5"/>`;
  layer(
    column(take, 4) +
      art(
        panes
          .map(
            ({ name, x }) =>
              `<path data-p="feed" d="M${file.x} ${file.y + 92}C${file.x} ${file.y + 190} ${x} ${file.y + 170} ${x} ${paneY - height / 2 - 6}" fill="none" stroke="${palette.sage}" stroke-width="3.5" stroke-linecap="round"/>` +
              put(name, x, paneY, pane(name, plain(name), width, height, inside(name))),
          )
          .join("") +
          put("file", file.x, file.y, sheet(), 0.92) +
          put(
            "fileName",
            file.x + 96,
            file.y,
            text(plain("file"), 0, -6, 32, "cream", { font: "mono", weight: 700 }) +
              text(plain("fileNote"), 0, 32, 27, "sage"),
          ) +
          put(
            "changed",
            file.x - 270,
            file.y,
            `<rect x="-172" y="-34" width="344" height="68" rx="34" fill="${palette.coral}"/>` +
              text(plain("changed"), 0, 10, 29, "abyss", { anchor: "middle", weight: 750 }) +
              `<path d="M172 0h34m-12-10 12 10-12 10" fill="none" stroke="${palette.coral}" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/>`,
          ) +
          put(
            "proven",
            file.x,
            930,
            `<rect x="-345" y="-44" width="690" height="88" rx="44" fill="${palette.panel}" stroke="${palette.mint}" stroke-width="3"/>` +
              `<g transform="translate(-296 0)">${tick(22)}</g>` +
              text(plain("proven"), -254, 11, 33, "cream", { weight: 620 }),
          ),
      ),
  );
  enter(take, 4);

  m.pop("file", cue("file"), 0.6).appear("fileName", cue("file") + 0.3, 0.5, 0);
  const copy = cue("copy");
  m.stroke("feed", copy, 0.9);
  const run = cue("run");
  panes.forEach(({ name }, index) => {
    const lag = index * 0.2;
    m.appear(name, copy + 0.3 + lag, 0.6, 30);
    m.type(`${name}.reading`, plain("reading"), run + lag, 0.8);
    m.set(`${name}.totals`, { opacity: 0 }).to(
      `${name}.totals`,
      { opacity: 1 },
      run + 1.1 + lag,
      0.4,
    );
    m.appear(`${name}.verified`, cue("verified") + lag, 0.4, 10);

    // One number changes. The same check now fails on every copy.
    m.to(`${name}.totals`, { opacity: 0.3 }, cue("tamper") + 0.4, 0.4);
    m.to(`${name}.verified`, { opacity: 0 }, cue("tamper") + 0.4, 0.4);
    m.appear(`${name}.rejected`, cue("rejected") + lag, 0.4, 10);
    m.set(`${name}.alarm`, { opacity: 0 }).to(
      `${name}.alarm`,
      { opacity: 1 },
      cue("rejected") + lag,
      0.25,
    );
  });
  m.pop("changed", cue("tamper"), 0.6);
  m.to("file", { rotate: -5 }, cue("tamper") + 0.1, 0.12)
    .to("file", { rotate: 4 }, cue("tamper") + 0.22, 0.12)
    .to("file", { rotate: 0 }, cue("tamper") + 0.34, 0.2);
  m.pop("proven", cue("proven"), 0.6);
};
