// Shot 2. The standard. Five things happen at a polling place, each where people can see it.
import { finger, plate, put, tick } from "../art/kit.ts";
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

// Both observers face the slot. Mirror the profile, but give each a distinct silhouette.
function watcher(side: "left" | "right"): string {
  const left = side === "left";
  const hair = left
    ? `<path d="M-18-11C-43-30-35-78-1-73Q12-72 19-68T36-62Q35-44 7-47Q2-36-5-34C-17-43-20-26-14-24Z"/>`
    : `<circle cx="-30" cy="-57" r="17"/><path d="M-18-9C-46-37-22-84 10-72Q35-64 32-44Q20-45 14-55Q4-41-7-38Q-8-23-18-9Z"/>`;
  return (
    `<g transform="translate(${left ? -51 : 51} -11) scale(${left ? 0.46 : -0.46} .46)" fill="${left ? palette.leaf : palette.sage}" stroke="${palette.abyss}" stroke-linejoin="round" stroke-width="4">` +
    `<path d="M-18 5V-19C-48-63 22-83 27-44L33-29 26-27Q23-9 8-13L9 6Z" fill="${palette.flap}"/>` +
    hair +
    `<circle cx="16" cy="-35" r="3.6" stroke="none" fill="${palette.abyss}"/>` +
    `<path d="M-48 76V51Q-48 8-19 2L9 2Q50 8 55 76Z" fill="${left ? palette.sage : palette.leaf}"/>` +
    `<path d="${left ? "M-19 2 1 28 10 2" : "M-19 2Q-4 32 10 2"}" fill="${palette.flap}"/></g>`
  );
}

// The near edge of the slot hides the paper as it drops through the lid.
const box =
  watcher("left") +
  watcher("right") +
  `<g transform="translate(0 5)">` +
  `<path d="M-41-9-33-21H33L41-9Z" fill="${palette.leaf}" stroke="${palette.abyss}" stroke-width="2" stroke-linejoin="round"/>` +
  `<path d="M-19-15H19" stroke="${palette.abyss}" stroke-width="5" ${line}/>` +
  `<g transform="scale(.85)"><g data-p="slip">` +
  `<rect x="-17" y="-47" width="34" height="38" rx="3" fill="${palette.paper}" stroke="${palette.ink}" stroke-width="2.4"/>` +
  `<path d="M-8-33l5 5 11-11" stroke="${palette.ink}" stroke-width="3.5" ${line}/>` +
  `<path d="M-8-21H8" stroke="${palette.sage}" stroke-width="2.4" ${line}/></g></g>` +
  `<rect x="-36" y="-9" width="72" height="49" rx="6" fill="${palette.hill}" stroke="${palette.sage}" stroke-width="2.6"/>` +
  `<path d="M-34 1H34V6H-34Z" fill="${palette.abyss}" opacity=".5"/>` +
  `<path d="M-30-12.5H30V-7H-30Z" fill="${palette.leaf}"/>` +
  `<rect x="-41" y="-10" width="82" height="11" rx="3" fill="${palette.moss}" stroke="${palette.abyss}" stroke-width="2"/>` +
  `<path d="M-8 15V9a8 8 0 0 1 16 0v6" stroke="${palette.cream}" stroke-width="3.5" ${line}/>` +
  `<rect x="-13" y="12" width="26" height="20" rx="4" fill="${palette.gold}" stroke="${palette.abyss}" stroke-width="2"/>` +
  `<circle cy="20" r="2.6" fill="${palette.abyss}"/><path d="M0 21v5" stroke="${palette.abyss}" stroke-width="2.6" ${line}/></g>`;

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
