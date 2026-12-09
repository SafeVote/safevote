import {
  appendFileSync,
  closeSync,
  constants,
  copyFileSync,
  mkdirSync,
  openSync,
  readSync,
  writeFileSync,
  existsSync,
  unlinkSync,
  linkSync,
} from "node:fs";
import { join } from "node:path";
import {
  B,
  W,
  read,
  save,
  verify,
  audit,
  signature,
  privateKey,
  publicKey,
  type Aggregate,
  type AuditMode,
  type AuditSummaries,
  type BoxTrust,
  type ConfigWire,
  type Election,
  type GuardianWire,
  type Need,
  type QuorumSignature,
  type RecountSummary,
  type Share,
} from "./shared.ts";
import {
  contribute,
  distribute,
  receive,
  release,
  type GuardianAnnouncement,
  type GuardianKey,
} from "./guardians.ts";
import { openIntake, checkFrozen } from "./intake.ts";
import { withWitness, withTerminalBoard, requirePrefix } from "./witness-state.ts";
// oxlint-disable-next-line import/no-unassigned-import -- this classic script registers the SafeVoteCount global
import "./recount.ts";
const need: Need = B.need;
const now = (): number => Math.floor(Date.now() / 1000);
const mkdir = (dir: string): void => mkdirSync(dir, { mode: 0o700 });
const label = (s: string): string => W.hex(B.utf8(s));
const isList = (value: unknown): value is unknown[] => Array.isArray(value);
const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const isText = (value: unknown): value is string => typeof value === "string";

/** The readable ballot definition, before its labels are hex-encoded into the configuration. */
export type Manifest = { title: string; contests: [name: string, choices: string[]][] };
export type RehearsalOptions = {
  start?: number;
  seconds?: number;
  manifest?: Manifest;
  registered?: readonly string[];
  participants?: number;
  epoch?: string;
};
export type Assembled = { e: Election; roll: string[]; trust: BoxTrust };
/** A guardian's share file: its key bound to the election pin. */
export type GuardianFile = GuardianKey & { pin: string };

export function manifestOf(value: unknown): Manifest {
  need(isRecord(value), "invalid-manifest");
  const { title, contests } = value;
  need(isText(title) && isList(contests), "invalid-manifest");
  return {
    title,
    contests: contests.map((contest): [string, string[]] => {
      const [name, choices] = isList(contest) ? contest : [];
      need(isText(name) && isList(choices) && choices.every(isText), "invalid-manifest");
      return [name, choices];
    }),
  };
}
export function rollOf(value: unknown): string[] {
  need(isList(value) && value.every(isText), "invalid-roll");
  return value;
}
function guardianFile(value: unknown): GuardianFile {
  need(isRecord(value), "wrong-guardian-key");
  const { pin, id, secret } = value;
  need(isText(pin) && typeof id === "number" && isText(secret), "wrong-guardian-key");
  return { pin, id, secret };
}
export const sample: Manifest = {
  title: "Cedar County rehearsal",
  contests: [
    ["Representative", ["River Chen", "Alex Taylor", "Morgan Reed"]],
    ["Library improvement measure", ["Yes", "No"]],
  ],
};

export async function assemble(
  epoch: string,
  manifest: Manifest,
  start: number,
  seconds: number,
  registered: readonly string[],
  peers: readonly GuardianAnnouncement[],
  intake: string,
  witnesses: readonly string[],
): Promise<Assembled> {
  need(Number.isInteger(start) && Number.isInteger(seconds) && seconds > 0, "invalid-window");
  need(
    peers.length === 3 && peers.every((p, i) => p.epoch === epoch && p.i === i + 1),
    "invalid-guardian-roster",
  );
  const roll = registered.toSorted();
  need(roll.length > 0 && new Set(roll).size === roll.length, "duplicate-or-empty-roll");
  let h = await B.empty();
  // The roll hash chains each key onto the last.
  for (const key of roll) h = await B.addKey(h, key);
  const cfg: ConfigWire = [
    epoch,
    label(manifest.title),
    manifest.contests.map(([s, opts]) => [label(s), opts.map(label)]),
    String(start),
    String(start + seconds),
    String(roll.length),
    W.hex(h),
    peers.map((p): GuardianWire => [...p.commitments, p.transport]),
    intake,
    [...witnesses],
  ];
  const pin = await B.pinFor(cfg),
    trust: BoxTrust = [pin, cfg];
  verify("box-config", trust, []);
  const e = await B.election(pin, cfg);
  need(
    roll.every((key) => !e.keys.includes(key)),
    "role-key-on-roll",
  );
  return { e, roll, trust };
}

