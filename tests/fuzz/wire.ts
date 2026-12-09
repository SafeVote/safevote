// A record row as the fuzzer edits it: nested arrays of strings, as the wire
// format has them, plus literal JSON text for tokens the format forbids.

/** JSON text that is written out exactly as given, valid or not. */
export interface Raw {
  readonly raw: string;
}
/** One value of a row. Every valid row is made only of strings and arrays. */
export type Node = string | Raw | Node[];

export const isList = (node: Node | undefined): node is Node[] => Array.isArray(node);
export const isText = (node: Node | undefined): node is string => typeof node === "string";
export const isRaw = (node: Node | undefined): node is Raw =>
  typeof node === "object" && !Array.isArray(node);
export const raw = (text: string): Raw => ({ raw: text });

/** Compact JSON for a row. Strings on the wire never need an escape, but edited ones may. */
export function serialize(node: Node): string {
  if (isText(node)) return JSON.stringify(node);
  if (isRaw(node)) return node.raw;
  return "[" + node.map(serialize).join(",") + "]";
}

/** A parsed JSON value as a row, if it holds nothing but strings and arrays. */
export function nodeOf(value: unknown): Node {
  if (typeof value === "string") return value;
  if (Array.isArray(value)) return value.map(nodeOf);
  throw Error("not-a-wire-value");
}
export const parseRow = (line: string): Node => nodeOf(JSON.parse(line));

export function clone(node: Node): Node {
  return isList(node) ? node.map(clone) : node;
}

/** The value at a path of indexes, or undefined when the row has another shape there. */
export function at(node: Node | undefined, ...path: readonly number[]): Node | undefined {
  let found = node;
  for (const index of path) {
    if (!isList(found)) return undefined;
    found = found.at(index);
  }
  return found;
}
export function textAt(node: Node | undefined, ...path: readonly number[]): string | undefined {
  const found = at(node, ...path);
  return isText(found) ? found : undefined;
}
export function listAt(node: Node | undefined, ...path: readonly number[]): Node[] | undefined {
  const found = at(node, ...path);
  return isList(found) ? found : undefined;
}

/** The plain JSON value of a row, or undefined if it contains literal text. */
export function plain(node: Node): unknown {
  if (isText(node)) return node;
  if (isRaw(node)) return undefined;
  const items = node.map(plain);
  return items.includes(undefined) ? undefined : items;
}

/** A place inside a row where one value can be read and replaced. */
export interface Slot {
  /** Indexes from the row down to the value. */
  path: number[];
  get: () => Node;
  set: (value: Node) => void;
}

/** Every value in a row except the row itself, outermost first. */
export function slots(root: Node[]): Slot[] {
  const found: Slot[] = [];
  const walk = (parent: Node[], path: readonly number[]): void => {
    for (const [index, child] of parent.entries()) {
      const here = [...path, index];
      found.push({
        path: here,
        get: () => parent[index] ?? "",
        set: (value) => {
          parent[index] = value;
        },
      });
      if (isList(child)) walk(child, here);
    }
  };
  walk(root, []);
  return found;
}

const hexPattern = /^[0-9a-f]+$/;
const decimalPattern = /^(0|[1-9][0-9]*)$/;
export const isHex = (node: Node | undefined, bytes?: number): node is string =>
  isText(node) && hexPattern.test(node) && (bytes === undefined || node.length === 2 * bytes);
export const isDecimal = (node: Node | undefined): node is string =>
  isText(node) && decimalPattern.test(node) && node.length <= 10;
/** A group element on the wire: two 256-byte hex halves. */
export const isGroup = (node: Node | undefined): node is [string, string] =>
  isList(node) && node.length === 2 && isHex(node[0], 256) && isHex(node[1], 256);
/** A proof on the wire: a 32-byte challenge and a 32-byte response. */
export const isProof = (node: Node | undefined): node is [string, string] =>
  isList(node) && node.length === 2 && isHex(node[0], 32) && isHex(node[1], 32);
