// Shot 3. The baseline. A paper envelope travels from a mailbox to the election office past
// three things that can happen to it, and arrives without an answer to "was it counted?".
import { cross, mail, person, put, text, tick } from "../art/kit.ts";
import { palette } from "../art/palette.ts";
import { back, inOut, linear } from "../engine/ease.ts";
import type { Draw } from "../engine/stage.ts";

const road = 800;
const stops = [480, 860, 1240] as const;
const office = 1690;

const card = (inner: string): string =>
  `<rect x="-110" y="-85" width="220" height="170" rx="24" fill="${palette.panel}" stroke="${palette.moss}" stroke-width="3"/>` +
  `<path d="M0 85v${road - 500 - 85 - 125}" stroke="${palette.moss}" stroke-width="3" stroke-dasharray="3 9" stroke-linecap="round"/>` +
  `<g transform="scale(1.3)">${inner}</g>`;

const hands =
  `<g transform="translate(-36 8) scale(.5)">${person("leaf")}</g>` +
  `<g transform="translate(36 8) scale(.5)">${person("sage")}</g>` +
  `<path d="M-12 4h24m-8-8 8 8-8 8" fill="none" stroke="${palette.cream}" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/>`;

const clock =
  `<circle r="44" fill="${palette.abyss}" stroke="${palette.cream}" stroke-width="4"/>` +
  `<path d="M0-36v8M0 28v8M-36 0h8M28 0h8" stroke="${palette.sage}" stroke-width="4" stroke-linecap="round"/>` +
  `<path d="M0 0-14-14" stroke="${palette.cream}" stroke-width="5" stroke-linecap="round"/>` +
  `<path data-p="hand" d="M0 0V-30" stroke="${palette.amber}" stroke-width="5" stroke-linecap="round"/>`;

const signatures =
  `<path d="M-62-22c10-26 18-26 22 0s14 16 22-4 16-20 22 0 10 10 26-6" fill="none" stroke="${palette.cream}" stroke-width="4" stroke-linecap="round"/>` +
  `<path d="M-62 30c14-22 20-8 26 0s10-26 20-22 10 28 22 18 12-10 26-4" fill="none" stroke="${palette.sage}" stroke-width="4" stroke-linecap="round"/>` +
  `<path d="M-70 2h108" stroke="${palette.line}" stroke-width="2"/>`;

const mailbox =
  `<rect x="-7" y="6" width="14" height="56" fill="${palette.moss}"/>` +
  `<path d="M-58 8v-30a30 30 0 0 1 30-30h56a30 30 0 0 1 30 30v30Z" fill="${palette.hill}" stroke="${palette.sage}" stroke-width="3" stroke-linejoin="round"/>` +
  `<path d="M-28-52a30 30 0 0 1 30 30v30" fill="none" stroke="${palette.sage}" stroke-width="3"/>` +
  `<path d="M40-34v-36h24v16h-24" fill="${palette.coral}"/>`;

const building =
  `<path d="M-112-42 0-100 112-42Z" fill="${palette.hill}" stroke="${palette.sage}" stroke-width="3" stroke-linejoin="round"/>` +
  `<rect x="-102" y="-42" width="204" height="16" fill="${palette.hill}" stroke="${palette.sage}" stroke-width="3"/>` +
  [-88, -42, 20, 66]
    .map(
      (x) =>
        `<rect x="${x}" y="-26" width="22" height="86" fill="${palette.panel}" stroke="${palette.sage}" stroke-width="3"/>`,
    )
    .join("") +
  `<rect x="-13" y="6" width="26" height="54" rx="3" fill="${palette.abyss}"/>` +
  `<rect x="-116" y="60" width="232" height="22" rx="3" fill="${palette.hill}" stroke="${palette.sage}" stroke-width="3"/>`;