// A rehearsal convenience. No operator should possess all of these files in a real ceremony.
export async function setup(
  dir: string,
  {
    start = now(),
    seconds = 600,
    manifest = sample,
    registered,
    participants = 3,
    epoch = W.hex(B.random(32)),
  }: RehearsalOptions = {},
): Promise<{ pin: string; stop: number }> {
  need(
    Number.isSafeInteger(seconds) && seconds >= 1 && start + seconds < 2 ** 32,
    "invalid-duration",
  );
  mkdir(dir);
  for (const d of ["voters", "guardians", "witnesses", "intake", "public"]) mkdir(join(dir, d));
  const root = join(dir, "intake");
  const credentials: string[] = [];
  if (!registered) {
    for (let i = 1; i <= participants; i++) {
      const pass = W.hex(B.random(12));
      // One passphrase derivation at a time, in voter order.
      const file = await B.register(pass);
      save(join(dir, "voters", i + ".json"), file);
      writeFileSync(join(dir, "voters", i + ".pass"), pass + "\n", { mode: 0o600, flag: "wx" });
      credentials.push(file[1]);
    }
  }
  const actors = await Promise.all([1, 2, 3].map((i) => contribute(epoch, i)));
  const peers = actors.map((a) => a.announcement);
  const encrypted = await Promise.all(actors.map((a) => distribute(a.local, peers)));
  const shares = await Promise.all(
    actors.map((a, i) =>
      receive(
        a.local,
        peers,
        // Each sender's delivery addressed to guardian i + 1.
        encrypted.flatMap((out) => out.slice(i, i + 1)),
      ),
    ),
  );
  const intake = privateKey(),
    witnesses = Array.from({ length: 4 }, privateKey);
  const { e, roll, trust } = await assemble(
    epoch,
    manifest,
    start,
    seconds,
    registered ?? credentials,
    peers,
    publicKey(intake),
    witnesses.map(publicKey),
  );
  const pin = e.pin;
  for (const share of shares) {
    need(
      W.pow(W.G, W.num(W.raw(share.secret, 32))) === B.shareKey(e, share.id),
      "wrong-guardian-key",
    );
    save(join(dir, "guardians", share.id + ".json"), { pin, ...share });
  }
  witnesses.forEach((key, i) => save(join(dir, "witnesses", i + 1 + ".json"), { pin, i, key }));
  save(join(root, "key.json"), intake);
  save(join(root, "election.json"), trust);
  save(join(root, "roll.json"), roll);
  save(join(dir, "public", "election.json"), trust);
  writeFileSync(join(dir, "public", "fingerprint.txt"), pin + "\n", { mode: 0o600, flag: "wx" });
  const db = await openIntake(root, undefined, true);
  db.close();
  return { pin, stop: e.stop };
}

