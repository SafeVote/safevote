// What the authorities of a generated election can do: prove, encrypt, sign and
// re-sign. The fuzzer uses it to build valid base records and then to repair a
// record after an edit, so that the edited rule is the only one left to object.
// It reuses the host group and hash layouts to construct synthetic inputs.
// Native and Wasm recounts both run the Lean verifier.
import { B, W } from "../../remote/shared.ts";
import type { BitWire, Bytes, Ciphertext, GroupWire, ProofWire } from "../../remote/shared.ts";
import type { Rng } from "./prng.ts";
import { signPss, type PssTweak, type RsaKey } from "./rsa.ts";
import { at, isDecimal, isHex, isList, listAt, plain, textAt, type Node } from "./wire.ts";

const { P, Q, G, pow, point, word, scalar, chunks, raw, hex, num } = W;

// The box-1 disjunction uses the original bit-proof hash domain. Keep
// synthetic proof construction here, apart from the verifier under test.
const bitDomain = new TextEncoder().encode("SafeVote/remote-1/bit\0");
const bitTag = (...args: Uint8Array[]) => W.sha(W.cat(bitDomain, ...args));
const commit = (l: bigint, r: bigint, x: bigint, y: bigint, c: bigint, v: bigint) =>
  W.cat(point((pow(l, v) * pow(x, c)) % P), point((pow(r, v) * pow(y, c)) % P));

/** One guardian's secret degree-one polynomial, as two 32-byte hex scalars. */
export interface Polynomial {
  constant: string;
  slope: string;
}
/** Every secret behind a generated election. All of it is synthetic. */
export interface Secrets {
  intake: RsaKey;
  witnesses: RsaKey[];
  transport: RsaKey[];
  /** Voting keys by person. Some are on the roll and some are strangers to it. */
  people: RsaKey[];
  guardians: Polynomial[];
}
/** The insider's view of one record under edit. */
export interface World {
  secrets: Secrets;
  /** The choices inside each known ballot body, by tracker. */
  marks: Map<string, number[]>;
  /** Witness indexes that sign a rebuilt close, in order. */
  signers: number[];
  /** Guardian indexes that decrypt a rebuilt tally, in order. */
  pair: number[];
}
/** A record under edit, with the pin both verifiers will be given. */
export interface Board {
  pin: string;
  rows: Node[];
  world: World | undefined;
}
/** Departures from an honest ballot that keep every other proof valid. */
export interface Quirk {
  /** Encrypt this [contest, option] with the zero nonce, so its pad is the identity. */
  identityPad?: readonly [number, number];
  /** Write the simulated challenge of this [contest, option] as c + q. */
  wideChallenge?: readonly [number, number];
  /** Write the simulated response of this [contest, option] as v + q. */
  wideResponse?: readonly [number, number];
  /**
   * Negate the pad of this [contest, option]. The negation of a subgroup member
   * lies outside the subgroup, yet raised to an even power it equals the member's
   * power, so proofs with even challenges still verify.
   */
  outsidePad?: readonly [number, number];
  /** The same for the data component of this [contest, option]. */
  outsideData?: readonly [number, number];
}

const inverseG = pow(G, Q - 1n);
const big = (hexScalar: string): bigint => num(raw(hexScalar, 32));
/** A uniform scalar in [1, q). */
export const scalarFrom = (rng: Rng): bigint => 1n + rng.bigBelow(Q - 1n);
const same = (pair: readonly [number, number] | undefined, i: number, j: number): boolean =>
  pair !== undefined && pair[0] === i && pair[1] === j;

/** The joint secret a + b·x that guardian `index` holds, for any integer index. */
export function shareSecret(guardians: readonly Polynomial[], index: number): bigint {
  let constant = 0n,
    slope = 0n;
  for (const g of guardians) {
    constant += big(g.constant);
    slope += big(g.slope);
  }
  return (constant + slope * BigInt(index)) % Q;
}
/** The election key K, the product of the guardians' constant commitments. */
export const electionKey = (guardians: readonly Polynomial[]): bigint =>
  pow(G, shareSecret(guardians, 0));

