// The film's reusable drawings, as SVG markup. Each is drawn around its own centre, so that a
// part scales and turns about its middle. Coordinates are pixels of the 1920 by 1080 frame.
//
// `put` gives a drawing a place, a size and a name. The name goes on a group between the place
// and the size, so the motion engine moves the part in pixels of the frame whatever its size,
// and moving it never disturbs where it was put. A part named inside a scaled drawing, such
// as an envelope's seal, moves in that drawing's own units.
import { type Colour, palette } from "./palette.ts";

/** Makes text safe to place in markup. */
export const safe = (words: string): string =>
  words.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");

/** Places `inner` with its centre at (x, y) and names it `name` for the motion engine. */
export const put = (name: string, x: number, y: number, inner: string, scale = 1): string =>
  `<g transform="translate(${x} ${y})"><g data-p="${name}"><g transform="scale(${scale})">${inner}</g></g></g>`;

/** Names a group without moving it. */
export const group = (name: string, inner: string): string => `<g data-p="${name}">${inner}</g>`;

/** How a line of drawn text is set. */
export type Lettering = {
  readonly anchor?: "start" | "middle" | "end";
  readonly weight?: number;
  readonly font?: "sans" | "serif" | "mono";
  readonly name?: string;
  readonly spacing?: number;
};

/** One line of text inside a drawing. Longer, wrapping text belongs in the shot's HTML. */
export function text(
  words: string,
  x: number,
  y: number,
  size: number,
  fill: Colour = "cream",
  { anchor = "start", weight = 500, font = "sans", name, spacing = 0 }: Lettering = {},
): string {
  const part = name === undefined ? "" : ` data-p="${name}"`;
  return (
    `<text${part} class="t-${font}" x="${x}" y="${y}" font-size="${size}" font-weight="${weight}" ` +
    `text-anchor="${anchor}" letter-spacing="${spacing}" fill="${palette[fill]}">${safe(words)}</text>`
  );
}

/** The patterns every drawing shares. The stage holds one copy for the whole film. */
export const patterns: string =
  `<pattern id="sv-dots" width="6" height="6" patternUnits="userSpaceOnUse">` +
  `<circle cx="2" cy="2" r=".9" fill="${palette.moss}"/></pattern>` +
  `<pattern id="sv-lines" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(40)">` +
  `<path d="M0 0v6" stroke="#254d46" stroke-width="1.3"/></pattern>` +
  `<pattern id="sv-grid" width="28" height="28" patternUnits="userSpaceOnUse">` +
  `<circle cx="2" cy="2" r="1.4" fill="${palette.line}"/></pattern>`;

/** The SafeVote shield, `size` pixels tall. */
export function shield(size: number): string {
  const k = size / 40;
  return (
    `<g transform="scale(${k}) translate(-19 -20)">` +
    `<path d="M2 7 19 1l17 6v13c0 8-8 14-17 19C10 34 2 28 2 20Z" fill="${palette.mint}"/>` +
    `<path d="m10 18 6 6 12-13" fill="none" stroke="${palette.deep}" stroke-width="3.7" stroke-linecap="round" stroke-linejoin="round"/>` +
    `</g>`
  );
}

/** A padlock about 30 wide, for seals and locked things. */
export function padlock(stroke: Colour = "ink", fill: Colour = "paper"): string {
  return (
    `<path d="M-10 -3v-8a10 10 0 0 1 20 0v8" fill="none" stroke="${palette[stroke]}" stroke-width="3.6"/>` +
    `<rect x="-15" y="-6" width="30" height="23" rx="3.5" fill="${palette[fill]}" stroke="${palette[stroke]}" stroke-width="2.4"/>` +
    `<circle cx="0" cy="3" r="2.4" fill="${palette[stroke]}"/>` +
    `<path d="M0 4v6" stroke="${palette[stroke]}" stroke-width="2.6" stroke-linecap="round"/>`
  );
}

