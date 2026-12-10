// The valid records every fuzz case starts from. Each is built once per run
// from the seed alone: synthetic keys, real encryption and real proofs, through
// the same configuration step the product uses. The committed public sample is
// added as a record whose secrets nobody holds.
import { readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { W } from "../../remote/shared.ts";
import type { GuardianAnnouncement } from "../../remote/guardians.ts";
import { assemble, sample, type Manifest } from "../../remote/operations.ts";
import { rngFor, type Rng } from "./prng.ts";
import { generateKey, type RsaKey } from "./rsa.ts";
import {
  aggregateOf,
  ballotBody,
  closeDigest,
  closeRow,
  commitment,
  electionKey,
  effectiveBodies,
  envelopeFor,
  scalarFrom,
  shareFor,
  ticketFor,
  totalsOf,
  trackerOf,
  type Polynomial,
  type Quirk,
  type Secrets,
  type World,
} from "./forge.ts";
import { fieldsOf, integerOf, listOf, parsed, textOf } from "./read.ts";
import { nodeOf, parseRow, serialize, type Node } from "./wire.ts";

/** The fields of a recount that do not depend on a receipt. */
export interface Summary {
  electionPin: string;
  close: string;
  admissions: number;
  turnout: number;
  totals: number[];
}
/** A ballot whose choices the fuzzer knows. */
export interface KnownBallot {
  /** Why this ballot exists: "cast" for a row of the record, otherwise the spare's role. */
  role: string;
  /** Index into `Secrets.people`. */
  person: number;
  revision: number;
  marks: number[];
  tracker: string;
  /** `[body, signature]`. */
  envelope: Node;
}
/** What only the authorities of a generated election know. */
export interface Inside {
  secrets: Secrets;
  /** The cast ballots in record order, then spare ballots that are in no row. */
  ballots: KnownBallot[];
  signers: number[];
  pair: number[];
  start: number;
  stop: number;
}
/** One valid record and what both verifiers must say about it. */
export interface Base {
  name: string;
  pin: string;
  /** Canonical JSON lines: header, keys, casts, close, tally. */
  rows: string[];
  /** The receipt of each cast row, as a JSON line. */
  receipts: string[];
  /** The verdict a recount must give each receipt. */
  outcomes: string[];
  summary: Summary;
  inside: Inside | undefined;
}
/** What a case plan may know about a base before it is built. */
export interface BaseInfo {
  name: string;
  /** Relative share of cases. Cheap records get more. */
  weight: number;
  casts: number;
  /** How many receipts come with the record. */
  receipts: number;
  /** Whether signing keys and guardian secrets are available. */
  generated: boolean;
  /** Whether spare ballots are available. */
  spares: boolean;
  /** Total encrypted columns, which sets the cost of a full recount. */
  width: number;
}
/** The synthetic keys shared by every generated election under one seed. */
export interface KeyPool {
  intake: RsaKey;
  witnesses: RsaKey[];
  transport: RsaKey[];
  people: RsaKey[];
}

interface Spec {
  name: string;
  weight: number;
  manifest: Manifest;
  start: number;
  seconds: number;
  /** People on the roll, as indexes into the key pool. */
  enrolled: number[];
  /** Further roll entries that only have the shape of a modulus and never vote. */
  absentees: number;
  casts: [person: number, offset: number, marks: number[]][];
  signers: number[];
  pair: [number, number];
  spares: boolean;
}

const yesNo: Manifest = { title: "Fuzz measure", contests: [["Measure", ["Yes", "No"]]] };
const options = (count: number): string[] =>
  Array.from({ length: count }, (_, i) => "Option " + (i + 1));
const strangers = [6, 7];
/** Keys in the shared pool: one intake, four witnesses, three transport, eight people. */
export const poolSize = 16;

// Widths, turnout, revisions, guardian pairs, witness counts and time windows all
// vary. Cost rises with columns times ballots, so the large records are rarer.
const specs: readonly Spec[] = [
  {
    name: "empty-minimal",
    weight: 16,
    manifest: yesNo,
    start: 1700000000,
    seconds: 600,
    enrolled: [0],
    absentees: 0,
    casts: [],
    signers: [0, 1, 2],
    pair: [1, 2],
    spares: true,
  },
  {
    name: "empty-sample",
    weight: 6,
    manifest: sample,
    start: 1700000000,
    seconds: 600,
    enrolled: [0, 1, 2],
    absentees: 2,
    casts: [],
    signers: [0, 1, 2, 3],
    pair: [1, 3],
    spares: false,
  },
  {
    name: "one-voter",
    weight: 16,
    manifest: yesNo,
    start: 1700000000,
    seconds: 600,
    enrolled: [0],
    absentees: 0,
    casts: [[0, 5, [1]]],
    signers: [1, 2, 3],
    pair: [2, 3],
    spares: true,
  },
  {
    name: "replacement",
    weight: 14,
    manifest: yesNo,
    start: 1700000000,
    seconds: 600,
    enrolled: [0, 1, 2],
    absentees: 1,
    casts: [
      [0, 10, [0]],
      [1, 10, [2]],
      [0, 42, [1]],
    ],
    signers: [3, 2, 1, 0],
    pair: [3, 1],
    spares: true,
  },
  {
    // Two contests of equal width, so a whole contest can be moved to the other.
    name: "two-contests",
    weight: 8,
    manifest: {
      title: "Fuzz two contests",
      contests: [
        ["Mayor", ["Ada", "Ben"]],
        ["Clerk", ["Cy", "Di"]],
      ],
    },
    start: 1700000000,
    seconds: 600,
    enrolled: [1, 4],
    absentees: 0,
    casts: [
      [4, 100, [0, 2]],
      [1, 100, [1, 1]],
      [4, 101, [2, 0]],
    ],
    signers: [0, 1, 2],
    pair: [3, 2],
    spares: true,
  },
  {
    name: "interleaved",
    weight: 2,
    manifest: sample,
    start: 1700000000,
    seconds: 600,
    enrolled: [0, 1, 2, 3],
    absentees: 0,
    casts: [
      [0, 1, [0, 1]],
      [1, 2, [1, 2]],
      [0, 3, [2, 0]],
      [2, 3, [3, 2]],
      [0, 7, [1, 1]],
      [1, 9, [0, 0]],
    ],
    signers: [0, 2, 3],
    pair: [1, 2],
    spares: true,
  },
  {
    name: "three-contests",
    weight: 2,
    manifest: {
      title: "Fuzz three contests",
      contests: [
        ["First", ["A", "B"]],
        ["Second", options(4)],
        ["Third", ["A", "B"]],
      ],
    },
    start: 1700000000,
    seconds: 600,
    enrolled: [1, 2],
    absentees: 0,
    casts: [
      [1, 0, [0, 4, 2]],
      [2, 0, [1, 0, 0]],
      [2, 599, [2, 3, 1]],
    ],
    signers: [0, 1, 3],
    pair: [2, 1],
    spares: false,
  },
  {
    name: "wide-contest",
    weight: 1,
    manifest: { title: "Fuzz wide contest", contests: [["Council", options(31)]] },
    start: 1700000000,
    seconds: 600,
    enrolled: [0, 1],
    absentees: 0,
    casts: [[1, 300, [30]]],
    signers: [0, 1, 2, 3],
    pair: [1, 3],
    spares: false,
  },
  {
    name: "widest-empty",
    weight: 1,
    manifest: {
      title: "Fuzz widest ballot",
      contests: [1, 2, 3, 4].map((i): [string, string[]] => ["Contest " + i, options(31)]),
    },
    start: 1700000000,
    seconds: 600,
    enrolled: [2],
    absentees: 0,
    casts: [],
    signers: [1, 2, 3],
    pair: [2, 3],
    spares: false,
  },
  {
    name: "sixteen-contests",
    weight: 1,
    manifest: {
      title: "Fuzz sixteen contests",
      contests: Array.from({ length: 16 }, (_, i): [string, string[]] => [
        "Measure " + (i + 1),
        ["Yes", "No"],
      ]),
    },
    start: 1700000000,
    seconds: 600,
    enrolled: [3, 4],
    absentees: 0,
    casts: [],
    signers: [0, 1, 2],
    pair: [1, 2],
    spares: false,
  },
  {
    // Times at the top of the unsigned 32-bit range, two of them equal.
    name: "last-seconds",
    weight: 8,
    manifest: yesNo,
    start: 4294967000,
    seconds: 295,
    enrolled: [4, 5],
    absentees: 0,
    casts: [
      [4, 0, [2]],
      [5, 0, [0]],
      [5, 294, [1]],
    ],
    signers: [0, 1, 2, 3],
    pair: [2, 3],
    spares: true,
  },
  {
    // A window of one second that starts at zero and crosses nothing.
    name: "first-second",
    weight: 8,
    manifest: yesNo,
    start: 0,
    seconds: 1,
    enrolled: [5],
    absentees: 0,
    casts: [[5, 0, [0]]],
    signers: [0, 1, 3],
    pair: [1, 3],
    spares: true,
  },
  {
    // A window across 2^31, with three revisions from one voter.
    name: "signed-boundary",
    weight: 8,
    manifest: yesNo,
    start: 2147483600,
    seconds: 100,
    enrolled: [2, 3],
    absentees: 3,
    casts: [
      [3, 47, [0]],
      [3, 48, [1]],
      [3, 48, [2]],
    ],
    signers: [2, 1, 0],
    pair: [1, 2],
    spares: true,
  },
];

const widthOf = (manifest: Manifest): number =>
  manifest.contests.reduce((sum, [, choices]) => sum + choices.length + 1, 0);

// Receipt files of a public example are named after the verdict they must get.
const receiptNames = ["superseded", "counted"];

/** The committed public sample, relative to the repository root. */
export const sampleDirectory = "examples/box-1";

/** Every base a plan may choose, generated ones first, without building any. */
export function catalogue(examples: readonly string[]): BaseInfo[] {
  return [
    ...specs.map((spec): BaseInfo => ({
      name: spec.name,
      weight: spec.weight,
      casts: spec.casts.length,
      receipts: spec.casts.length,
      generated: true,
      spares: spec.spares,
      width: widthOf(spec.manifest),
    })),
    ...examples.map((directory): BaseInfo => {
      const lines = readFileSync(join(directory, "record.ndjson"), "utf8").split("\n");
      return {
        name: "example:" + directory,
        weight: 5,
        casts: lines.filter((line) => line.startsWith('["cast",')).length,
        receipts: receiptNames.filter((name) => existsSync(join(directory, name + ".json"))).length,
        generated: false,
        spares: false,
        width: 0,
      };
    }),
  ];
}

/** Key `index` of the shared pool for a seed. */
export const poolKey = (seed: number, index: number): RsaKey =>
  generateKey(rngFor(seed, "key", index));

export function poolOf(keys: readonly RsaKey[]): KeyPool {
  if (keys.length !== poolSize) throw Error("incomplete-key-pool");
  return {
    intake: keys[0] ?? failed("intake key"),
    witnesses: keys.slice(1, 5),
    transport: keys.slice(5, 8),
    people: keys.slice(8),
  };
}
function failed(what: string): never {
  throw Error("missing-" + what);
}

// A modulus-shaped value nobody holds a key for: top bit and low bit set.
function absentee(rng: Rng): string {
  const bytes = rng.bytes(256);
  bytes[0] = (bytes[0] ?? 0) | 0x80;
  bytes[255] = (bytes[255] ?? 0) | 1;
  return W.hex(bytes);
}
const randomMarks = (rng: Rng, manifest: Manifest): number[] =>
  manifest.contests.map(([, choices]) => rng.below(choices.length + 1));

/** The marks registry and signing choices an insider edit starts from. */
export function worldOf(base: Base): World | undefined {
  const inside = base.inside;
  if (!inside) return undefined;
  return {
    secrets: structuredClone(inside.secrets),
    marks: new Map(inside.ballots.map((ballot) => [ballot.tracker, ballot.marks])),
    signers: [...inside.signers],
    pair: [...inside.pair],
  };
}

/** A bounded, low-turnout record whose roll alone crosses the single-line limit.
 * Keep it out of the ordinary fuzz distribution. Only the two voters who cast need secrets. */
export function buildStreamedRoll(seed: number, pool: KeyPool): Promise<Base> {
  const spec = specs.find((candidate) => candidate.name === "replacement");
  if (!spec) throw Error("missing-replacement-fixture");
  return buildGenerated(
    seed,
    { ...spec, absentees: 2048 - spec.enrolled.length, spares: false },
    pool,
  );
}

async function buildGenerated(seed: number, spec: Spec, pool: KeyPool): Promise<Base> {
  const rng = (...path: (string | number)[]): Rng => rngFor(seed, "base", spec.name, ...path);
  const epoch = W.hex(rng("epoch").bytes(32));
  const guardians = [0, 1, 2].map((i): Polynomial => ({
    constant: W.scalar(scalarFrom(rng("constant", i))),
    slope: W.scalar(scalarFrom(rng("slope", i))),
  }));
  const secrets: Secrets = { ...pool, guardians };
  const peers: GuardianAnnouncement[] = [];
  for (const [index, polynomial] of guardians.entries()) {
    const proofs = rng("knowledge", index);
    peers.push({
      i: index + 1,
      epoch,
      commitments: [
        await commitment(epoch, index + 1, 0, BigInt("0x" + polynomial.constant), proofs),
        await commitment(epoch, index + 1, 1, BigInt("0x" + polynomial.slope), proofs),
      ],
      transport: pool.transport[index]?.modulus ?? failed("transport key"),
    });
  }
  const person = (index: number): RsaKey => pool.people[index] ?? failed("voting key");
  const absent = rng("absentees");
  const registered = [
    ...spec.enrolled.map((index) => person(index).modulus),
    ...Array.from({ length: spec.absentees }, () => absentee(absent)),
  ];
  // The product's own configuration step: it sorts the roll, derives the pin and
  // has both verifiers accept the configuration before anything is built on it.
  const { e, roll, trust } = await assemble(
    epoch,
    spec.manifest,
    spec.start,
    spec.seconds,
    registered,
    peers,
    pool.intake.modulus,
    pool.witnesses.map((key) => key.modulus),
  );
  const [pin, config] = trust;
  if (e.key !== electionKey(guardians)) throw Error("unexpected-election-key");
  const widths = e.contests.map((contest) => contest.choices.length);
  const ballots: KnownBallot[] = [];
  const known = async (
    role: string,
    index: number,
    revision: number,
    marks: number[],
    quirk?: Quirk,
  ): Promise<KnownBallot> => {
    const key = person(index);
    const body = await ballotBody(
      pin,
      e.key,
      widths,
      key.modulus,
      revision,
      marks,
      rng("ballot", ballots.length),
      quirk,
    );
    const tracker = (await trackerOf(pin, body)) ?? failed("tracker");
    const ballot: KnownBallot = {
      role,
      person: index,
      revision,
      marks,
      tracker,
      envelope: await envelopeFor(pin, body, key),
    };
    ballots.push(ballot);
    return ballot;
  };
  const rows: Node[] = [["sv-box-1", nodeOf(config)], ...roll.map((key): Node => ["key", key])];
  const receipts: string[] = [];
  const revisions = new Map<number, number>();
  for (const [slot, [index, offset, marks]] of spec.casts.entries()) {
    const revision = (revisions.get(index) ?? 0) + 1;
    revisions.set(index, revision);
    const ballot = await known("cast", index, revision, marks);
    const ticket = await ticketFor(pin, slot, spec.start + offset, ballot.tracker, pool.intake);
    receipts.push(serialize(ticket));
    rows.push(["cast", ballot.envelope, ticket]);
  }
  const world: World = {
    secrets,
    marks: new Map(ballots.map((ballot) => [ballot.tracker, ballot.marks])),
    signers: spec.signers,
    pair: spec.pair,
  };
  const digest = (await closeDigest(pin, rows)) ?? failed("close digest");
  rows.push(closeRow(digest, pool.witnesses, spec.signers));
  const bodies = effectiveBodies(rows);
  const counted: string[] = [];
  for (const body of bodies) counted.push((await trackerOf(pin, body)) ?? failed("tracker"));
  const aggregate = aggregateOf(bodies, widths) ?? failed("aggregate"),
    totals = totalsOf(world, counted, widths) ?? failed("totals");
  const shares: Node[] = [];
  for (const guardian of spec.pair)
    shares.push(await shareFor(guardians, guardian, digest, aggregate, rng("share", guardian)));
  rows.push(["tally", shares, totals.map(String)]);
  const outcomes = spec.casts.map((_, slot) =>
    counted.includes(ballots[slot]?.tracker ?? "") ? "counted" : "superseded",
  );
  if (spec.spares) {
    const draw = rng("spares");
    const marks = (): number[] => randomMarks(draw, spec.manifest);
    const voted = spec.casts[0]?.[0],
      idle = spec.enrolled.find((index) => !revisions.has(index));
    if (voted !== undefined) {
      const last = revisions.get(voted) ?? 0;
      await known("next", voted, last + 1, marks());
      await known("gap", voted, last + 2, marks());
      await known("rival", voted, last, marks());
      await known("repeat-first", voted, 1, marks());
    }
    const fresh = idle ?? strangers[1] ?? failed("stranger");
    await known(idle === undefined ? "stranger-first" : "first", fresh, 1, marks());
    await known("late-start", fresh, 2, marks());
    await known("zero", fresh, 0, marks());
    await known("stranger", strangers[0] ?? failed("stranger"), 1, marks());
    const again = voted ?? fresh,
      revision = (revisions.get(again) ?? 0) + 1,
      edge = (widths[0] ?? 1) - 1;
    await known("identity-pad", again, revision, marks(), { identityPad: [0, 0] });
    // The widened scalar must sit in a simulated branch, so option 0 is unmarked
    // in the first ballot and the blank is unmarked in the second.
    await known("wide-challenge", again, revision, [edge, ...marks().slice(1)], {
      wideChallenge: [0, 0],
    });
    await known("wide-response", again, revision, [0, ...marks().slice(1)], {
      wideResponse: [0, edge],
    });
    // One component outside the subgroup, under proofs that all verify.
    await known("outside-pad", again, revision, marks(), { outsidePad: [0, 0] });
    await known("outside-data", again, revision, marks(), { outsideData: [0, edge] });
  }
  return {
    name: spec.name,
    pin,
    rows: rows.map(serialize),
    receipts,
    outcomes,
    summary: {
      electionPin: pin,
      close: W.hex(digest),
      admissions: spec.casts.length,
      turnout: bodies.length,
      totals,
    },
    inside: {
      secrets,
      ballots,
      signers: spec.signers,
      pair: spec.pair,
      start: spec.start,
      stop: spec.start + spec.seconds,
    },
  };
}

// A public record directory in the layout of examples/box-1.
function loadExample(directory: string): Base {
  const read = (name: string): string => readFileSync(join(directory, name), "utf8");
  const rows = read("record.ndjson").trimEnd().split("\n");
  const pin = read("fingerprint.txt").trim();
  const expected = fieldsOf(parsed(read("expected.json")));
  const { close, admissions, turnout, totals } = expected;
  if (
    typeof close !== "string" ||
    typeof admissions !== "number" ||
    typeof turnout !== "number" ||
    !Array.isArray(totals)
  )
    throw Error("unreadable-example");
  const receipts: string[] = [],
    outcomes: string[] = [];
  for (const outcome of receiptNames) {
    if (!existsSync(join(directory, outcome + ".json"))) continue;
    receipts.push(serialize(parseRow(read(outcome + ".json"))));
    outcomes.push(outcome);
  }
  for (const row of rows) parseRow(row);
  return {
    name: "example:" + directory,
    pin,
    rows,
    receipts,
    outcomes,
    summary: {
      electionPin: pin,
      close,
      admissions,
      turnout,
      totals: totals.map((total) => Number(total)),
    },
    inside: undefined,
  };
}

/** Base `index` of the catalogue, built from the seed and the shared keys. */
export async function buildBase(
  seed: number,
  index: number,
  examples: readonly string[],
  pool: KeyPool,
): Promise<Base> {
  const spec = specs[index];
  if (spec) return buildGenerated(seed, spec, pool);
  const directory = examples[index - specs.length];
  if (directory === undefined) throw Error("no-such-base");
  return loadExample(directory);
}

/** A synthetic key read back from JSON. */
export function keyOf(value: unknown): RsaKey {
  const key = fieldsOf(value);
  return {
    modulus: textOf(key["modulus"]),
    p: textOf(key["p"]),
    q: textOf(key["q"]),
    dp: textOf(key["dp"]),
    dq: textOf(key["dq"]),
    qInverse: textOf(key["qInverse"]),
  };
}

function insideOf(value: unknown): Inside {
  const inside = fieldsOf(value),
    secrets = fieldsOf(inside["secrets"]);
  return {
    secrets: {
      intake: keyOf(secrets["intake"]),
      witnesses: listOf(secrets["witnesses"], keyOf),
      transport: listOf(secrets["transport"], keyOf),
      people: listOf(secrets["people"], keyOf),
      guardians: listOf(secrets["guardians"], (entry): Polynomial => {
        const polynomial = fieldsOf(entry);
        return { constant: textOf(polynomial["constant"]), slope: textOf(polynomial["slope"]) };
      }),
    },
    ballots: listOf(inside["ballots"], (entry): KnownBallot => {
      const ballot = fieldsOf(entry);
      return {
        role: textOf(ballot["role"]),
        person: integerOf(ballot["person"]),
        revision: integerOf(ballot["revision"]),
        marks: listOf(ballot["marks"], integerOf),
        tracker: textOf(ballot["tracker"]),
        envelope: nodeOf(ballot["envelope"]),
      };
    }),
    signers: listOf(inside["signers"], integerOf),
    pair: listOf(inside["pair"], integerOf),
    start: integerOf(inside["start"]),
    stop: integerOf(inside["stop"]),
  };
}

/** A base read back from the JSON that `JSON.stringify` made of it. */
export function baseOf(value: unknown): Base {
  const base = fieldsOf(value),
    summary = fieldsOf(base["summary"]);
  return {
    name: textOf(base["name"]),
    pin: textOf(base["pin"]),
    rows: listOf(base["rows"], textOf),
    receipts: listOf(base["receipts"], textOf),
    outcomes: listOf(base["outcomes"], textOf),
    summary: {
      electionPin: textOf(summary["electionPin"]),
      close: textOf(summary["close"]),
      admissions: integerOf(summary["admissions"]),
      turnout: integerOf(summary["turnout"]),
      totals: listOf(summary["totals"], integerOf),
    },
    inside: base["inside"] === undefined ? undefined : insideOf(base["inside"]),
  };
}
