// What the tests of SafeVote/Sig share: bytes, the Lean driver, the published vector files,
// Node as the second opinion, and the shape of a target of the differential fuzzer.
import { spawn } from "node:child_process";
import { createHash, createPublicKey, verify, type KeyObject } from "node:crypto";
import { once } from "node:events";
import { readFileSync } from "node:fs";
import { availableParallelism } from "node:os";
import { text } from "node:stream/consumers";
import { fileURLToPath } from "node:url";
import { gunzipSync } from "node:zlib";
import type { Rng } from "../fuzz/prng.ts";
import { fieldsOf, integerOf, listOf, parsed, textOf } from "../fuzz/read.ts";

/** One question for the Lean driver and the answer it has to give. */
export interface Case {
  request: string;
  expected: string;
  /** What the case is, for the count of its kind and the report of a failure. */
  note: string;
}
/** A signature with everything its verification takes. */
export interface Signed {
  /** The signature type as the driver names it. */
  type: string;
  pk: Uint8Array;
  M: Uint8Array;
  sig: Uint8Array;
  ctx: Uint8Array;
  /** The context of the hash-based part, for the type that has one. */
  second?: Uint8Array;
}
/** One way to change a signed message before it is verified. */
export interface Edit {
  name: string;
  /** How often it is chosen, relative to the others. */
  weight: number;
  apply: (rng: Rng, signed: Signed) => Signed;
}
/** One algorithm, or one parameter set of it, as the tests see it. */
export interface Target {
  name: string;
  /** Why this Node cannot be the second opinion on it, or undefined if it can. */
  unavailable: () => string | undefined;
  /** Whether a request from a vector file belongs to this target. */
  claims: (words: readonly string[]) => boolean;
  /** Node's answer to such a request, or undefined where Node has none. */
  node: (words: readonly string[]) => string | undefined;
  /** Cases whose answers are known beforehand. */
  known: (rng: Rng) => Case[];
  /** One case of a campaign of `total`, with Node's answer as the expected one. */
  fuzz: (rng: Rng, total: number) => Case;
  /** A verification that succeeds, as the arguments of the driver's `time` request. */
  sample?: (rng: Rng) => string;
  /** What the campaign has to say beyond its counts. */
  remarks?: () => string[];
}
/** The targets of one commit and the vector files that hold their published cases. */
export interface Suite {
  files: readonly string[];
  targets: readonly Target[];
}
/** A key pair of Node with the bytes of the public key and the DER that Node puts before them. */
export interface Pair {
  privateKey: KeyObject;
  pk: Uint8Array;
  spki: Uint8Array;
}
/** One case of a vector file. */
export interface Line {
  /** The published answer; `?` where the source lets an implementation decide. */
  expected: string;
  words: string[];
  source: string;
}

export const hex = (bytes: Uint8Array): string =>
  bytes.length === 0 ? "-" : Buffer.from(bytes).toString("hex");
export const unhex = (digits: string): Uint8Array =>
  digits === "-" ? new Uint8Array(0) : Buffer.from(digits, "hex");
export const concat = (...parts: readonly Uint8Array[]): Uint8Array => Buffer.concat(parts);
export const ascii = (characters: string): Uint8Array => Buffer.from(characters, "latin1");
export const same = (a: Uint8Array, b: Uint8Array): boolean => Buffer.compare(a, b) === 0;

/** A non-negative integer as `width` bytes, most significant first. */
export function bigEndian(value: bigint, width: number): Uint8Array {
  const out = new Uint8Array(width);
  let rest = value;
  for (let i = width - 1; i >= 0; i--) {
    out[i] = Number(rest & 0xffn);
    rest >>= 8n;
  }
  return out;
}
export const fromBigEndian = (bytes: Uint8Array): bigint =>
  bytes.length === 0 ? 0n : BigInt("0x" + Buffer.from(bytes).toString("hex"));

/** A function that computes each value once. */
export function memo<Key, Value>(make: (key: Key) => Value): (key: Key) => Value {
  const made = new Map<Key, Value>();
  return (key) => {
    const before = made.get(key);
    if (before !== undefined) return before;
    const value = make(key);
    made.set(key, value);
    return value;
  };
}

const executable = fileURLToPath(new URL("../../.lake/build/bin/safevote-sig", import.meta.url));
const parallel = availableParallelism();
const ignore = (): void => {};

/** The answers of one driver process to the requests, in their order. */
async function run(requests: readonly string[]): Promise<string[]> {
  const child = spawn(executable, [], { stdio: ["pipe", "pipe", "inherit"] });
  // A driver that stops early is reported by its exit status below.
  child.stdin.on("error", ignore);
  child.stdin.end(requests.join("\n") + "\n");
  const [output, closed] = await Promise.all([text(child.stdout), once(child, "close")]);
  const status: unknown = closed[0];
  const answers = output.split("\n").slice(0, -1);
  if (status !== 0 || answers.length !== requests.length)
    throw Error(
      `driver-failed: status ${String(status)}, ${answers.length} answers to ${requests.length} requests`,
    );
  return answers;
}

