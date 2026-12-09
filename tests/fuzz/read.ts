// Readers for values that crossed a process boundary or came off the disk. Each
// returns a typed value or throws, so nothing is trusted by assertion.

function unreadable(what: string): never {
  throw Error("unreadable-" + what);
}
/** The own fields of a plain object. */
export const fieldsOf = (value: unknown): Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value)
    ? Object.fromEntries(Object.entries(value))
    : unreadable("object");
export const textOf = (value: unknown): string =>
  typeof value === "string" ? value : unreadable("text");
export const integerOf = (value: unknown): number =>
  typeof value === "number" && Number.isSafeInteger(value) ? value : unreadable("integer");
export const flagOf = (value: unknown): boolean =>
  typeof value === "boolean" ? value : unreadable("flag");
export const listOf = <Item>(value: unknown, item: (entry: unknown) => Item): Item[] =>
  Array.isArray(value) ? value.map((entry: unknown) => item(entry)) : unreadable("list");
/** JSON text as an unknown value, so that a reader has to look at it. */
export const parsed = (text: string): unknown => JSON.parse(text);