export const mailShot: Draw = ({ m, layer, art, say, plain, cue }) => {
  const stations = [
    { name: "hands", x: stops[0], icon: hands, at: cue("hands") },
    { name: "late", x: stops[1], icon: clock, at: cue("late") },
    { name: "match", x: stops[2], icon: signatures, at: cue("match") },
  ];
  layer(
    `<div class="top"><p class="kicker" data-p="kicker">${say("kicker")}</p>` +
      `<h1 class="heading" data-p="heading">${say("heading")}</h1></div>` +
      art(
        // The road is dotted. A mask whose stroke is drawn reveals it from left to right.
        `<mask id="mail-road" maskUnits="userSpaceOnUse" x="0" y="${road - 20}" width="1920" height="40">` +
          `<path data-p="reveal" d="M190 ${road}H${office}" stroke="#fff" stroke-width="30"/></mask>` +
          `<path d="M190 ${road}H${office}" stroke="${palette.sage}" stroke-width="5" stroke-dasharray="2 16" stroke-linecap="round" mask="url(#mail-road)"/>` +
          put("mailbox", 190, road - 80, mailbox, 1.3) +
          put(
            "office",
            office,
            road - 107,
            building + text(plain("office"), 0, 124, 25, "sage", { anchor: "middle" }),
            1.3,
          ) +
          stations.map(({ name, x, icon }) => put(`${name}.card`, x, 500, card(icon))).join("") +
          put("wrong", stops[2] + 100, 425, cross(30)) +
          put("letter", 190, road - 58, mail(), 0.8) +
          put(
            "tracking",
            office - 50,
            545,
            `<rect x="-235" y="-38" width="470" height="76" rx="38" fill="${palette.panel}" stroke="${palette.sage}" stroke-width="3"/>` +
              `<g transform="translate(-195 0)">${tick(21)}</g>` +
              text(plain("tracking"), -160, 11, 31, "mist"),
          ) +
          put(
            "counted",
            office - 60,
            1000,
            text(plain("counted"), 0, 0, 112, "amber", { anchor: "middle", font: "serif" }),
          ),
      ) +
      stations
        .map(
          ({ name, x }) =>
            `<p class="tag" data-p="${name}.label" style="left:${x - 170}px">${say(name)}</p>`,
        )
        .join(""),
  );

  m.appear("kicker", 0.15).appear("heading", 0.3);
  m.appear("mailbox", 0.8).appear("office", 1.0);
  const go = cue("go");
  const [handled, late, match] = [cue("hands"), cue("late"), cue("match")];
  const arrive = cue("arrive");
  m.stroke("reveal", go, arrive - go, linear);

  // The envelope stops under each card in turn, then goes into the office.
  m.set("letter", { opacity: 0, scale: 0.6 });
  m.to("letter", { opacity: 1, scale: 1 }, go - 0.3, 0.4, back);
  m.to("letter", { x: stops[0] - 190 }, go, handled - go - 0.1, inOut);
  m.to("letter", { x: stops[1] - 190 }, handled + 1.0, late - handled - 1.1, inOut);
  m.to("letter", { x: stops[2] - 190 }, match - 1.3, 1.2, inOut);
  m.to("letter", { x: office - 190, scale: 0.4 }, arrive - 1.0, 1.1, inOut);
  m.to("letter", { opacity: 0 }, arrive - 0.15, 0.25);

  for (const { name, at } of stations)
    m.pop(`${name}.card`, at).appear(`${name}.label`, at + 0.15, 0.5, 14);

  // Late, or not at all: the clock runs while the envelope fades and tilts, then recovers.
  m.to("hand", { rotate: 720 }, late, match - late, linear);
  m.to("letter", { rotate: -9, opacity: 0.35 }, late + 0.9, 0.7, inOut);
  m.to("letter", { rotate: 0, opacity: 1 }, match - 1.7, 0.4, inOut);

  m.pop("wrong", match + 0.9);
  m.pop("tracking", arrive + 0.4);
  const counted = cue("counted");
  m.pop("counted", counted, 0.7);
  m.to("counted", { scale: 1.07 }, counted + 1.3, 0.5, inOut);
  m.to("counted", { scale: 1 }, counted + 1.8, 0.5, inOut);
};
