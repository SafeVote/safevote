// Typed reading of the JSON that tests receive from HTTP responses, files and
// child processes. Production types stay strict: a test narrows what it reads.
import assert from "node:assert/strict";

export type Guard<T> = (value: unknown) => value is T;

export const isList: Guard<unknown[]> = (value): value is unknown[] => Array.isArray(value);
const isFields: Guard<Record<string, unknown>> = (value): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
export const isText: Guard<string> = (value): value is string => typeof value === "string";

// The same value under the type its guard accepts. Any other shape fails the test.
export function narrow<T>(value: unknown, guard: Guard<T>, name: string): T {
  assert(guard(value), "expected " + name);
  return value;
}

/** JSON text as a value that is still to be narrowed. */
export const parse = (json: string): unknown => JSON.parse(json);
/** A JSON object, for reading fields by name. */
export const fieldsOf = (value: unknown): Record<string, unknown> =>
  narrow(value, isFields, "a JSON object");
/** A JSON array. */
export const itemsOf = (value: unknown): unknown[] => narrow(value, isList, "a JSON array");
export const textOf = (value: unknown): string => narrow(value, isText, "a string");
/** The item at `index`, counted from the end when negative. Fails the test if there is none. */
export function item<Item>(items: readonly Item[], index: number): Item {
  const found = items.at(index);
  assert(found !== undefined, "expected an item at " + index);
  return found;
}
/** The value at a path of indexes through nested JSON arrays. */
export function at(value: unknown, ...path: number[]): unknown {
  return path.reduce((found, index) => item(itemsOf(found), index), value);
}