/**
 * A public coefficient with its proof of knowledge, for guardian `i` and
 * coefficient `j`. With `outside` the coefficient is negated, which puts it
 * outside the subgroup, and the proof is redrawn until its challenge is even.
 */
export async function commitment(
  epoch: string,
  i: number,
  j: number,
  secret: bigint,
  rng: Rng,
  outside = false,
): Promise<[GroupWire, ProofWire]> {
  const member = pow(G, secret),
    value = outside ? P - member : member;
  for (;;) {
    const w = scalarFrom(rng);
    const c = await B.challenge(
      "knowledge",
      raw(epoch, 32),
      word(i),
      word(j),
      point(value),
      point(pow(G, w)),
    );
    if (!outside || c % 2n === 0n) return [chunks(value), B.response(c, w, secret)];
  }
}

/** The wire form of all three guardians, each with a transport modulus. */
export async function guardianRows(
  epoch: string,
  secrets: Pick<Secrets, "guardians" | "transport">,
  rng: Rng,
  outside?: readonly [guardian: number, coefficient: number],
): Promise<Node[]> {
  const out: Node[] = [];
  for (const [index, polynomial] of secrets.guardians.entries()) {
    out.push([
      await commitment(epoch, index + 1, 0, big(polynomial.constant), rng, same(outside, index, 0)),
      await commitment(epoch, index + 1, 1, big(polynomial.slope), rng, same(outside, index, 1)),
      secrets.transport[index]?.modulus ?? "",
    ]);
  }
  return out;
}

// One encrypted bit with its disjunctive proof. Unlike the product's own
// routine this accepts a zero nonce and simulated scalars of any size, and it
// can negate one component. Both challenges of such a bit must be even, so the
// simulated one is made even and the witness is redrawn until the real one is.
async function encryptBit(
  key: bigint,
  context: Bytes,
  yes: boolean,
  nonce: bigint,
  witness: bigint,
  simulated: readonly [bigint, bigint],
  widen: readonly [boolean, boolean],
  outside: "pad" | "data" | undefined,
  redraw: () => bigint,
): Promise<BitWire> {
  const v = simulated[1],
    c = outside ? simulated[0] - (simulated[0] % 2n) : simulated[0];
  const member = pow(G, nonce),
    data = (pow(key, nonce) * (yes ? G : 1n)) % P,
    a = outside === "pad" ? P - member : member,
    b = outside === "data" ? P - data : data;
  const fake = commit(G, key, a, yes ? b : (b * inverseG) % P, c, v);
  for (let w = witness; ; w = redraw()) {
    const actual = W.cat(point(pow(G, w)), point(pow(key, w)));
    const total =
      num(
        await bitTag(
          context,
          point(key),
          point(a),
          point(b),
          ...(yes ? [fake, actual] : [actual, fake]),
        ),
      ) % Q;
    const realC = (total + Q - c) % Q;
    if (outside && realC % 2n) continue;
    const real: ProofWire = [scalar(realC), scalar((w + Q - ((realC * nonce) % Q)) % Q)];
    const shown: ProofWire = [scalar(widen[0] ? c + Q : c), scalar(widen[1] ? v + Q : v)];
    return yes ? [[chunks(a), chunks(b)], shown, real] : [[chunks(a), chunks(b)], real, shown];
  }
}

