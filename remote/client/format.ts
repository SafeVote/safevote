// How the voter client writes and reads an election code, how it names a saved
// file and how it names a choice. Pure text handling with no state.

/** The 64 characters of an election code. */
export const isCode = (text: string): boolean => /^[a-f0-9]{64}$/.test(text);

/**
 * The characters a person typed or pasted, without spaces, dashes or line
 * breaks and in lower case. A pasted election link yields the code it carries.
 */
export function codeValue(text: string): string {
  const linked = /pin=([a-f0-9]{64})(?![a-f0-9])/i.exec(text);
  return (linked?.[1] ?? text.replace(/[\s-]+/g, "")).toLowerCase();
}

/** The same characters as groups of four, in order. */
export const groupsOf = (code: string): string[] => code.match(/.{1,4}/gs) ?? [];

/** Groups of four, four groups to a line, as a notice prints the code. */
export function grouped(code: string): string {
  let text = "";
  for (const [index, group] of groupsOf(code).entries())
    text += (index === 0 ? "" : index % 4 === 0 ? "\n" : " ") + group;
  return text;
}

/** How many code characters sit before position `caret` of typed text. */
export const charactersBefore = (text: string, caret: number): number =>
  text.slice(0, caret).replace(/[\s-]+/g, "").length;

/** The position in grouped text just after its first `count` code characters. */
export function caretAfter(text: string, count: number): number {
  let seen = 0;
  for (let position = 0; position < text.length; position++) {
    if (seen === count) return position;
    if (!/\s/.test(text.charAt(position))) seen++;
  }
  return text.length;
}

const digits = (value: number, width: number): string => String(value).padStart(width, "0");
/** A day on the reader’s calendar as `2026-12-09`, for a file name that sorts by date. */
export const dayStamp = (date: Date): string =>
  [digits(date.getFullYear(), 4), digits(date.getMonth() + 1, 2), digits(date.getDate(), 2)].join(
    "-",
  );

/**
 * A file-name part from an election title: lower-case letters, digits and
 * single dashes. A title holds printable ASCII only, so nothing else survives.
 */
export function fileStem(title: string): string {
  const stem = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48)
    .replace(/-+$/, "");
  return stem || "election";
}

/**
 * The words for one choice of a contest. The election names every choice but
 * the last. The protocol adds that one, so that a voter can leave the contest
 * blank, and names it in English. `blank` is its name in the reader’s
 * language. Where the contest offers those same words as a choice of its own,
 * the added choice keeps the protocol’s name, so no two choices read alike.
 */
export function choiceName(choices: readonly string[], index: number, blank: string): string {
  const named = choices[index] ?? "";
  if (index !== choices.length - 1) return named;
  return choices.slice(0, -1).includes(blank) ? named : blank;
}
