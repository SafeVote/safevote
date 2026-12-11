// Shot 5, step 1 of 5. Choices are marked on the phone, sealed and signed there, and sent to
// a service that has no key to open them. One ballot counts per key: the inked finger.
import { envelope, finger, key, machine, phone, put, text, tick } from "../art/kit.ts";
import { palette } from "../art/palette.ts";
import { back, inOut } from "../engine/ease.ts";
import type { Draw } from "../engine/stage.ts";
import { column, enter } from "./parts.ts";

// One choice on the phone's ballot. A named choice can be picked: `<pick>` is its highlight.
function choice(label: string, y: number, pick?: string): string {
  const picked =
    pick === undefined
      ? ""
      : `<g data-p="${pick}"><rect x="-130" y="${y}" width="260" height="62" rx="12" fill="#e9f4ed" stroke="#075f51" stroke-width="3"/>` +
        `<circle cx="-98" cy="${y + 31}" r="14" fill="#075f51"/>` +
        `<path d="M-105 ${y + 31}l5 5 9-10" fill="none" stroke="#fff" stroke-width="3.4" stroke-linecap="round" stroke-linejoin="round"/></g>`;
  return (
    `<rect x="-130" y="${y}" width="260" height="62" rx="12" fill="#fff" stroke="#cedbd3" stroke-width="2"/>` +
    `<circle cx="-98" cy="${y + 31}" r="13" fill="#fff" stroke="#728983" stroke-width="2.4"/>` +
    picked +
    text(label, -70, y + 41, 28, "ink", { weight: 550 })
  );
}

export const sealed: Draw = (take) => {
  const { m, layer, art, plain, cue } = take;
  const caps = (word: string, y: number): string =>
    text(plain(word).toUpperCase(), -128, y, 20, "moss", { weight: 700, spacing: 2 });
  const screen =
    `<g data-p="ui">` +
    text(plain("screen"), -128, -246, 32, "ink", { weight: 700 }) +
    `<path d="M-154 -222h308" stroke="#cedbd3" stroke-width="2"/>` +
    caps("contest", -178) +
    choice(plain("first"), -160, "pick1") +
    choice(plain("second"), -88) +
    caps("measure", 22) +
    choice(plain("yes"), 40) +
    choice(plain("no"), 112, "pick2") +
    `</g>` +
    text(plain("encrypted"), 0, -200, 26, "ink", {
      anchor: "middle",
      weight: 620,
      name: "encrypted",
    }) +
    `<g data-p="sent"><g transform="translate(0 -40)">${tick(34)}</g>` +
    text(plain("sent"), 0, 34, 26, "ink", { anchor: "middle", weight: 620 }) +
    `</g>`;
  const signed =
    `<rect x="-150" y="-44" width="300" height="88" rx="44" fill="${palette.mint}" stroke="${palette.ink}" stroke-width="2.4"/>` +
    `<g transform="translate(-106 0) scale(.42)">${key("private")}</g>` +
    text(plain("signed"), -62, -3, 29, "deep", { weight: 750 }) +
    text(plain("signedNote"), -62, 24, 21, "ink", { weight: 550 });
  const one =
    `<rect x="-262" y="-44" width="524" height="88" rx="44" fill="${palette.panel}" stroke="${palette.sage}" stroke-width="3"/>` +
    `<g transform="translate(-212 0) scale(.62)">${finger("one")}</g>` +
    text(plain("one"), -170, 11, 33, "cream", { weight: 620 });
  const noKey =
    `<circle r="50" fill="${palette.abyss}" stroke="${palette.coral}" stroke-width="4"/>` +
    `<g transform="translate(8 0) scale(.52)">${key("private")}</g>` +
    `<path d="M-34 34 34-34" stroke="${palette.coral}" stroke-width="6" stroke-linecap="round"/>`;
  layer(
    column(take, 1) +
      art(
        put("phone", 1110, 540, phone("sealed-screen", screen), 1.12) +
          put("intake", 1630, 600, machine("intake", plain("intake"), plain("intakeNote"))) +
          put("nokey", 1806, 566, noKey) +
          put("one", 1630, 905, one) +
          put("parcel", 1110, 520, envelope("env") + put("signed", 0, 150, signed)),
      ),
  );
  enter(take, 1);

  m.appear("phone", 0.2, 0.7, 40);
  const mark = cue("mark");
  m.set("pick1", { opacity: 0 }).to("pick1", { opacity: 1 }, mark, 0.25);
  m.set("pick2", { opacity: 0 }).to("pick2", { opacity: 1 }, mark + 0.8, 0.25);

  // The marked ballot folds away and a sealed envelope takes its place.
  const seal = cue("seal");
  m.to("ui", { opacity: 0, scale: 0.55 }, seal, 0.5, inOut);
  m.pop("parcel", seal + 0.25, 0.6);
  m.set("env.down", { scaleY: 0 }).to("env.down", { scaleY: 1 }, seal + 0.6, 0.35);
  m.pop("env.seal", seal + 0.95);
  m.appear("encrypted", seal + 1.2, 0.5, 10);
  m.pop("signed", cue("sign"), 0.6);

  // It leaves the phone for the intake service, which cannot open it.
  const send = cue("send");
  m.appear("intake", send - 0.7);
  m.vanish("encrypted", send - 0.2, 0.3);
  m.to("parcel", { x: 520, y: -250 }, send, 1.4, inOut);
  m.pop("sent", send + 1.0);
  const locked = cue("locked");
  m.pop("nokey", locked);
  m.to("env.seal", { rotate: -14 }, locked + 0.5, 0.12)
    .to("env.seal", { rotate: 12 }, locked + 0.62, 0.14)
    .to("env.seal", { rotate: -7 }, locked + 0.76, 0.14)
    .to("env.seal", { rotate: 0 }, locked + 0.9, 0.3, back);
  m.pop("one", cue("one"), 0.6);
};