/** The gold seal with a padlock that closes a SafeVote envelope. */
export function seal(radius = 34): string {
  return (
    `<circle r="${radius}" fill="${palette.gold}" stroke="${palette.ink}" stroke-width="2.4"/>` +
    `<circle r="${radius - 5.5}" fill="none" stroke="${palette.ink}" stroke-width="1.4" stroke-dasharray="2 3"/>` +
    `<g transform="scale(${radius / 34})">${padlock("ink", "paper")}</g>`
  );
}

/** A tick in a mint disc. */
export function tick(radius = 26): string {
  const k = radius / 26;
  return (
    `<circle r="${radius}" fill="${palette.mint}"/>` +
    `<path d="M${-11 * k} ${1 * k}l${8 * k} ${8 * k} ${15 * k} ${-17 * k}" fill="none" stroke="${palette.deep}" ` +
    `stroke-width="${5 * k}" stroke-linecap="round" stroke-linejoin="round"/>`
  );
}

/** A cross in a coral disc. */
export function cross(radius = 26): string {
  const k = radius / 26;
  return (
    `<circle r="${radius}" fill="${palette.coral}"/>` +
    `<path d="M${-9 * k} ${-9 * k}l${18 * k} ${18 * k}m0 ${-18 * k}l${-18 * k} ${18 * k}" fill="none" stroke="${palette.abyss}" ` +
    `stroke-width="${5 * k}" stroke-linecap="round"/>`
  );
}

/**
 * A paper ballot, 232 by 280, with two contests of two choices. The ticks are parts named
 * `<name>.first` and `<name>.second`, drawn as strokes so that a shot can draw them in.
 */
export function ballot(name: string): string {
  const ink = palette.ink;
  const row = (y: number): string =>
    `<rect x="-88" y="${y}" width="28" height="28" rx="4" fill="#e1efe5" stroke="${ink}" stroke-width="2.4"/>` +
    `<path d="M-44 ${y + 9}h108m-108 12h66" stroke="${ink}" stroke-width="3.4" opacity=".62" stroke-linecap="round"/>`;
  const mark = (part: string, y: number): string =>
    `<path data-p="${name}.${part}" d="M-84 ${y + 12}l11 11 24 -29" fill="none" stroke="#0f7358" stroke-width="7.5" stroke-linecap="round" stroke-linejoin="round"/>`;
  return (
    `<rect x="-116" y="-140" width="232" height="280" rx="8" fill="${palette.paper}" stroke="${ink}" stroke-width="3"/>` +
    `<path d="M-88 -108h112" stroke="${ink}" stroke-width="8" stroke-linecap="round"/>` +
    `<path d="M-88 -88h170" stroke="${ink}" stroke-width="2" opacity=".6"/>` +
    row(-64) +
    row(-24) +
    `<path d="M-88 28h170" stroke="${ink}" stroke-width="2" opacity=".6"/>` +
    row(48) +
    row(88) +
    mark("first", -64) +
    mark("second", 88)
  );
}

const flapUp = `M-140 0 0-112 140 0Z`;
const flapDown = `M-140 0 0 100 140 0Z`;
const pocket = `M-140-90 0 8 140-90V80a10 10 0 0 1-10 10H-130a10 10 0 0 1-10-10Z`;
const outline = (fill: string, d: string, width = 3): string =>
  `<path d="${d}" fill="${fill}" stroke="${palette.ink}" stroke-width="${width}" stroke-linejoin="round"/>`;

/**
 * The back of an open SafeVote envelope, 280 by 180, with its flap up. Draw this, then what
 * goes inside, then `envelopeFront`. The raised flap is the part `<name>.up`.
 */
export function envelopeBack(name: string): string {
  return (
    `<rect x="-140" y="-90" width="280" height="180" rx="10" fill="#8ab5a5" stroke="${palette.ink}" stroke-width="3"/>` +
    `<g transform="translate(0 -90)"><g data-p="${name}.up">${outline("#8ab5a5", flapUp)}${outline("url(#sv-lines)", flapUp)}</g></g>`
  );
}

