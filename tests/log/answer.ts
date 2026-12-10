// The requests of `safevote-diagnostics log`, answered by tests/reference/log.ts.
//
// A request is a JSON array: the name of an operation and its arguments. Bytes
// are lowercase hexadecimal strings and numbers are decimal strings. A reply is
// a result or one code. SafeVote/Log/Command.lean is the other implementation,
// and the two must give the same reply to every request.
import * as log from "../reference/log.ts";

/** What either implementation says to one request. */
export type Reply = { ok: true; result: unknown } | { ok: false; error: string };

/** Whether a value is a JSON object. */
export const isFields = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** The most items in one array of a request, and the most tiles in a reply. */
export const maxItems = 1048576;

/** A request that does not decode. */
class Wire extends Error {}
/** A request that names no operation, or gives one the wrong number of arguments. */
class Unknown extends Error {}
/** A request whose reply would be too large. */
class Limit extends Error {}

const strict = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
const encoder = new TextEncoder();
// No well-formed string holds a lone surrogate. A name that is not UTF-8 becomes
// this, which the module refuses where Lean refuses the bytes.
const notText = "\ud800";

/** Lowercase hexadecimal of bytes. */
export const hex = (bytes: Uint8Array): string => Buffer.from(bytes).toString("hex");
/** The bytes of a lowercase hexadecimal string. */
export const unhex = (text: string): log.Bytes => new Uint8Array(Buffer.from(text, "hex"));

function bytesOf(value: unknown): log.Bytes {
  if (typeof value !== "string" || !/^(?:[0-9a-f]{2})*$/.test(value)) throw new Wire();
  return unhex(value);
}

function numberOf(value: unknown): number {
  if (typeof value !== "string" || !/^(?:0|[1-9][0-9]{0,15})$/.test(value)) throw new Wire();
  const n = Number(value);
  if (n > log.maxNumber) throw new Wire();
  return n;
}

function textOf(value: unknown): string {
  if (typeof value !== "string") throw new Wire();
  return value;
}

function listOf<Item>(value: unknown, max: number, item: (value: unknown) => Item): Item[] {
  if (!Array.isArray(value) || value.length > max) throw new Wire();
  return value.map(item);
}

function tupleOf(value: unknown, length: number): unknown[] {
  if (!Array.isArray(value) || value.length !== length) throw new Wire();
  return value;
}

const bytesList = (value: unknown): log.Bytes[] => listOf(value, maxItems, bytesOf);

function nameOf(value: unknown): string {
  try {
    return strict.decode(bytesOf(value));
  } catch (cause) {
    if (cause instanceof Wire) throw cause;
    return notText;
  }
}

const schemes = new Map<string, log.SignatureScheme>(
  [log.rsaPssSha256, log.ed25519, log.mlDsa44].map((scheme) => [scheme.name, scheme]),
);

function formOf(value: unknown): log.MessageForm {
  if (value === "note" || value === "cosignature/v1" || value === "subtree/v1") return value;
  throw new Wire();
}

const schemesOf = (value: unknown): log.SignatureScheme[] =>
  listOf(value, 16, (name) => {
    const scheme = schemes.get(textOf(name));
    if (scheme === undefined) throw new Wire();
    return scheme;
  });

function typeOf(value: unknown): log.SignatureType {
  const [id, form, parts] = tupleOf(value, 3);
  return { id: bytesOf(id), form: formOf(form), parts: schemesOf(parts) };
}

const typesOf = (value: unknown): log.SignatureType[] => listOf(value, 64, typeOf);

function keyOf(types: readonly log.SignatureType[], value: unknown): log.VerifierKey {
  const [id, material] = tupleOf(value, 2);
  const wanted = hex(bytesOf(id));
  const type = types.find((candidate) => hex(candidate.id) === wanted);
  if (type === undefined) throw new Wire();
  return { type, material: bytesOf(material) };
}

function signerOf(types: readonly log.SignatureType[], value: unknown): log.Signer {
  const [name, keys] = tupleOf(value, 2);
  return { name: nameOf(name), keys: listOf(keys, 16, (key) => keyOf(types, key)) };
}

function policyOf(value: unknown): log.Policy {
  const [origin, known, logSigner, witnesses, threshold] = tupleOf(value, 5);
  const types = typesOf(known);
  return {
    origin: nameOf(origin),
    log: signerOf(types, logSigner),
    witnesses: listOf(witnesses, 256, (witness) => signerOf(types, witness)),
    threshold: numberOf(threshold),
  };
}

