// The questions `safevote-diagnostics cbor lines` answers, put to both codecs. A request is
// the line `<entry> <depth> <size> <hex>` and the answer is
// `accept <bytes read> <value>` or `refuse <code>`, as SafeVote/Cbor/Tool.lean
// and examples/sv2/encoding/README.md describe. This file gives the TypeScript
// codec's answer and fetches the Lean executable's.
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import {
  decode,
  decodePrefix,
  isPlain,
  isToken,
  type Limits,
  type Value,
} from "../reference/cbor.ts";

/** Where the built Lean executable is expected. */
export const executable: string = fileURLToPath(
  new URL("../../.lake/build/bin/safevote-diagnostics", import.meta.url),
);

/** Bytes in lowercase hexadecimal. */
export const hex = (bytes: Uint8Array): string => Buffer.from(bytes).toString("hex");

/** The bytes that lowercase hexadecimal stands for. */
export function unhex(text: string): Uint8Array<ArrayBuffer> {
  if (!/^(?:[0-9a-f]{2})*$/.test(text)) throw Error("unreadable-hex");
  const bytes = new Uint8Array(text.length / 2);
  for (let i = 0; i < bytes.length; i++) bytes[i] = parseInt(text.slice(2 * i, 2 * i + 2), 16);
  return bytes;
}

function quoted(text: string): string {
  let out = '"';
  for (let i = 0; i < text.length; i++) {
    const unit = text.charCodeAt(i);
    if (unit === 34) out += '\\"';
    else if (unit === 92) out += "\\\\";
    else if (unit >= 32 && unit < 127) out += String.fromCharCode(unit);
    else out += "\\u" + unit.toString(16).padStart(4, "0");
  }
  return out + '"';
}

/**
 * A value in the diagnostic notation of RFC 8949 section 8, in the one spelling
 * both codecs print: decimal integers, `h'..'` in lowercase hexadecimal,
 * `[a, b]`, and text between double quotes in printable ASCII with `\"`, `\\`
 * and `\uXXXX` for each UTF-16 unit of every other character.
 */
export function render(value: Value): string {
  const out: string[] = [];
  const open: { items: readonly Value[]; at: number }[] = [];
  let current = value;
  for (;;) {
    if (typeof current === "bigint") out.push(current.toString());
    else if (typeof current === "string") out.push(quoted(current));
    else if (current instanceof Uint8Array) out.push("h'", hex(current), "'");
    else {
      out.push("[");
      open.push({ items: current, at: 0 });
    }
    for (;;) {
      const inner = open[open.length - 1];
      if (inner === undefined) return out.join("");
      const item = inner.items[inner.at];
      if (item !== undefined) {
        if (inner.at > 0) out.push(", ");
        inner.at += 1;
        current = item;
        break;
      }
      out.push("]");
      open.pop();
    }
  }
}

/** The entries of the tool that the TypeScript codec answers too. */
export type Entry = "item" | "prefix" | "token" | "text";
export const isEntry = (entry: string): entry is Entry =>
  entry === "item" || entry === "prefix" || entry === "token" || entry === "text";

/**
 * The TypeScript codec's answer for one input. `token` and `text` read the
 * whole input as an item and then judge it by the two text rules of chapter 2.
 */
export function answer(entry: Entry, limits: Limits, bytes: Uint8Array): string {
  if (entry === "prefix") {
    const found = decodePrefix(limits, bytes);
    return found.ok
      ? `accept ${bytes.length - found.rest.length} ${render(found.value)}`
      : `refuse ${found.code}`;
  }
  const found = decode(limits, bytes);
  if (!found.ok) return `refuse ${found.code}`;
  if (entry !== "item") {
    if (typeof found.value !== "string") return "refuse schema.type";
    if (entry === "token" && !isToken(found.value)) return "refuse encoding.token";
    if (entry === "text" && !isPlain(found.value)) return "refuse encoding.control-char";
  }
  return `accept ${bytes.length} ${render(found.value)}`;
}

/** One request line. The line for the empty input ends after the size. */
export const request = (entry: string, limits: Limits, bytes: Uint8Array): string =>
  `${entry} ${limits.depth} ${limits.size}` + (bytes.length > 0 ? " " + hex(bytes) : "");

/**
 * The Lean executable's answers to request lines, in order. It is started once
 * for every few megabytes of requests and reads them from its standard input.
 */
export function askLean(requests: readonly string[]): string[] {
  const answers: string[] = [];
  for (let from = 0; from < requests.length;) {
    let to = from,
      size = 0;
    while (to < requests.length && (to === from || size < 4_000_000)) {
      size += (requests[to]?.length ?? 0) + 1;
      to += 1;
    }
    const batch = requests.slice(from, to);
    const done = spawnSync(executable, ["cbor", "lines"], {
      input: batch.join("\n") + "\n",
      encoding: "utf8",
      maxBuffer: 1 << 30,
      timeout: 600_000,
    });
    if (done.error) throw done.error;
    const lines = done.stdout.split("\n");
    if (
      done.status !== 0 ||
      done.stderr !== "" ||
      lines.pop() !== "" ||
      lines.length !== batch.length
    )
      throw Error(
        `lean-fault: status ${done.status}, ${lines.length} answers to ${batch.length} requests, ` +
          `stderr ${JSON.stringify(done.stderr.slice(0, 240))}`,
      );
    for (const line of lines) answers.push(line);
    from = to;
  }
  return answers;
}