/**
 * The front of a SafeVote envelope. The closed flap is the part `<name>.down` and the gold
 * seal is `<name>.seal`. Both are there from the start: hide them to show the envelope open.
 */
export function envelopeFront(name: string): string {
  return (
    outline(palette.envelope, pocket) +
    outline("url(#sv-dots)", pocket) +
    `<path d="M-137 87-10 8q10-7 20 0L137 87" fill="none" stroke="#74a395" stroke-width="2"/>` +
    `<g transform="translate(0 -90)"><g data-p="${name}.down">${outline(palette.flap, flapDown)}</g></g>` +
    `<g transform="translate(0 12)"><g data-p="${name}.seal">${seal()}</g></g>`
  );
}

/** A closed, sealed SafeVote envelope, 280 by 180. */
export const envelope = (name: string): string =>
  `<rect x="-140" y="-90" width="280" height="180" rx="10" fill="#8ab5a5"/>` + envelopeFront(name);

/** A small sealed envelope, 84 by 56, for lists and stacks. */
export function letter(tone: Colour = "envelope"): string {
  return (
    `<rect x="-42" y="-28" width="84" height="56" rx="5" fill="${palette[tone]}" stroke="${palette.ink}" stroke-width="2.2"/>` +
    `<path d="M-41-26 0 6 41-26" fill="${palette.flap}" stroke="${palette.ink}" stroke-width="2.2" stroke-linejoin="round"/>` +
    `<circle cy="5" r="9" fill="${palette.gold}" stroke="${palette.ink}" stroke-width="1.8"/>`
  );
}

/** A plain paper envelope for the post, 240 by 150, with a stamp and an address. */
export function mail(): string {
  const ink = "#5d5136";
  return (
    `<rect x="-120" y="-75" width="240" height="150" rx="8" fill="${palette.kraft}" stroke="${ink}" stroke-width="3"/>` +
    `<path d="M-118-72 0 10 118-72" fill="none" stroke="${ink}" stroke-width="2.4" opacity=".55"/>` +
    `<rect x="66" y="-58" width="36" height="42" rx="3" fill="${palette.paper}" stroke="${ink}" stroke-width="2"/>` +
    `<path d="M74-30q10-18 20 0" fill="none" stroke="${ink}" stroke-width="2"/>` +
    `<path d="M-52 26h104m-104 16h70" stroke="${ink}" stroke-width="4" stroke-linecap="round" opacity=".7"/>`
  );
}

/**
 * A phone, 340 by 690. `screen` is drawn on its display, with (0, 0) at the middle, and is
 * clipped to it. `id` must be unique in the film: it names the clipping shape.
 */
export function phone(id: string, screen: string): string {
  return (
    `<clipPath id="${id}"><rect x="-154" y="-329" width="308" height="658" rx="34"/></clipPath>` +
    `<rect x="-170" y="-345" width="340" height="690" rx="50" fill="${palette.abyss}" stroke="${palette.sage}" stroke-width="3"/>` +
    `<rect x="-154" y="-329" width="308" height="658" rx="34" fill="${palette.page}"/>` +
    `<g clip-path="url(#${id})">${screen}</g>` +
    `<rect x="-46" y="-319" width="92" height="22" rx="11" fill="${palette.abyss}"/>`
  );
}

const slot = (y: number, light: string): string =>
  `<rect x="-118" y="${y}" width="236" height="34" rx="9" fill="${palette.abyss}"/>` +
  `<path d="M-100 ${y + 17}h92" stroke="${palette.line}" stroke-width="5" stroke-linecap="round"/>` +
  light;

/**
 * A machine that runs a service, 300 by 210, with its name underneath. Its status light is
 * the part `<name>.light`.
 */