/** A ballot body `[voter, revision, contests]` marking one option per contest. */
export async function ballotBody(
  pin: string,
  key: bigint,
  widths: readonly number[],
  voter: string,
  revision: number,
  marks: readonly number[],
  rng: Rng,
  quirk: Quirk = {},
): Promise<Node[]> {
  const contests: Node[] = [],
    redraw = (): bigint => scalarFrom(rng);
  for (const [i, width] of widths.entries()) {
    const context = W.cat(raw(pin, 32), raw(voter, 256), word(revision), word(i));
    const bits: BitWire[] = [];
    let sum = 0n;
    for (let j = 0; j < width; j++) {
      const widen: [boolean, boolean] = [
        same(quirk.wideChallenge, i, j),
        same(quirk.wideResponse, i, j),
      ];
      const nonce = same(quirk.identityPad, i, j) ? 0n : scalarFrom(rng);
      const witness = scalarFrom(rng);
      // A widened scalar must stay below 2^256 once q is added to it.
      const simulated: [bigint, bigint] = [
        widen[0] ? BigInt(rng.below(189)) : scalarFrom(rng),
        widen[1] ? BigInt(rng.below(189)) : scalarFrom(rng),
      ];
      sum = (sum + nonce) % Q;
      bits.push(
        await encryptBit(
          key,
          await B.hash("selection", context, word(j)),
          marks[i] === j,
          nonce,
          witness,
          simulated,
          widen,
          same(quirk.outsidePad, i, j) ? "pad" : same(quirk.outsideData, i, j) ? "data" : undefined,
          redraw,
        ),
      );
    }
    // A contest that holds a negated component needs an even challenge as well.
    const even = quirk.outsidePad?.[0] === i || quirk.outsideData?.[0] === i;
    for (;;) {
      const w = scalarFrom(rng);
      const c = await B.challenge(
        "one",
        context,
        await B.hash("vector", B.json(bits)),
        point(pow(G, w)),
        point(pow(key, w)),
      );
      if (even && c % 2n) continue;
      contests.push([bits, B.response(c, w, sum)]);
      break;
    }
  }
  return [voter, String(revision), contests];
}

/** The tracker of a ballot body, or undefined if the body is not plain wire JSON. */
export async function trackerOf(pin: string, body: Node | undefined): Promise<string | undefined> {
  const value = body === undefined ? undefined : plain(body);
  if (value === undefined || !isHex(pin, 32)) return undefined;
  return hex(await B.hash("cast", raw(pin, 32), B.json(value)));
}

const keyFor = (world: World, modulus: string | undefined): RsaKey | undefined =>
  world.secrets.people.find((key) => key.modulus === modulus);

/** `[body, signature]` under the voter's own key. */
export async function envelopeFor(
  pin: string,
  body: Node,
  key: RsaKey,
  tweak: PssTweak = {},
): Promise<Node[]> {
  const tracker = await trackerOf(pin, body);
  if (tracker === undefined) throw Error("unsignable-body");
  return [body, signPss(key, raw(tracker, 32), tweak)];
}

/** The digest M that intake signs for one admission. */
export const acceptedDigest = (
  pin: string,
  slot: number,
  time: number,
  tracker: string,
): Promise<Bytes> => B.hash("accepted", raw(pin, 32), word(slot), word(time), raw(tracker, 32));

/** A signed ticket `[pin, slot, time, tracker, signature]`. */
export async function ticketFor(
  pin: string,
  slot: number,
  time: number,
  tracker: string,
  intake: RsaKey,
  tweak: PssTweak = {},
): Promise<Node[]> {
  const signature = signPss(intake, await acceptedDigest(pin, slot, time, tracker), tweak);
  return [pin, String(slot), String(time), tracker, signature];
}

const uint = (text: string | undefined): number | undefined =>
  isDecimal(text) && Number(text) < 2 ** 32 ? Number(text) : undefined;
const isCast = (row: Node): row is Node[] => isList(row) && row[0] === "cast";

