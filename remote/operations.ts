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
import { B, W, read, save, verify, audit, signature, privateKey, publicKey } from "./shared.ts";
import { contribute, distribute, receive, release } from "./guardians.ts";
import { openIntake, checkFrozen } from "./intake.ts";
import { withWitness, withTerminalBoard, requirePrefix } from "./witness-state.ts";
import "./recount.ts";
const { need } = B;
const now = () => Math.floor(Date.now() / 1000);
const mkdir = (dir) => mkdirSync(dir, { mode: 0o700 });
const label = (s) => W.hex(B.utf8(s));
export type Manifest = { title: string; contests: [string, string[]][] };
type RehearsalOptions = {
  start?: number;
  seconds?: number;
  manifest?: Manifest;
  registered?: string[];
  participants?: number;
  epoch?: string;
};
export const sample: Manifest = {
  title: "Cedar County rehearsal",
  contests: [
    ["Representative", ["River Chen", "Alex Taylor", "Morgan Reed"]],
    ["Library improvement measure", ["Yes", "No"]],
  ],
};

export async function assemble(
  epoch,
  manifest,
  start,
  seconds,
  registered,
  peers,
  intake,
  witnesses,
) {
  need(Number.isInteger(start) && Number.isInteger(seconds) && seconds > 0, "invalid-window");
  need(
    peers.length === 3 && peers.every((p, i) => p.epoch === epoch && p.i === i + 1),
    "invalid-guardian-roster",
  );
  const roll = [...registered].sort();
  need(roll.length > 0 && new Set(roll).size === roll.length, "duplicate-or-empty-roll");
  let h = await B.empty();
  for (const key of roll) h = await B.addKey(h, key);
  const cfg = [
    epoch,
    label(manifest.title),
    manifest.contests.map(([s, opts]) => [label(s), opts.map(label)]),
    String(start),
    String(start + seconds),
    String(roll.length),
    W.hex(h),
    peers.map((p) => [...p.commitments, p.transport]),
    intake,
    witnesses,
  ];
  const pin = await B.pinFor(cfg),
    trust = [pin, cfg];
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
  dir,
  {
    start = now(),
    seconds = 600,
    manifest = sample,
    registered,
    participants = 3,
    epoch = W.hex(B.random(32)),
  }: RehearsalOptions = {},
) {
  need(
    Number.isSafeInteger(seconds) && seconds >= 1 && start + seconds < 2 ** 32,
    "invalid-duration",
  );
  mkdir(dir);
  for (const d of ["voters", "guardians", "witnesses", "intake", "public"]) mkdir(join(dir, d));
  const root = join(dir, "intake");
  const credentials = [];
  if (!registered) {
    for (let i = 1; i <= participants; i++) {
      const pass = W.hex(B.random(12)),
        file = await B.register(pass);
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
        encrypted.map((out) => out[i]),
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
    registered || credentials,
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

function header(file) {
  const fd = openSync(file, "r");
  try {
    const buf = Buffer.alloc(1048577);
    const n = readSync(fd, buf, 0, buf.length, 0),
      end = buf.subarray(0, n).indexOf(10);
    need(end > 0, "invalid-header");
    return JSON.parse(buf.toString("utf8", 0, end))[1];
  } finally {
    closeSync(fd);
  }
}
function appendVerified(pin, input, out, row, mode) {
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
export async function witness(keyFile: string, board: string, clock = now) {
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
export function seal(pin, board, out, signatures) {
  return appendVerified(pin, board, out, ["close", signatures], "aggregate");
}
export async function decrypt(keyFile, sealed, clock = now) {
  const guardian = read(keyFile),
    agg = audit("aggregate", guardian.pin, sealed);
  const e = await B.election(guardian.pin, header(sealed));
  need(clock() >= e.stop, "still-open");
  const lock = keyFile + ".close";
  if (!existsSync(lock)) save(lock, agg.close);
  need(read(lock) === agg.close, "conflicting-close");
  return release(e, agg, guardian);
}
export async function tally(pin, sealed, out, shares) {
  const agg = audit("aggregate", pin, sealed);
  const e = await B.election(pin, header(sealed));
  const counts = await SafeVoteCount.tabulate(e, agg, shares);
  return appendVerified(pin, sealed, out, ["tally", shares, counts], "recount");
}
export function publish(root, file) {
  const [pin] = read(join(root, "election.json"));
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
export async function finish(dir: string, clock = now) {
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