export function machine(name: string, title: string, note: string): string {
  return (
    `<rect x="-150" y="-105" width="300" height="210" rx="20" fill="${palette.panel}" stroke="${palette.moss}" stroke-width="3"/>` +
    slot(-76, `<circle cx="96" cy="-59" r="6" fill="${palette.sage}"/>`) +
    slot(-26, `<circle cx="96" cy="-9" r="6" fill="${palette.sage}"/>`) +
    slot(
      24,
      `<g transform="translate(96 41)"><circle data-p="${name}.light" r="7" fill="${palette.mint}"/></g>`,
    ) +
    text(title, 0, 152, 32, "cream", { anchor: "middle", weight: 620 }) +
    text(note, 0, 190, 26, "sage", { anchor: "middle" })
  );
}

/** A key about 130 wide. The private half is gold. The public half is mint with a dashed edge. */
export function key(kind: "private" | "public"): string {
  const shape =
    `M-12-8a27 27 0 1 0 0 16h40v14h12V8h10v10h12V8h6a8 8 0 0 0 0-16Z` +
    `M-46 0a8 8 0 1 0 16 0a8 8 0 1 0-16 0Z`;
  return kind === "private"
    ? `<path d="${shape}" fill="${palette.gold}" fill-rule="evenodd" stroke="${palette.ink}" stroke-width="3" stroke-linejoin="round"/>`
    : `<path d="${shape}" fill="${palette.mint}" fill-rule="evenodd" stroke="${palette.ink}" stroke-width="3" stroke-dasharray="7 5" stroke-linejoin="round"/>`;
}

/** A person from the shoulders up, about 120 wide. */
export function person(tone: Colour = "leaf"): string {
  return (
    `<circle cy="-44" r="30" fill="${palette[tone]}"/>` +
    `<path d="M-58 56a58 58 0 0 1 116 0Z" fill="${palette[tone]}"/>`
  );
}

/**
 * A raised index finger. The booth reveals the stain and its glints together. The small
 * badge on the phone shot uses the same drawing with the ink already visible.
 */
export function finger(name: string): string {
  // Share the silhouette so the fingertip stays still as the ink appears.
  const tip = "M-24.6-27-26-44C-27-56-11-58-10-46L-8.2-29";
  return (
    `<g fill="${palette.flap}" stroke="${palette.abyss}" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round">` +
    `<path d="${tip}L-6-10 27 1 32 11Q31 21 22 29Q18 33 18 42L-17 44` +
    `C-17 29-30 27-33 9Q-35-1-25-5L-23-5Z"/>` +
    `<path d="M-22 24Q2 33 30 16Q28 22 21 28Q17 32 17 41H9Q12 33 2 32Q-15 31-22 24Z" fill="${palette.envelope}" stroke="none"/>` +
    // The three curled fingers sit behind the thumb.
    `<path d="M-7-6Q-7-15 1-14Q9-14 9-5L10 6Q10 16 2 15Q-5 15-6 7Z"/>` +
    `<path d="M8-4Q9-12 16-10Q23-9 23-1V10Q22 19 15 18Q9 18 9 11Z"/>` +
    `<path d="M22 1Q23-6 29-4Q36-3 35 5L34 13Q33 19 28 19Q22 19 22 13Z"/>` +
    `<path d="M-33 9Q-35-1-25-5L-10-9Q-6-10-3-7L5-1C10 5 4 11-3 9L-11 6-17 10"/>` +
    `<path d="M-11 6Q-3 11-4 20M-20-22L-14-23M-19-18L-15-19" fill="none" stroke="${palette.moss}" stroke-width="1.8"/>` +
    `<path d="M-5-5Q-2-5 2-1Q5 2 1 4L-7 1Z" fill="${palette.paper}" stroke="none"/>` +
    `<g data-p="${name}.ink">` +
    `<path d="${tip}Q-13-27-17-29T-24.6-27Z" fill="${palette.violet}"/>` +
    `<path d="M-22-42Q-23-49-18-49" fill="none" stroke="${palette.paper}" stroke-width="2" opacity=".8"/>` +
    `<path d="M-37-31l-8 2M-38-41l-11-3M-1-45l7-5M0-35l9 1" stroke="${palette.amber}" fill="none" stroke-width="3"/>` +
    `</g>` +
    `<g transform="translate(0 45) rotate(-3)">` +
    `<rect x="-22" y="-8" width="44" height="17" rx="4" fill="${palette.mint}"/>` +
    `<path d="M-20-2H20" stroke="${palette.moss}" stroke-width="1.6"/>` +
    `<circle cx="14" cy="3" r="2" fill="${palette.deep}" stroke="none"/></g></g>`
  );
}

