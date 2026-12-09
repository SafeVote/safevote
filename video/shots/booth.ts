// Shot 2. The standard. Five things happen at a polling place, each where people can see it.
import { finger, padlock, person, plate, put, tick } from "../art/kit.ts";
import { palette } from "../art/palette.ts";
import { inOut } from "../engine/ease.ts";
import type { Draw } from "../engine/stage.ts";

const row = 500;
const line = `fill="none" stroke-linecap="round" stroke-linejoin="round"`;

// The voter roll: a list with one name ticked off.
const roll =
  `<rect x="-36" y="-46" width="72" height="92" rx="8" fill="${palette.paper}" stroke="${palette.ink}" stroke-width="3"/>` +
  `<path d="M-22-24h44m-44 18h44m-44 18h44m-44 18h28" stroke="${palette.ink}" stroke-width="4" opacity=".45" ${line}/>` +
  `<g transform="translate(30 28)"><g data-p="checked">${tick(17)}</g></g>`;

// A booth with its curtain drawn and someone behind it.
const alone =
  `<path d="M-12 28v24M12 28v24" stroke="${palette.cream}" stroke-width="6" ${line}/>` +
  `<path d="M-50 52V-42a8 8 0 0 1 8-8h84a8 8 0 0 1 8 8V52" stroke="${palette.sage}" stroke-width="4" ${line}/>` +
  `<path d="M-42-42h84v66q-10.5 9-21 0t-21 0-21 0-21 0Z" fill="${palette.moss}" stroke="${palette.sage}" stroke-width="3" stroke-linejoin="round"/>` +
  `<path d="M-21-40v58M0-40v58M21-40v58" stroke="${palette.hill}" stroke-width="3" ${line}/>`;

// A locked ballot box with a ballot going in, and someone standing on either side to watch.
const watcher = (x: number, tone: "leaf" | "sage"): string =>
  `<g transform="translate(${x} 24) scale(.32)">${person(tone)}</g>`;
const box =
  watcher(-61, "leaf") +
  watcher(61, "sage") +
  `<g transform="translate(0 4) scale(.85)">` +
  `<g data-p="slip"><rect x="-15" y="-50" width="30" height="38" rx="3" fill="${palette.paper}" stroke="${palette.ink}" stroke-width="2.4"/>` +
  `<path d="M-8-38h16m-16 10h10" stroke="${palette.ink}" stroke-width="2.4" opacity=".55" ${line}/></g>` +
  `<rect x="-46" y="-2" width="92" height="52" rx="6" fill="${palette.hill}" stroke="${palette.sage}" stroke-width="3"/>` +
  `<rect x="-52" y="-14" width="104" height="16" rx="5" fill="${palette.panel}" stroke="${palette.sage}" stroke-width="3"/>` +
  `<path d="M-20-6h40" stroke="${palette.abyss}" stroke-width="5" ${line}/>` +
  `<g transform="translate(0 24) scale(.62)">${padlock("ink", "gold")}</g>` +
  `</g>`;

// Five tally marks under a moon: the count, that night.
const count =
  [-34, -18, -2, 14]
    .map(
      (x) =>
        `<path data-p="tally" d="M${x}-14v58" stroke="${palette.cream}" stroke-width="5.5" ${line}/>`,
    )
    .join("") +
  `<path data-p="tally" d="M-44 34 24-4" stroke="${palette.mint}" stroke-width="5.5" ${line}/>` +
  `<path d="M34-50a17 17 0 1 0 16 25 14 14 0 0 1-16-25Z" fill="${palette.gold}"/>`;

export const booth: Draw = ({ m, layer, art, say, cue }) => {
  const icons = [
    ["roll", roll],
    ["alone", alone],
    ["box", box],
    ["ink", finger("finger")],
    ["count", count],
  ] as const;
  const stations = icons.map(([name, icon], index) => ({
    name,
    icon,
    x: 240 + index * 360,
    at: cue(name),
  }));
  layer(
    `<div class="top"><p class="kicker" data-p="kicker">${say("kicker")}</p>` +
      `<h1 class="heading" data-p="heading">${say("heading")}</h1></div>` +
      art(
        stations.map(({ name, x, icon }) => put(`${name}.card`, x, row, plate(icon), 1.4)).join(""),
      ) +
      stations
        .map(
          ({ name, x }) =>
            `<p class="tag" data-p="${name}.label" style="left:${x - 170}px">${say(name)}</p>`,
        )
        .join("") +
      `<p class="moral" data-p="foot">${say("foot")}</p>`,
  );

  m.appear("kicker", 0.15).appear("heading", 0.3);
  for (const { name, at } of stations)
    m.pop(`${name}.card`, at).appear(`${name}.label`, at + 0.15, 0.5, 14);

  m.pop("checked", cue("roll") + 0.5);

  // The ballot drops through the slot.
  const drop = cue("box") + 0.6;
  m.set("slip", { y: -8 }).to("slip", { y: 34 }, drop, 0.7, inOut);
  m.to("slip", { opacity: 0 }, drop + 0.45, 0.25);

  // The fingertip is dipped, and the tally is drawn mark by mark.
  m.set("finger.ink", { opacity: 0 }).to("finger.ink", { opacity: 1 }, cue("ink") + 0.6, 0.4);
  m.all("tally").forEach((mark, index) => m.stroke(mark, cue("count") + 0.4 + index * 0.2, 0.25));

  m.appear("foot", cue("foot"));
};
