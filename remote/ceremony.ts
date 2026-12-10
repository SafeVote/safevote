/* File exchange for independent operators. Only public.json and delivery.json
   leave an operator directory. Verify the election pin through another channel. */
import { existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import {
  B,
  W,
  privateKey,
  publicKey,
  read,
  save,
  verify,
  type Election,
  type KnowledgeWire,
  type Need,
} from "./shared.ts";
import {
  contribute,
  distribute,
  receive,
  type GuardianAnnouncement,
  type GuardianLocal,
} from "./guardians.ts";
import { assemble, manifestOf, type Manifest } from "./operations.ts";
import { openIntake } from "./intake.ts";
const need: Need = B.need;

type ElectionSpec = Manifest & { epoch: string; start: number; stop: number };
export type Role = "guardian" | "witness" | "intake";
type KeyRole = Exclude<Role, "guardian">;
/** local.json: what one operator keeps private. */
export type GuardianOperator = GuardianLocal & { role: "guardian" };
export type KeyOperator = { role: KeyRole; epoch: string; i: number; key: string };
export type Operator = GuardianOperator | KeyOperator;
/** public.json: what one operator announces to the organizer. */
export type GuardianPublic = GuardianAnnouncement & { role: "guardian" };
export type KeyPublic = { role: KeyRole; epoch: string; i: number; modulus: string };
export type Announcement = GuardianPublic | KeyPublic;
/** delivery.json: one guardian's encrypted contributions, in guardian order. */
export type Delivery = { pin: string; i: number; values: string[] };

const limit: Record<Role, number> = { guardian: 3, witness: 4, intake: 1 };
const isRole = (role: unknown): role is Role =>
  typeof role === "string" && Object.hasOwn(limit, role);
const isList = (value: unknown): value is unknown[] => Array.isArray(value);
const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const isText = (value: unknown): value is string => typeof value === "string";
const isNumber = (value: unknown): value is number => typeof value === "number";
const isPair = (value: unknown): value is [string, string] =>
  isList(value) && value.length === 2 && value.every(isText);
const isKnowledge = (value: unknown): value is KnowledgeWire =>
  isList(value) && value.length === 2 && value.every(isPair);

export function specOf(value: unknown): ElectionSpec {
  need(isRecord(value), "invalid-specification");
  const { epoch, start, stop } = value;
  need(isText(epoch) && isNumber(start) && isNumber(stop), "invalid-specification");
  const { title, contests } = manifestOf(value);
  return { epoch, title, contests, start, stop };
}
export function announcementOf(value: unknown): Announcement {
  need(isRecord(value), "invalid-operator-set");
  const { role, epoch, i, commitments, transport, modulus } = value;
  need(isRole(role) && isText(epoch) && isNumber(i), "invalid-operator-set");
  if (role !== "guardian") {
    need(isText(modulus), "invalid-operator-set");
    return { role, epoch, i, modulus };
  }
  const [constant, slope] = isList(commitments) && commitments.length === 2 ? commitments : [];
  need(isKnowledge(constant) && isKnowledge(slope) && isText(transport), "invalid-operator-set");
  return { role, i, epoch, commitments: [constant, slope], transport };
}
export function deliveryOf(value: unknown): Delivery {
  need(isRecord(value), "invalid-delivery-set");
  const { pin, i, values } = value;
  need(
    isText(pin) && isNumber(i) && isList(values) && values.every(isText),
    "invalid-delivery-set",
  );
  return { pin, i, values };
}
function operatorOf(value: unknown): Operator {
  need(isRecord(value), "invalid-operator-file");
  const { role, epoch, i, key, secrets, transport } = value;
  need(isRole(role) && isText(epoch) && isNumber(i), "invalid-operator-file");
  if (role !== "guardian") {
    need(isText(key), "invalid-operator-file");
    return { role, epoch, i, key };
  }
  need(isPair(secrets) && isText(transport), "invalid-operator-file");
  return { role, i, epoch, secrets, transport };
}

export async function createOperator(
  dir: string,
  epoch: string,
  role: string,
  index: number,
): Promise<void> {
  W.raw(epoch, 32);
  need(
    isRole(role) && Number.isInteger(index) && index > 0 && index <= limit[role],
    "invalid-role",
  );
  mkdirSync(dir, { mode: 0o700 });
  if (role === "guardian") {
    const { local, announcement } = await contribute(epoch, index);
    save(join(dir, "local.json"), { role, ...local });
    save(join(dir, "public.json"), { role, ...announcement });
  } else {
    const key = privateKey();
    save(join(dir, "local.json"), { role, epoch, i: index, key });
    save(join(dir, "public.json"), { role, epoch, i: index, modulus: publicKey(key) });
  }
}

export async function configure(
  out: string,
  spec: ElectionSpec,
  roll: readonly string[],
  announcements: readonly Announcement[],
): Promise<{ pin: string }> {
  const { epoch, start, stop, title, contests } = spec;
  need(
    announcements.length === 8 && announcements.every((a) => a.epoch === epoch),
    "invalid-operator-set",
  );
  const only = <T>(matches: T[]): T => {
    const [match] = matches;
    need(match !== undefined && matches.length === 1, "invalid-operator-set");
    return match;
  };
  const guardian = (i: number): GuardianPublic =>
    only(announcements.filter((a): a is GuardianPublic => a.role === "guardian" && a.i === i));
  const modulus = (role: KeyRole, i: number): string =>
    only(announcements.filter((a): a is KeyPublic => a.role === role && a.i === i)).modulus;
  const result = await assemble(
    epoch,
    { title, contests },
    start,
    stop - start,
    roll,
    [1, 2, 3].map(guardian),
    modulus("intake", 1),
    [1, 2, 3, 4].map((i) => modulus("witness", i)),
  );
  mkdirSync(out, { mode: 0o700 });
  save(join(out, "election.json"), result.trust);
  save(join(out, "roll.json"), result.roll);
  return { pin: result.e.pin };
}

type Bound = { local: Operator; e: Election; trust: unknown; peers: GuardianAnnouncement[] };
async function bound(dir: string, pin: string, publicDir: string): Promise<Bound> {
  const local = operatorOf(read(join(dir, "local.json"))),
    trust = read(join(publicDir, "election.json"));
  const [pinned, cfg] = W.arr(trust, 2);
  need(pin === pinned && isList(cfg) && local.epoch === cfg[0], "wrong-election");
  verify("box-config", trust, []);
  const e = await B.election(pin, cfg);
  // Rebuilt in the announced field order: every guardian hashes this roster into its exchange label.
  const peers = W.arr(cfg[7], 3).map((guardian, k): GuardianAnnouncement => {
    const [a, b, transport] = W.arr(guardian, 3);
    need(isKnowledge(a) && isKnowledge(b) && isText(transport), "wrong-guardian-roster");
    return { i: k + 1, epoch: local.epoch, commitments: [a, b], transport };
  });
  const i = local.i - 1;
  if (local.role === "guardian") {
    const own = peers[i];
    need(
      own &&
        own.transport === publicKey(local.transport) &&
        own.commitments.every(
          ([value], k) => W.group(value) === W.pow(W.G, W.num(W.raw(local.secrets[k], 32))),
        ),
      "wrong-guardian-roster",
    );
  } else {
    need(
      publicKey(local.key) === (local.role === "intake" ? e.intake : e.witnesses[i]),
      "wrong-operator-key",
    );
  }
  // Never release evaluations of the same polynomial to a second roster.
  const lock = join(dir, "bound.json");
  if (!existsSync(lock)) save(lock, pin);
  need(read(lock) === pin, "operator-already-bound");
  return { local, e, trust, peers };
}
export async function deliver(dir: string, pin: string, publicDir: string): Promise<void> {
  const { local, peers } = await bound(dir, pin, publicDir);
  need(local.role === "guardian", "wrong-role");
  save(join(dir, "delivery.json"), { pin, i: local.i, values: await distribute(local, peers) });
}
export async function activate(
  dir: string,
  pin: string,
  publicDir: string,
  deliveries: readonly Delivery[] = [],
): Promise<void> {
  const { local, e, trust, peers } = await bound(dir, pin, publicDir);
  const i = local.i - 1;
  if (local.role === "guardian") {
    const rows = deliveries.toSorted((a, b) => a.i - b.i);
    need(
      rows.length === 3 &&
        rows.every((r, j) => r.pin === pin && r.i === j + 1 && r.values.length === 3),
      "invalid-delivery-set",
    );
    const share = await receive(
      local,
      peers,
      // Each sender's delivery addressed to this guardian.
      rows.flatMap((r) => r.values.slice(i, i + 1)),
    );
    need(
      W.pow(W.G, W.num(W.raw(share.secret, 32))) === B.shareKey(e, local.i),
      "wrong-guardian-key",
    );
    save(join(dir, "guardian.json"), { pin, ...share });
  } else if (local.role === "witness") {
    save(join(dir, "witness.json"), { pin, i, key: local.key });
  } else {
    const sub = join(dir, "service");
    mkdirSync(sub, { mode: 0o700 });
    save(join(sub, "key.json"), local.key);
    save(join(sub, "election.json"), trust);
    save(join(sub, "roll.json"), read(join(publicDir, "roll.json")));
    const db = await openIntake(sub, undefined, true);
    db.close();
  }
}