/** A rounded plate, 220 by 170, with `inner` drawn on it a third larger: one station of a row. */
export const plate = (inner: string): string =>
  `<rect x="-110" y="-85" width="220" height="170" rx="24" fill="${palette.panel}" stroke="${palette.moss}" stroke-width="3"/>` +
  `<g transform="scale(1.3)">${inner}</g>`;

/** A paper slip with a torn lower edge, 340 wide. `rows` are drawn in a typewriter face. */
export function slip(heading: string, rows: readonly string[]): string {
  const height = 100 + rows.length * 42;
  const top = -height / 2;
  let edge = "";
  for (let x = 150; x >= -170; x -= 20)
    edge += `L${x + 10} ${top + height - 12}L${x} ${top + height}`;
  return (
    `<path d="M-170 ${top}H170V${top + height}${edge}Z" fill="${palette.paper}" stroke="${palette.ink}" stroke-width="3" stroke-linejoin="round"/>` +
    text(heading, -140, top + 50, 25, "ink", { weight: 750, spacing: 3 }) +
    `<path d="M-140 ${top + 68}h280" stroke="${palette.ink}" stroke-width="2" stroke-dasharray="3 5"/>` +
    rows
      .map((row, index) => text(row, -140, top + 110 + index * 42, 24, "ink", { font: "mono" }))
      .join("")
  );
}

/** A sheet with a folded corner, 150 by 190: a file. */
export function sheet(): string {
  return (
    `<path d="M-75-95H35L75-55V95H-75Z" fill="${palette.paper}" stroke="${palette.ink}" stroke-width="3" stroke-linejoin="round"/>` +
    `<path d="M35-95v40h40" fill="${palette.flap}" stroke="${palette.ink}" stroke-width="3" stroke-linejoin="round"/>` +
    `<path d="M-48-30h96m-96 24h96m-96 24h96m-96 24h60" stroke="${palette.ink}" stroke-width="4" stroke-linecap="round" opacity=".45"/>`
  );
}

/**
 * A code window of the given size with a title bar. `inside` is drawn with (0, 0) at the
 * window's top left corner, below the bar. The frame is the part `<name>.frame`.
 */
export function pane(
  name: string,
  title: string,
  width: number,
  height: number,
  inside: string,
): string {
  const left = -width / 2;
  const top = -height / 2;
  return (
    `<rect data-p="${name}.frame" x="${left}" y="${top}" width="${width}" height="${height}" rx="18" fill="${palette.abyss}" stroke="${palette.moss}" stroke-width="3"/>` +
    `<path d="M${left} ${top + 54}h${width}" stroke="${palette.line}" stroke-width="2"/>` +
    [0, 1, 2]
      .map(
        (dot) =>
          `<circle cx="${left + 30 + dot * 24}" cy="${top + 27}" r="7" fill="${palette.line}"/>`,
      )
      .join("") +
    text(title, 0, top + 36, 23, "sage", { anchor: "middle", font: "mono" }) +
    `<g transform="translate(${left} ${top + 54})">${inside}</g>`
  );
}