/** The close digest D over the tickets of every cast row, in row order. */
export async function closeDigest(pin: string, rows: readonly Node[]): Promise<Bytes | undefined> {
  if (!isHex(pin, 32)) return undefined;
  let head = await B.hash("start", raw(pin, 32)),
    count = 0;
  for (const row of rows.filter(isCast)) {
    const slot = uint(textAt(row, 2, 1)),
      time = uint(textAt(row, 2, 2)),
      tracker = textAt(row, 2, 3);
    if (slot === undefined || time === undefined || !isHex(tracker, 32)) return undefined;
    head = await B.hash("link", head, await acceptedDigest(pin, slot, time, tracker));
    count++;
  }
  return B.hash("close", raw(pin, 32), word(count), head);
}

/** `["close", signatures]` by the listed witnesses, which may repeat or be out of range. */
export function closeRow(
  digest: Bytes,
  witnesses: readonly RsaKey[],
  signers: readonly number[],
  tweak: PssTweak = {},
): Node[] {
  return [
    "close",
    signers.map((i): Node[] => {
      const key = witnesses[i % witnesses.length];
      if (!key) throw Error("no-witness-key");
      return [String(i), signPss(key, digest, tweak)];
    }),
  ];
}

/** Contest widths, blank included, read leniently from a header row. */
export function widthsOf(header: Node | undefined): number[] | undefined {
  const contests = listAt(header, 1, 2);
  if (!contests) return undefined;
  const widths: number[] = [];
  for (const contest of contests) {
    const options = listAt(contest, 1);
    if (!options) return undefined;
    widths.push(options.length + 1);
  }
  return widths;
}

/** The last ballot body of each voter in row order, whatever its revision. */
export function effectiveBodies(rows: readonly Node[]): Node[] {
  const latest = new Map<string, Node>();
  for (const row of rows.filter(isCast)) {
    const body = at(row, 1, 0),
      voter = textAt(body, 0);
    if (body !== undefined && voter !== undefined) latest.set(voter, body);
  }
  return [...latest.values()];
}

/** The column-wise product of the given bodies' ciphertexts. */
export function aggregateOf(
  bodies: readonly Node[],
  widths: readonly number[],
): Ciphertext[] | undefined {
  const size = widths.reduce((sum, width) => sum + width, 0);
  let columns = Array.from({ length: size }, (): Ciphertext => [1n, 1n]);
  try {
    for (const body of bodies) {
      const cast: Ciphertext[] = [];
      for (const [i, width] of widths.entries()) {
        const bits = listAt(body, 2, i, 0);
        if (bits?.length !== width) return undefined;
        for (const bit of bits) cast.push(W.cipher(plain(at(bit, 0) ?? "")));
      }
      columns = columns.map((column, k) => B.product([column, cast[k] ?? [1n, 1n]]));
    }
  } catch {
    // A body whose ciphertexts are not group elements has no aggregate.
    return undefined;
  }
  return columns;
}

/**
 * One guardian's partial decryptions `[index, factors]` with their proofs. The
 * factor of column `outside`, if given, is negated out of the subgroup under a
 * proof redrawn until its challenge is even.
 */
export async function shareFor(
  guardians: readonly Polynomial[],
  index: number,
  close: Bytes,
  aggregate: readonly Ciphertext[],
  rng: Rng,
  outside = -1,
): Promise<Node[]> {
  const secret = shareSecret(guardians, index),
    key = pow(G, secret);
  const factors: Node[] = [];
  for (const [j, [a, b]] of aggregate.entries()) {
    const idle = a === 1n;
    // With no ballots every pad is the identity and so is every power of it.
    const member = idle ? 1n : pow(a, secret),
      d = j === outside ? P - member : member;
    for (;;) {
      const w = scalarFrom(rng);
      const c = await B.challenge(
        "share",
        close,
        word(index % 2 ** 32),
        word(j),
        point(key),
        point(a),
        point(b),
        point(d),
        point(pow(G, w)),
        point(idle ? 1n : pow(a, w)),
      );
      if (j === outside && c % 2n) continue;
      factors.push([chunks(d), B.response(c, w, secret)]);
      break;
    }
  }
  return [String(index), factors];
}