/** The driver's answers to the requests, in their order, computed on every core. */
export async function ask(requests: readonly string[]): Promise<string[]> {
  const size = Math.max(1, Math.ceil(requests.length / parallel));
  const shares: string[][] = [];
  for (let start = 0; start < requests.length; start += size)
    shares.push(requests.slice(start, start + size));
  return (await Promise.all(shares.map(run))).flat();
}

const vectors = new URL("./vectors/", import.meta.url);

/** The cases of a vector file, once the file is found to be the one the manifest names. */
export function vectorFile(name: string): Line[] {
  const manifest = fieldsOf(parsed(readFileSync(new URL("manifest.json", vectors), "utf8")));
  const entry = listOf(manifest["vectors"], fieldsOf).find((file) => file["file"] === name);
  if (entry === undefined) throw Error(`vector-file-unknown: ${name}`);
  const content = gunzipSync(readFileSync(new URL(name, vectors)));
  if (createHash("sha256").update(content).digest("hex") !== textOf(entry["sha256"]))
    throw Error(`vector-file-changed: ${name}`);
  const lines = content.toString("utf8").split("\n").slice(0, -1);
  if (lines.length !== integerOf(entry["cases"])) throw Error(`vector-file-count: ${name}`);
  return lines.map((line) => {
    const mark = line.indexOf(" # ");
    const [expected = "", ...words] = line.slice(0, mark).split(" ");
    return { expected, words, source: line.slice(mark + 3) };
  });
}

/** A key pair of Node, split into what a verifier of raw key bytes needs. */
export function split(keys: { publicKey: KeyObject; privateKey: KeyObject }, size: number): Pair {
  const der = keys.publicKey.export({ type: "spki", format: "der" });
  const at = der.length - size;
  return { privateKey: keys.privateKey, pk: der.subarray(at), spki: der.subarray(0, at) };
}

/** The key that Node makes of the bytes of a public key, or undefined if it refuses them. */
export function nodeKey(spki: Uint8Array, pk: Uint8Array): KeyObject | undefined {
  try {
    return createPublicKey({ key: Buffer.concat([spki, pk]), format: "der", type: "spki" });
  } catch {
    return undefined;
  }
}

/** Node's verdict. An input that Node refuses to look at is a signature it does not accept. */
export function nodeVerify(
  digest: string | null,
  key: KeyObject,
  M: Uint8Array,
  sig: Uint8Array,
  options: { context?: Uint8Array; dsaEncoding?: "der" | "ieee-p1363" },
): boolean {
  try {
    return verify(digest, M, { key, ...options }, sig);
  } catch {
    return false;
  }
}

/** The reason why Node cannot do what `probe` tries, or undefined if it can. */
export function lacking(what: string, probe: () => boolean): string | undefined {
  try {
    return probe() ? undefined : `Node ${process.version} gives wrong answers for ${what}`;
  } catch (error) {
    return `Node ${process.version} has no ${what} (${error instanceof Error ? error.message : "error"})`;
  }
}

export const request = (signed: Signed): string =>
  ["verify", signed.type, signed.pk, signed.M, signed.sig, signed.ctx]
    .concat(signed.second === undefined ? [] : [signed.second])
    .map((part) => (typeof part === "string" ? part : hex(part)))
    .join(" ");

/** The signed message of a `verify` request. */
export function signedOf(words: readonly string[]): Signed {
  const [, type = "", pk = "-", M = "-", sig = "-", ctx = "-", second] = words;
  const signed = { type, pk: unhex(pk), M: unhex(M), sig: unhex(sig), ctx: unhex(ctx) };
  return second === undefined ? signed : { ...signed, second: unhex(second) };
}

/** A copy with one bit flipped between two offsets, or with one more byte if there is none. */
export function flipped(
  rng: Rng,
  bytes: Uint8Array,
  from = 0,
  to: number = bytes.length,
): Uint8Array {
  if (to <= from) return concat(bytes, rng.bytes(1));
  const out = Uint8Array.from(bytes);
  const at = rng.between(from, to - 1);
  out[at] = (out[at] ?? 0) ^ (1 << rng.below(8));
  return out;
}

/** A copy with one byte between two offsets set to a value. */
export function withByte(bytes: Uint8Array, at: number, value: number): Uint8Array {
  const out = Uint8Array.from(bytes);
  if (at < out.length) out[at] = value;
  return out;
}

/** A shorter copy: a few bytes less at the end, cut anywhere, or nothing at all. */
export function shorter(rng: Rng, bytes: Uint8Array): Uint8Array {
  const choice = rng.below(10);
  if (choice === 0 || bytes.length === 0) return new Uint8Array(0);
  if (choice < 6) return bytes.subarray(0, Math.max(0, bytes.length - rng.between(1, 4)));
  return bytes.subarray(0, rng.below(bytes.length));
}

