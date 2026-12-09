// Shot 8, step 5 of 7. Sealed ballots are added into one encrypted total. Two of three
// guardians open the totals. No ballot is opened.
import { key, letter, person, put, seal, text, tick } from "../art/kit.ts";
import { palette } from "../art/palette.ts";
import { back, inOut } from "../engine/ease.ts";
import type { Draw } from "../engine/stage.ts";
import { column, enter } from "./parts.ts";

const vault = { x: 1320, y: 545 };
const guardians = [1090, 1320, 1550] as const;
const openers = [0, 2] as const;
const outline = (fill: string): string =>
  `<rect x="-190" y="-105" width="380" height="210" rx="26" fill="${fill}" stroke="${palette.ink}" stroke-width="3"/>`;

export const totals: Draw = (take) => {
  const { m, layer, art, plain, cue } = take;
  const letters = [0, 1, 2, 3, 4]
    .map((index) => put(`letter${index}`, 1060 + index * 130, 250, letter(), 1.3))
    .join("");
  const box =
    outline(palette.envelope) +
    outline("url(#sv-dots)") +
    text("Σ", 0, 44, 130, "ink", { anchor: "middle", font: "serif", weight: 500 }) +
    `<g transform="translate(152 -84)">${seal(30)}</g>`;
  const row = (name: string, y: number): string =>
    text(plain(name), -238, y, 31, "ink", { weight: 650 }) +
    `<rect x="-52" y="${y - 21}" width="168" height="20" rx="10" fill="#e1efe5"/>` +
    `<g transform="translate(-52 ${y - 21})"><rect data-p="${name}Bar" width="168" height="20" rx="10" fill="#0f7358"/></g>` +
    text("0", 240, y, 31, "ink", {
      anchor: "end",
      font: "mono",
      weight: 700,
      name: `${name}Votes`,
    });
  const result =
    `<rect x="-270" y="-88" width="540" height="176" rx="20" fill="${palette.paper}" stroke="${palette.ink}" stroke-width="3"/>` +
    row("first", -18) +
    row("second", 48);
  const people = guardians
    .map(
      (x, index) =>
        put(
          `guardian${index}`,
          x,
          900,
          `<g transform="scale(.62)">${person("leaf")}</g>` +
            text(plain("guardian"), 0, 70, 28, "sage", { anchor: "middle" }),
        ) + put(`share${index}`, x, 790, key("private"), 0.62),
    )
    .join("");
  layer(
    column(take, 5) +
      art(
        people +
          put("vault", vault.x, vault.y, box) +
          text(plain("sum"), vault.x, vault.y - 128, 30, "cream", {
            anchor: "middle",
            weight: 600,
            name: "sum",
          }) +
          `<g data-p="sealed"><g transform="translate(${vault.x - 158} ${vault.y - 138})">${tick(17)}</g>` +
          text(plain("sealed"), vault.x - 130, vault.y - 128, 30, "glow", { weight: 650 }) +
          `</g>` +
          letters +
          put("result", vault.x, 230, result) +
          put(
            "need",
            1712,
            530,
            text(plain("need"), 0, 0, 66, "mint", { anchor: "middle", weight: 750 }) +
              text(plain("needNote"), 0, 44, 27, "mist", { anchor: "middle" }),
          ),
      ),
  );
  enter(take, 5);

  // The sealed ballots go into one encrypted total.
  const add = cue("add");
  m.appear("vault", add - 0.6, 0.6, 30).appear("sum", add - 0.4, 0.5, 10);
  [0, 1, 2, 3, 4].forEach((index) => {
    const name = `letter${index}`;
    const at = add + index * 0.22;
    m.appear(name, 0.2 + index * 0.08, 0.4, 16);
    m.to(
      name,
      { x: vault.x - (1060 + index * 130), y: vault.y - 250, scale: 0.35 },
      at,
      0.8,
      inOut,
    );
    m.to(name, { opacity: 0 }, at + 0.6, 0.2);
    m.to("vault", { scale: 1.05 }, at + 0.7, 0.1).to("vault", { scale: 1 }, at + 0.8, 0.12);
  });

  // Three guardians hold shares of the key. Two bring theirs to the total.
  const arrive = cue("guardians");
  guardians.forEach((_, index) => {
    m.appear(`guardian${index}`, arrive + index * 0.3, 0.5, 20);
    m.pop(`share${index}`, arrive + 0.3 + index * 0.3);
  });
  const open = cue("open");
  openers.forEach((index, order) => {
    const toward = index === 0 ? 110 : -110;
    m.to(`share${index}`, { x: toward, y: -92, rotate: -90 }, open + order * 0.5, 0.8, inOut);
  });
  m.to(
    ["guardian1", "share1"].flatMap((name) => m.all(name)),
    { opacity: 0.35 },
    open + 0.6,
    0.5,
  );
  m.pop("need", open + 0.9, 0.6);
  m.to("vault", { scale: 1.06 }, open + 1.3, 0.2).to("vault", { scale: 1 }, open + 1.5, 0.4, back);

  // Only the totals come out.
  const shown = cue("totals");
  m.set("result", { opacity: 0, y: 150, scale: 0.7 }).to(
    "result",
    { opacity: 1, y: 0, scale: 1 },
    shown,
    0.8,
  );
  const votes = [Number(plain("firstVotes")), Number(plain("secondVotes"))];
  const most = Math.max(...votes);
  ["first", "second"].forEach((name, index) => {
    const mine = votes[index] ?? 0;
    m.count(`${name}Votes`, 0, mine, shown + 0.5, 1.3);
    m.set(`${name}Bar`, { scaleX: 0 }).to(`${name}Bar`, { scaleX: mine / most }, shown + 0.5, 1.3);
  });
  m.vanish("sum", cue("sealed") - 0.3, 0.3);
  m.set("sealed", { opacity: 0 }).to("sealed", { opacity: 1 }, cue("sealed"), 0.4);
};
