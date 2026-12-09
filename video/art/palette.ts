// The film's colours, taken from the SafeVote banner in docs/screenshots/safevote.svg, and one
// violet of its own for election ink.
// The one place a colour is written. Drawings use these names, and the stylesheet reads the
// same values as custom properties (--deep, --mint and so on) that the stage sets at start.

/** Every colour of the film by name. */
export const palette: Readonly<Record<Colour, string>> = {
  deep: "#0d3c37", // the background
  abyss: "#092d2b", // device bodies, shadows, code windows
  panel: "#14483f", // raised surfaces on the background
  hill: "#20544c", // quieter raised surfaces
  line: "#31615a", // background rings and dividers
  moss: "#5b8e80", // outlines of machines
  sage: "#80b6a1", // quiet outlines and labels
  leaf: "#8cc4aa", // foliage and soft accents
  mint: "#a5dfc1", // the SafeVote shield, ticks, success
  glow: "#b9e8ce", // accent text
  cream: "#fffdf3", // text
  mist: "#dce7dc", // secondary text
  paper: "#fffef8", // ballots and receipts
  page: "#f9f8f2", // phone screens
  ink: "#154d48", // outlines and text on paper
  envelope: "#a8caba", // the SafeVote envelope
  flap: "#dbeade", // its flap
  gold: "#f7e4a2", // seals and keys
  amber: "#f3d487", // sparkles and gold outlines
  kraft: "#e4d3ad", // an envelope in the mail
  coral: "#f4a48f", // a problem, a rejection
  rust: "#c8503a", // the same, on paper
  violet: "#8f7be8", // election ink on a finger
};

/** The name of a colour of the film. */
export type Colour =
  | "deep"
  | "abyss"
  | "panel"
  | "hill"
  | "line"
  | "moss"
  | "sage"
  | "leaf"
  | "mint"
  | "glow"
  | "cream"
  | "mist"
  | "paper"
  | "page"
  | "ink"
  | "envelope"
  | "flap"
  | "gold"
  | "amber"
  | "kraft"
  | "coral"
  | "rust"
  | "violet";