/** Option counts per column for the given bodies, or undefined if a ballot is unknown. */
export function totalsOf(
  world: World,
  trackers: readonly (string | undefined)[],
  widths: readonly number[],
): number[] | undefined {
  const totals = widths.flatMap((width) => Array.from({ length: width }, () => 0));
  for (const tracker of trackers) {
    const marks = tracker === undefined ? undefined : world.marks.get(tracker);
    if (!marks) return undefined;
    let offset = 0;
    for (const [i, width] of widths.entries()) {
      const mark = marks[i];
      if (mark === undefined || mark < 0 || mark >= width) return undefined;
      totals[offset + mark] = (totals[offset + mark] ?? 0) + 1;
      offset += width;
    }
  }
  return totals;
}

/** How far back a repair starts. Each stage also redoes every later one. */
export type RepairFrom = "pin" | "tickets" | "close" | "tally";
const stages: readonly RepairFrom[] = ["pin", "tickets", "close", "tally"];

/**
 * Re-sign a record from `from` onwards, treating every cast row as admitted in
 * the order written. Returns what was redone. A stage that cannot be redone,
 * because an edit left its inputs unreadable, is skipped and named.
 */
export async function repair(
  board: Board,
  from: RepairFrom,
  rng: Rng,
  envelopes: readonly number[] = [],
): Promise<string> {
  const world = board.world;
  if (!world) return "no keys";
  const start = stages.indexOf(from),
    done: string[] = [];
  const header = board.rows[0];
  if (start <= 0) {
    const config = plain(at(header, 1) ?? "");
    if (config === undefined) return "header unreadable";
    board.pin = await B.pinFor(config);
    done.push("pin");
  }
  if (!isHex(board.pin, 32)) return "pin unusable";
  for (const index of envelopes) {
    const row = board.rows[index],
      body = at(row, 1, 0),
      key = keyFor(world, textAt(body, 0));
    if (!isList(row) || body === undefined || !key || plain(body) === undefined) continue;
    row[1] = await envelopeFor(board.pin, body, key);
    done.push("envelope " + index);
  }
  if (start <= 1) {
    let tickets = 0;
    for (const row of board.rows.filter(isCast)) {
      const slot = uint(textAt(row, 2, 1)),
        time = uint(textAt(row, 2, 2)),
        tracker = await trackerOf(board.pin, at(row, 1, 0));
      if (slot === undefined || time === undefined || tracker === undefined) continue;
      row[2] = await ticketFor(board.pin, slot, time, tracker, world.secrets.intake);
      tickets++;
    }
    done.push(tickets + " tickets");
  }
  const digest = await closeDigest(board.pin, board.rows);
  if (!digest) return [...done, "close unreadable"].join(", ");
  if (start <= 2) {
    const index = board.rows.findIndex((row) => isList(row) && row[0] === "close");
    if (index >= 0) {
      board.rows[index] = closeRow(digest, world.secrets.witnesses, world.signers);
      done.push("close");
    }
  }
  const index = board.rows.findIndex((row) => isList(row) && row[0] === "tally");
  const widths = widthsOf(header);
  if (index < 0 || !widths) return [...done, "tally unreadable"].join(", ");
  const bodies = effectiveBodies(board.rows);
  const aggregate = aggregateOf(bodies, widths);
  const trackers: (string | undefined)[] = [];
  for (const body of bodies) trackers.push(await trackerOf(board.pin, body));
  const totals = totalsOf(world, trackers, widths);
  if (!aggregate || !totals) return [...done, "tally unreadable"].join(", ");
  const shares: Node[] = [];
  for (const guardian of world.pair)
    shares.push(await shareFor(world.secrets.guardians, guardian, digest, aggregate, rng));
  board.rows[index] = ["tally", shares, totals.map(String)];
  done.push("tally");
  return done.join(", ");
}
