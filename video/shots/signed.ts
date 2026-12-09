// Shot 5, step 2 of 7. A voting key is made on the phone and signs the ballot. Its public
// half joins a voter list of keys without names, which is then reviewed and locked.
import { envelope, key, padlock, phone, put, text, tick } from "../art/kit.ts";
import { palette } from "../art/palette.ts";
import { inOut } from "../engine/ease.ts";
import type { Draw } from "../engine/stage.ts";
import { column, enter } from "./parts.ts";

const others = ["7c1e…04ab", "b2f0…91d7", "", "e41a…6c3f", "05d9…f8e2"];
const mine = "9f3a…c21e";
const rowY = (index: number): number => -106 + index * 74;

export const signed: Draw = (take) => {
  const { m, layer, art, plain, cue } = take;
  const screen =
    text(plain("key"), 0, -236, 30, "ink", { anchor: "middle", weight: 700 }) +
    put("key", 0, -140, key("private"), 1.7) +
    text(plain("keyNote"), 0, -60, 23, "ink", { anchor: "middle", weight: 550, name: "keyNote" }) +
    put("env", 0, 100, envelope("e"), 0.72) +
    `<path data-p="signature" d="M-78 218c12-34 22-34 28-2s14 18 24-6 18-24 26 0 12 14 26-4 14-8 30-2" fill="none" stroke="${palette.ink}" stroke-width="5" stroke-linecap="round"/>` +
    `<g data-p="signedTag"><g transform="translate(-52 268)">${tick(15)}</g>` +
    text(plain("signed"), -28, 277, 25, "ink", { weight: 700 }) +
    `</g>`;
  const rows = others
    .map((label, index) => {
      const y = rowY(index);
      const base = `<rect x="-172" y="${y}" width="344" height="60" rx="12" fill="${palette.abyss}"${label === "" ? ` stroke="${palette.moss}" stroke-width="2" stroke-dasharray="5 6"` : ""}/>`;
      const filled = (words: string): string =>
        `<g transform="translate(-128 ${y + 30}) scale(.42)">${key("public")}</g>` +
        text(words, -84, y + 39, 25, "mist", { font: "mono" });
      return label === ""
        ? base +
            `<g data-p="mine"><rect x="-172" y="${y}" width="344" height="60" rx="12" fill="${palette.hill}" stroke="${palette.mint}" stroke-width="3"/>${filled(mine)}</g>`
        : base + filled(label);
    })
    .join("");
  const list =
    `<rect x="-205" y="-250" width="410" height="570" rx="24" fill="${palette.panel}" stroke="${palette.moss}" stroke-width="3"/>` +
    text(plain("list"), -172, -186, 38, "cream", { weight: 700 }) +
    text(plain("listNote"), -172, -146, 25, "sage") +
    rows;
  const lock =
    `<rect x="-190" y="-36" width="380" height="72" rx="36" fill="${palette.gold}" stroke="${palette.ink}" stroke-width="2.6"/>` +
    `<g transform="translate(-146 -2)">${padlock()}</g>` +
    text(plain("locked"), -112, 10, 29, "ink", { weight: 750 });
  layer(
    column(take, 2) +
      art(
        put("phone", 1070, 540, phone("signed-screen", screen), 1.1) +
          put("list", 1590, 450, list) +
          put("lock", 1590, 790, lock) +
          put("fly", 1070, 386, key("public"), 1.87) +
          put(
            "one",
            1590,
            915,
            `<g transform="translate(-232 -10)">${tick(20)}</g>` +
              text(plain("one"), -196, 2, 36, "cream", { weight: 620 }),
          ),
      ),
  );
  enter(take, 2);

  m.appear("phone", 0.2, 0.7, 40).appear("list", 0.6, 0.7, 40);
  m.set("mine", { opacity: 0 });
  m.pop("key", cue("key"), 0.7).appear("keyNote", cue("key") + 0.5, 0.5, 8);

  const sign = cue("sign");
  m.appear("env", sign - 0.4, 0.5, 20);
  m.stroke("signature", sign, 0.9).appear("signedTag", sign + 0.9, 0.4, 10);

  // The outline of the key travels to the list. The key itself stays on the phone.
  const land = { x: 1590 - 128 - 1070, y: 450 + rowY(2) + 30 - 386 };
  const sent = cue("public");
  m.set("fly", { opacity: 0 }).to("fly", { opacity: 1 }, sent, 0.3);
  m.to("fly", { ...land, scale: 0.42 / 1.87 }, sent + 0.5, 1.3, inOut);
  m.to("mine", { opacity: 1 }, sent + 1.7, 0.3).to("fly", { opacity: 0 }, sent + 1.8, 0.2);

  m.pop("lock", cue("lock"), 0.6);
  m.appear("one", cue("one"));
};