function lineOf(value: unknown): log.NoteLine {
  const [name, id, signature] = tupleOf(value, 3);
  return { name: nameOf(name), id: bytesOf(id), signature: bytesOf(signature) };
}

function tileOf(value: unknown): log.Tile {
  const [level, index, hashes] = tupleOf(value, 3);
  return { level: numberOf(level), index: numberOf(index), hashes: bytesOf(hashes) };
}

const tilesOf = (value: unknown): log.Tile[] => listOf(value, maxItems, tileOf);

const number = (n: number): string => String(n);
const hexes = (list: readonly Uint8Array[]): string[] => list.map(hex);
const text = (value: string): string => hex(encoder.encode(value));
const time = (value: number | undefined): string | null =>
  value === undefined ? null : number(value);

const checkpointJson = (checkpoint: log.Checkpoint): unknown => ({
  origin: text(checkpoint.origin),
  size: number(checkpoint.size),
  root: hex(checkpoint.root),
  extensions: checkpoint.extensions.map(text),
});

const verifiedJson = (verified: log.Verified): unknown => ({
  checkpoint: checkpointJson(verified.checkpoint),
  log: verified.log.map(time),
  cosigners: verified.cosigners.map(number),
  times: verified.times.map((times) => times.map(time)),
});

async function run(request: unknown): Promise<unknown> {
  if (!Array.isArray(request)) throw new Unknown();
  const items: unknown[] = request;
  const [operation, ...values] = items;
  const args = (count: number): unknown[] => {
    if (values.length !== count) throw new Unknown();
    return values;
  };
  switch (operation) {
    case "mth": {
      const [entries] = args(1);
      return hex(log.treeHash(bytesList(entries)));
    }
    case "inclusion-proof": {
      const [index, entries] = args(2);
      const [at, list] = [numberOf(index), bytesList(entries)];
      const built = log.build(list);
      return hexes(log.inclusionFrom(built.hashes, at, built.size));
    }
    case "inclusion-verify": {
      const [index, size, leaf, path, wanted] = args(5);
      const [at, count] = [numberOf(index), numberOf(size)];
      const [hash, proof, root] = [bytesOf(leaf), bytesList(path), bytesOf(wanted)];
      const computed = log.inclusionRoot(at, count, hash, proof);
      return {
        accept: log.verifyInclusion(at, count, hash, proof, root),
        root: computed === undefined ? null : hex(computed),
      };
    }
    case "consistency-proof": {
      const [first, entries] = args(2);
      const [m, list] = [numberOf(first), bytesList(entries)];
      const built = log.build(list);
      return hexes(log.consistencyFrom(built.hashes, m, built.size));
    }
    case "consistency-verify": {
      const [first, second, firstRoot, secondRoot, path] = args(5);
      const [m, n] = [numberOf(first), numberOf(second)];
      const [older, newer, proof] = [bytesOf(firstRoot), bytesOf(secondRoot), bytesList(path)];
      const roots = log.consistencyRoots(m, n, older, proof);
      return {
        accept: log.verifyConsistency(m, n, older, newer, proof),
        roots: roots === undefined ? null : [hex(roots[0]), hex(roots[1])],
      };
    }
    case "note-read": {
      const [note] = args(1);
      const read = log.readNote(bytesOf(note));
      return {
        text: hex(read.text),
        lines: read.lines.map((line) => [text(line.name), hex(line.id), hex(line.signature)]),
      };
    }
    case "note-print": {
      const [body, lines] = args(2);
      return hex(log.printNote({ text: bytesOf(body), lines: listOf(lines, 4096, lineOf) }));
    }
    case "checkpoint-read": {
      const [checkpoint] = args(1);
      return checkpointJson(log.readCheckpoint(bytesOf(checkpoint)));
    }
    case "checkpoint-print": {
      const [origin, size, root, extensions] = args(4);
      return hex(
        log.printCheckpoint({
          origin: nameOf(origin),
          size: numberOf(size),
          root: bytesOf(root),
          extensions: listOf(extensions, maxItems, nameOf),
        }),
      );
    }
    case "type-id": {
      const [form, parts] = args(2);
      const [shape, list] = [formOf(form), schemesOf(parts)];
      return hex(log.customType(shape, list).id);
    }
    case "key-id": {
      const [name, known, id, material] = args(4);
      const [who, key] = [nameOf(name), keyOf(typesOf(known), [id, material])];
      return hex(log.keyId(who, key));
    }
    case "vkey-read": {
      const [known, vkey] = args(2);
      const [types, spelled] = [typesOf(known), nameOf(vkey)];
      const read = log.readVerifierKey(types, spelled);
      return {
        name: text(read.name),
        type: hex(read.key.type.id),
        material: hex(read.key.material),
      };
    }
    case "vkey-print": {
      const [known, name, id, material] = args(4);
      const [who, key] = [nameOf(name), keyOf(typesOf(known), [id, material])];
      return text(log.printVerifierKey(who, key));
    }
    case "message": {
      const [form, name, at, checkpoint] = args(4);
      const [shape, who] = [formOf(form), nameOf(name)];
      return hex(log.signedMessage(shape, who, numberOf(at), bytesOf(checkpoint)));
    }
    case "checkpoint-verify": {
      const [policy, note] = args(2);
      const [rule, bytes] = [policyOf(policy), bytesOf(note)];
      return verifiedJson(await log.verifyCheckpoint(rule, bytes));
    }
    case "receipt-verify": {
      const [policy, entry, index, proof, note] = args(5);
      const [rule, bytes, at] = [policyOf(policy), bytesOf(entry), numberOf(index)];
      const [path, signed] = [bytesList(proof), bytesOf(note)];
      return verifiedJson(await log.verifyReceipt(rule, bytes, at, path, signed));
    }
    case "append-verify": {
      const [older, newer, proof] = args(3);
      const [first, second, path] = [bytesOf(older), bytesOf(newer), bytesList(proof)];
      log.verifyAppend(log.readCheckpoint(first), log.readCheckpoint(second), path);
      return true;
    }
    case "tile-path": {
      const [level, index, width] = args(3);
      return log.tilePath(numberOf(level), numberOf(index), numberOf(width));
    }
    case "entries-path": {
      const [index, width] = args(2);
      return log.entriesPath(numberOf(index), numberOf(width));
    }
    case "tiles-of": {
      const [size] = args(1);
      const count = numberOf(size);
      if (Math.floor((count + 255) / 256) > maxItems) throw new Limit();
      return log
        .tilesOf(count)
        .map((tile) => [number(tile.level), number(tile.index), number(tile.width)]);
    }
    case "tile": {
      const [level, index, entries] = args(3);
      const [depth, at, list] = [numberOf(level), numberOf(index), bytesList(entries)];
      const tile = log.build(list).tiles.find((made) => made.level === depth && made.index === at);
      if (tile === undefined) throw new log.LogError("argument");
      return hex(tile.hashes);
    }
    case "tiles-root": {
      const [size, tiles] = args(2);
      const [count, fetched] = [numberOf(size), tilesOf(tiles)];
      return hex(log.rootFrom(log.tileSource(fetched), count));
    }
    case "tiles-inclusion": {
      const [index, size, tiles] = args(3);
      const [at, count, fetched] = [numberOf(index), numberOf(size), tilesOf(tiles)];
      return hexes(log.inclusionFrom(log.tileSource(fetched), at, count));
    }
    case "tiles-consistency": {
      const [first, second, tiles] = args(3);
      const [m, n, fetched] = [numberOf(first), numberOf(second), tilesOf(tiles)];
      return hexes(log.consistencyFrom(log.tileSource(fetched), m, n));
    }
    case "bundle-read": {
      const [data] = args(1);
      return hexes(log.readBundle(bytesOf(data)));
    }
    case "bundle-print": {
      const [entries] = args(1);
      return hex(log.printBundle(bytesList(entries)));
    }
    default:
      throw new Unknown();
  }
}

/** The reply of tests/reference/log.ts to one request. Anything but a refusal is thrown on. */
export async function answer(request: unknown): Promise<Reply> {
  try {
    return { ok: true, result: await run(request) };
  } catch (cause) {
    if (cause instanceof log.LogError) return { ok: false, error: cause.code };
    if (cause instanceof Wire) return { ok: false, error: "invalid-wire" };
    if (cause instanceof Unknown) return { ok: false, error: "unknown-operation" };
    if (cause instanceof Limit) return { ok: false, error: "request-limit" };
    throw cause;
  }
}

/** JSON with the keys of every object in order, so that equal values are equal text. */
export function canonical(value: unknown): string {
  if (Array.isArray(value)) return "[" + value.map(canonical).join(",") + "]";
  if (typeof value === "object" && value !== null)
    return (
      "{" +
      Object.entries(value)
        .toSorted(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
        .map(([key, item]) => JSON.stringify(key) + ":" + canonical(item))
        .join(",") +
      "}"
    );
  return JSON.stringify(value);
}