/** The illustration of the SafeVote banner: a ballot entering a sealed envelope on a hill. */
export const banner: string =
  `<g transform="translate(-204 -100)">` +
  `<ellipse cx="195" cy="176" rx="151" ry="8" fill="${palette.abyss}"/>` +
  `<path d="M81 170a117 117 0 0 1 234 0" fill="${palette.hill}"/>` +
  `<path d="M43 166h322M26 171h354M96 164h199" stroke="${palette.sage}" stroke-linecap="round"/>` +
  `<path d="M87 138c11-12 12-43 46-56M83 122c-8-12-3-34 17-44m21 78c-17-18-35-19-59-23m243 8c8-30 27-52 45-53m-39 59c16-15 30-14 47-14" fill="none" stroke="#85b29c" stroke-width="1.4"/>` +
  `<g fill="${palette.leaf}"><path d="M85 133q-28-11-25-38 21 7 25 38m4-30q-4-23 20-37-3 28-20 37m6 20q3-25 31-30-4 22-31 30m-2 21q-34 9-47-13 31-4 47 13m19 12q-24 12-40 0 15-12 40 0"/>` +
  `<path d="M322 112q-4-21 12-33 4 19-12 33m7-2q6-24 33-28-7 19-33 28m-9 14q11-16 38-13-3 12-38 13m-7 20q17-22 49-13-20 16-49 13m-3 13q23-17 37 0-21 7-37 0"/></g>` +
  `<g stroke="${palette.ink}" stroke-width="2" stroke-linejoin="round" fill="none">` +
  `<path d="m111 77 93-57 93 57v88H111Z" fill="#8ab5a5"/><path d="m111 77 93-57 93 57v88H111Z" fill="url(#sv-lines)"/>` +
  `<g data-p="banner.ballot"><g transform="rotate(-9 200 83)"><rect x="142" y="16" width="116" height="140" rx="4" fill="${palette.paper}"/>` +
  `<path d="M157 33h59" stroke-width="4"/><path d="M157 41h84" stroke-width="1"/>` +
  `<path d="M158 55h15v15h-15zM158 83h15v15h-15z" fill="#e1efe5"/>` +
  `<path d="M184 59h55m-55 7h33m-33 21h55m-55 7h33" stroke-width="2" opacity=".68"/>` +
  `<path d="m159 60 6 6 14-16" stroke="#0f7358" stroke-width="4" stroke-linecap="round"/></g></g>` +
  `<path d="m111 77 93 61 93-61v90a5 5 0 0 1-5 5H116a5 5 0 0 1-5-5Z" fill="${palette.envelope}"/>` +
  `<path d="m111 77 93 61 93-61v90a5 5 0 0 1-5 5H116a5 5 0 0 1-5-5Z" fill="url(#sv-dots)"/>` +
  `<path d="m112 169 81-50q10-7 21 0l82 50-4 3H116Z" fill="${palette.flap}"/>` +
  `<path d="m123 169 79-47 82 47" stroke="#74a395" stroke-width="1"/>` +
  `<g transform="translate(281 143)"><g data-p="banner.seal"><circle r="35" fill="${palette.gold}"/><circle r="29.5" stroke-width="1.4" stroke-dasharray="2 3"/>` +
  `<path d="M-10-2v-8a10 10 0 0 1 20 0v8" stroke-width="3.5"/><rect x="-15" y="-5" width="30" height="22" rx="3" fill="#fff6cb"/>` +
  `<path d="M0 5v5" stroke-width="2.6"/><circle cy="4" r="2" fill="${palette.ink}"/></g></g></g>` +
  `<g data-p="banner.sparks" stroke="${palette.amber}" stroke-width="1.5" stroke-linecap="round">` +
  `<path d="M97 47h14m-7-7v14m197-8h16m-8-8v16m16 11h10m-5-5v10m-282-1h10m-5-5v10"/>` +
  `<path d="M119 60 98 55m25-4-14-15m167 2 10-14m-5 26 14-5"/></g></g>`;