export const longer = (rng: Rng, bytes: Uint8Array): Uint8Array =>
  concat(bytes, rng.chance(1, 2) ? new Uint8Array(1) : rng.bytes(rng.between(1, 4)));

/** A message: often short, sometimes empty, sometimes of several blocks of every hash in use. */
export function someMessage(rng: Rng): Uint8Array {
  const choice = rng.below(10);
  return rng.bytes(choice === 0 ? 0 : choice < 8 ? rng.between(1, 64) : rng.between(65, 2000));
}

/** A context string: empty, of the greatest length, or anything between. */
export function someContext(rng: Rng): Uint8Array {
  const choice = rng.below(20);
  return rng.bytes(choice < 5 ? 0 : choice < 7 ? 255 : rng.between(1, 254));
}

/** The edits that every signature type takes. */
export const common: readonly Edit[] = [
  { name: "unchanged", weight: 8, apply: (_rng, s) => s },
  { name: "signature bit", weight: 6, apply: (rng, s) => ({ ...s, sig: flipped(rng, s.sig) }) },
  { name: "key bit", weight: 4, apply: (rng, s) => ({ ...s, pk: flipped(rng, s.pk) }) },
  { name: "message bit", weight: 3, apply: (rng, s) => ({ ...s, M: flipped(rng, s.M) }) },
  { name: "signature shorter", weight: 2, apply: (rng, s) => ({ ...s, sig: shorter(rng, s.sig) }) },
  { name: "signature longer", weight: 2, apply: (rng, s) => ({ ...s, sig: longer(rng, s.sig) }) },
  { name: "key shorter", weight: 1, apply: (rng, s) => ({ ...s, pk: shorter(rng, s.pk) }) },
  { name: "key longer", weight: 1, apply: (rng, s) => ({ ...s, pk: longer(rng, s.pk) }) },
  {
    name: "signature random",
    weight: 1,
    apply: (rng, s) => ({ ...s, sig: rng.bytes(s.sig.length) }),
  },
];

/** The edits of the context of a type that has one. */
export const contextEdits: readonly Edit[] = [
  { name: "context bit", weight: 2, apply: (rng, s) => ({ ...s, ctx: flipped(rng, s.ctx) }) },
  {
    name: "context other",
    weight: 1,
    apply: (rng, s) => {
      const ctx = someContext(rng);
      return { ...s, ctx: same(ctx, s.ctx) ? concat(ctx, rng.bytes(1)) : ctx };
    },
  },
  { name: "context longer", weight: 1, apply: (rng, s) => ({ ...s, ctx: longer(rng, s.ctx) }) },
  { name: "context of 256 bytes", weight: 1, apply: (rng, s) => ({ ...s, ctx: rng.bytes(256) }) },
];

/** The edit of a type that has no context: it is given one. */
export const contextGiven: Edit = {
  name: "context given",
  weight: 1,
  apply: (rng, s) => ({ ...s, ctx: rng.bytes(rng.between(1, 8)) }),
};

const internal = /^internal:/;

/** A target whose cases are signed messages: its fuzz case is a fresh one after one edit. */
export function signatureTarget(spec: {
  name: string;
  unavailable: () => string | undefined;
  claims: (type: string) => boolean;
  /** A valid signed message; `total` is the size of the campaign it is made for. */
  base: (rng: Rng, total: number) => Signed;
  edits: readonly Edit[];
  /** Node's verdict, with the differences between Node and the Lean types that the file states. */
  oracle: (signed: Signed) => boolean;
  known: (rng: Rng) => Case[];
  remarks?: () => string[];
  /** The signed message whose verification is timed, where it is not just any base. */
  sample?: (rng: Rng) => Signed;
}): Target {
  return {
    ...(spec.remarks === undefined ? {} : { remarks: spec.remarks }),
    name: spec.name,
    unavailable: spec.unavailable,
    // A case on the internal function of a standard belongs to the target, but Node has no
    // such function to ask.
    claims: (words) => words[0] === "verify" && spec.claims((words[1] ?? "").replace(internal, "")),
    node: (words) =>
      internal.test(words[1] ?? "") ? undefined : spec.oracle(signedOf(words)) ? "1" : "0",
    known: spec.known,
    fuzz: (rng, total) => {
      const edit = rng.weighted(spec.edits, (candidate) => candidate.weight);
      const signed = edit.apply(rng, spec.base(rng, total));
      return {
        request: request(signed),
        expected: spec.oracle(signed) ? "1" : "0",
        note: edit.name,
      };
    },
    sample: (rng) =>
      request((spec.sample ?? ((r) => spec.base(r, 1)))(rng)).replace(/^verify /, ""),
  };
}

/** A case with a verdict that is known beforehand. */
export const known = (note: string, accepted: boolean, signed: Signed): Case => ({
  request: request(signed),
  expected: accepted ? "1" : "0",
  note,
});