function header(file: string): unknown {
  const fd = openSync(file, "r");
  try {
    const buf = Buffer.alloc(1048577);
    const n = readSync(fd, buf, 0, buf.length, 0),
      end = buf.subarray(0, n).indexOf(10);
    need(end > 0, "invalid-header");
    const row: unknown = JSON.parse(buf.toString("utf8", 0, end));
    return isList(row) ? row[1] : undefined;
  } finally {
    closeSync(fd);
  }
}
function appendVerified<Mode extends AuditMode>(
  pin: string,
  input: string,
  out: string,
  row: unknown,
  mode: Mode,
): AuditSummaries[Mode] {
  const tmp = out + "." + W.hex(B.random(12)) + ".tmp";
  copyFileSync(input, tmp, constants.COPYFILE_EXCL);
  try {
    appendFileSync(tmp, JSON.stringify(row) + "\n", { flush: true });
    const result = audit(mode, pin, tmp);
    linkSync(tmp, out);
    return result;
  } finally {
    unlinkSync(tmp);
  }
}
export async function witness(
  keyFile: string,
  board: string,
  clock: () => number = now,
): Promise<QuorumSignature> {
  return withWitness(keyFile, async ({ witness: { pin, i, key }, prior, close }) =>
    withTerminalBoard(board, prior, async (snapshot) => {
      const result = audit("inspect", pin, snapshot);
      const e = await B.election(pin, header(snapshot));
      need(clock() >= e.stop && e.witnesses[i] === publicKey(key), "wrong-witness-or-time");
      if (prior) await requirePrefix(snapshot, e.eligible, result.admissions, prior);
      await close(result.close);
      return [String(i), signature(key, W.raw(result.close, 32))];
    }),
  );
}
/** Appends the close row. Lean checks the signatures before the sealed file is linked into place. */
export function seal(
  pin: string,
  board: string,
  out: string,
  signatures: readonly unknown[],
): Aggregate {
  return appendVerified(pin, board, out, ["close", signatures], "aggregate");
}
export async function decrypt(
  keyFile: string,
  sealed: string,
  clock: () => number = now,
): Promise<Share> {
  const guardian = guardianFile(read(keyFile)),
    agg = audit("aggregate", guardian.pin, sealed);
  const e = await B.election(guardian.pin, header(sealed));
  need(clock() >= e.stop, "still-open");
  const lock = keyFile + ".close";
  if (!existsSync(lock)) save(lock, agg.close);
  need(read(lock) === agg.close, "conflicting-close");
  return release(e, agg, guardian);
}
/** Appends the tally row. Both recounts check the shares before the result is linked into place. */
export async function tally(
  pin: string,
  sealed: string,
  out: string,
  shares: readonly unknown[],
): Promise<RecountSummary> {
  const agg = audit("aggregate", pin, sealed);
  const e = await B.election(pin, header(sealed));
  const counts = await SafeVoteCount.tabulate(e, agg, shares);
  return appendVerified(pin, sealed, out, ["tally", shares, counts], "recount");
}
export function publish(root: string, file: string): RecountSummary {
  const pin = W.digits(W.arr(read(join(root, "election.json")), 2)[0], 32);
  const tmp = join(root, W.hex(B.random(12)) + ".tmp");
  copyFileSync(file, tmp, constants.COPYFILE_EXCL);
  try {
    const summary = audit("recount", pin, tmp);
    checkFrozen(root, summary);
    linkSync(tmp, join(root, "result.ndjson"));
    return summary;
  } finally {
    unlinkSync(tmp);
  }
}
export async function finish(dir: string, clock: () => number = now): Promise<RecountSummary> {
  const root = join(dir, "intake"),
    out = join(dir, "public");
  const db = await openIntake(root, clock);
  const pin = db.e.pin;
  const board = join(out, "board.ndjson"),
    sealed = join(out, "sealed.ndjson"),
    final = join(out, "result.ndjson");
  try {
    if (!existsSync(board)) db.freeze(board);
  } finally {
    db.close();
  }
  if (!existsSync(sealed)) {
    const sigs = await Promise.all(
      [1, 2, 3].map((i) => witness(join(dir, "witnesses", i + ".json"), board, clock)),
    );
    seal(pin, board, sealed, sigs);
  }
  if (!existsSync(final)) {
    const shares = await Promise.all(
      [1, 3].map((i) => decrypt(join(dir, "guardians", i + ".json"), sealed, clock)),
    );
    await tally(pin, sealed, final, shares);
  }
  return publish(root, final);
}
