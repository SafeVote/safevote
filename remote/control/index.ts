// The HTTP adapter supplies a verified session principal. This module never
// accepts login tokens, authenticates an identity, or receives a private key.
import {
  constants,
  createHash,
  createPublicKey,
  randomBytes,
  randomUUID,
  verify,
} from "node:crypto";
import { closeSync, openSync, readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import {
  accountCommitment,
  digest as registrationDigest,
  isElectionSpec,
  reviewPacket,
  rosterPolicy,
  rosterRequest,
  validateOrigin,
  verifyApproval,
  verifyRoster,
} from "./roster.ts";
import type {
  Contest,
  ElectionBundle,
  ElectionSpec,
  ReviewPacket,
  RosterRecord,
  RosterRequest,
} from "./roster.ts";
import { statement } from "../sqlite.ts";
import { en as organizerWords } from "../../ui/i18n/locales/en/organizer.ts";
import { en as voterWords } from "../../ui/i18n/locales/en/voter.ts";

export type { Contest, ElectionBundle, ElectionSpec, ReviewPacket } from "./roster.ts";

/** An identity the HTTP adapter took from a verified server session, never from a request body. */
export interface Principal {
  issuer: string;
  subject: string;
}
export type SeatStatus = "invited" | "enrolled" | "withdrawn";
export type SeatCounts = Record<SeatStatus, number>;
export interface ElectionSummary extends ElectionSpec {
  id: string;
  revision: number;
  counts: SeatCounts;
  state: "frozen" | "draft";
  digest: string | null;
}
export interface SeatView {
  id: string;
  label: string;
  status: SeatStatus;
  expires: number | null;
}
export interface RosterStatus {
  district: string;
  style: string;
  digest: string | null;
  missing: string[];
}
export interface ElectionDetail extends ElectionSummary {
  seats: SeatView[];
  /** Present only in a signed-roster store. */
  roster?: RosterStatus;
}
/** The token is returned once. Only its hash is stored. */
export interface Invitation {
  seatId: string;
  token: string;
  expires: number;
  bound: boolean;
}
export interface InvitePreview {
  title: string;
  start: number;
  stop: number;
  expires: number;
}
export interface EnrollmentChallenge {
  title: string;
  start: number;
  stop: number;
  challenge: string;
  expires: number;
}
export interface Enrollment {
  title: string;
  status: "enrolled";
}
export interface HistoryEntry {
  revision: number;
  at: number;
  action: string;
  seatId: string | null;
  commitment: string | null;
  previous: string;
  digest: string;
}
/**
 * Growth caps. Elections, seats and history cannot be deleted, so an account
 * that may create them without bound can fill the private store.
 */
export interface ControlLimits {
  /** Elections one owner may create. Further `create` calls fail with `election-limit-reached`. */
  elections: number;
  /**
   * Invitation links issued for one election, counting both `invite` and
   * `reissue`. Each seat starts with one, so this also bounds seats, including
   * withdrawn ones. Further calls fail with `invitation-limit-reached`.
   */
  invitations: number;
}
/** Eight invitations for every entry of the largest signed roster. */
export const defaultLimits: Readonly<ControlLimits> = Object.freeze({
  elections: 256,
  invitations: 16384,
});
export interface ControlOptions {
  /** Unix seconds. Tests supply a fixed clock. */
  clock?: () => number;
  /** A trust policy selects the signed-roster profile. It is validated and pinned in the store. */
  policy?: unknown;
  /** Canonical registration origin. Required with a policy. */
  origin?: string;
  /** Positive integers. Omitted fields take `defaultLimits`. */
  limits?: Partial<ControlLimits>;
}
/**
 * The registrar domain. Every method runs in one SQLite transaction and
 * throws an `Error` whose `code` is a stable lowercase identifier.
 *
 * `Principal` arguments come from a verified session. Arguments typed
 * `unknown` may be passed straight from a parsed request body: each is
 * validated here before use.
 */
export interface Control {
  create: (actor: Principal, input: unknown) => ElectionDetail;
  get: (actor: Principal, id: unknown) => ElectionDetail;
  list: (actor: Principal) => ElectionSummary[];
  request: (actor: Principal, id: unknown) => RosterRequest;
  importRoster: (actor: Principal, id: unknown, signed: unknown) => ElectionDetail;
  review: (actor: Principal, id: unknown, revision: unknown) => ReviewPacket;
  invite: (actor: Principal, id: unknown, label: unknown, recipient?: Principal) => Invitation;
  reissue: (actor: Principal, id: unknown, seatId: unknown) => Invitation;
  withdraw: (actor: Principal, id: unknown, seatId: unknown) => ElectionDetail;
  preview: (token: unknown, recipient?: Principal) => InvitePreview;
  challenge: (token: unknown, voter: unknown, recipient?: Principal) => EnrollmentChallenge;
  enroll: (token: unknown, voter: unknown, signature: unknown, recipient?: Principal) => Enrollment;
  freeze: (actor: Principal, id: unknown, revision: unknown, approval?: unknown) => ElectionDetail;
  exportElection: (actor: Principal, id: unknown) => ElectionBundle;
  audit: (actor: Principal, id: unknown) => HistoryEntry[];
  close: () => void;
}

interface ElectionRow {
  id: string;
  spec: string;
  revision: number;
  digest: string | null;
}
interface RosterRow {
  signed: string | null;
  digest: string;
}
// Selected only WHERE status='invited', where the schema requires a token hash and expiry.
interface SeatRow {
  id: string;
  election: string;
  recipient: string | null;
  token_hash: string;
  expires: number;
  nonce: string | null;
  proof_deadline: number | null;
  spec: string;
  revision: number;
  digest: string | null;
}
const application = 0x53564331;
const schema = readFileSync(new URL("schema.sql", import.meta.url), "utf8");
const hex = (n: number): string => randomBytes(n).toString("hex");
const hash = (purpose: string, ...values: unknown[]): string =>
  createHash("sha256")
    .update("SafeVote/control-1/" + purpose + "\0")
    .update(JSON.stringify(values))
    .digest("hex");
function check(ok: unknown, code: string): asserts ok {
  if (!ok) throw Object.assign(new Error(code), { code });
}
const isArray = (value: unknown): value is unknown[] => Array.isArray(value);
const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null;
// Read one property of a value that has not been validated yet.
const field = (value: unknown, key: string): unknown => (isObject(value) ? value[key] : undefined);
function exact<Key extends string>(
  obj: unknown,
  fields: readonly Key[],
): obj is Record<Key, unknown> {
  return (
    isObject(obj) &&
    Object.keys(obj).length === fields.length &&
    fields.every((name) => Object.hasOwn(obj, name))
  );
}

const identifier = (s: unknown): s is string =>
  typeof s === "string" &&
  s.length > 0 &&
  s.length <= 1024 &&
  s.isWellFormed() &&
  s.trim() === s &&
  !/\p{Cc}/u.test(s);
function principal(actor: unknown): string {
  const issuer = field(actor, "issuer"),
    subject = field(actor, "subject");
  check(identifier(issuer) && identifier(subject), "unauthenticated");
  return hash("principal", issuer, subject);
}

const printable = (s: unknown): s is string =>
  typeof s === "string" && /^[ -~]{1,308}$/.test(s) && s.trim() === s;

// The protocol adds a last choice to every contest that leaves it blank, and
// names it in English. Each page shows that choice in the reader's language,
// from its catalogue. A new locale adds its catalogues to this list.
const blankNames = ["Leave blank", voterWords["ballot.blank"], organizerWords["ballot.blank"]];
// What a text spells: its letters and digits, whatever the case, accents, spacing or punctuation.
const spelling = (text: string): string =>
  text
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toUpperCase()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]/gu, "");
const blankSpellings = new Set(blankNames.map(spelling));
/** Whether a choice spells a name of the blank choice. A voter would be shown that choice twice. */
export function readsAsBlank(choice: string): boolean {
  return blankSpellings.has(spelling(choice));
}

function specification(input: unknown, now: number, epoch: string = hex(32)): ElectionSpec {
  const title = field(input, "title"),
    contests = field(input, "contests"),
    start = field(input, "start"),
    stop = field(input, "stop");
  // The current Lean box profile reserves a final blank column for each contest.
  check(printable(title), "invalid-title");
  check(
    typeof start === "number" &&
      typeof stop === "number" &&
      Number.isInteger(start) &&
      Number.isInteger(stop) &&
      now < start &&
      start < stop &&
      stop < 2 ** 32,
    "invalid-window",
  );
  check(isArray(contests) && contests.length >= 1 && contests.length <= 16, "invalid-contests");
  let width = 0;
  const names = new Set<string>();
  const checked: Contest[] = [];
  for (const contest of contests) {
    check(isArray(contest) && contest.length === 2, "invalid-contests");
    const [name, options] = contest;
    check(
      printable(name) &&
        !names.has(name) &&
        isArray(options) &&
        options.length >= 2 &&
        options.length <= 31 &&
        options.every(printable) &&
        new Set(options).size === options.length,
      "invalid-contests",
    );
    check(!options.some(readsAsBlank), "blank-choice");
    names.add(name);
    width += options.length + 1;
    checked.push([name, options]);
  }
  check(width <= 128, "invalid-contests");
  return { epoch, title, contests: checked, start, stop };
}

function labelOf(value: unknown): string {
  check(
    typeof value === "string" && value.length <= 256 && !/[\p{Cc}\p{Cf}\p{Cs}]/u.test(value),
    "invalid-label",
  );
  const label = value.normalize("NFKC").trim().replace(/\s+/g, " ");
  check(label.length >= 1 && label.length <= 128, "invalid-label");
  return label;
}

function checkVoterKey(voter: unknown): asserts voter is string {
  check(
    typeof voter === "string" && /^[89a-f][0-9a-f]{510}[13579bdf]$/.test(voter),
    "invalid-voter-key",
  );
}
function keyFingerprint(voter: unknown): string {
  checkVoterKey(voter);
  return hash("key", voter);
}

// Never offer a registrar an oracle for signing 32-byte ballot trackers.
// The client must independently attach this prefix before it signs.
export function enrollmentMessage(challenge: unknown): Buffer {
  check(typeof challenge === "string" && /^[0-9a-f]{64}$/.test(challenge), "invalid-challenge");
  return Buffer.concat([
    Buffer.from("SafeVote/control-1/enrollment-proof\0"),
    Buffer.from(challenge, "hex"),
  ]);
}

export function validateBundle(bundle: unknown, expectedDigest?: string): ElectionBundle {
  check(
    exact(bundle, ["spec", "roll", "digest"]) &&
      exact(bundle.spec, ["epoch", "title", "contests", "start", "stop"]),
    "invalid-bundle",
  );
  const { roll, digest } = bundle;
  const { epoch } = bundle.spec;
  check(
    typeof epoch === "string" &&
      /^[0-9a-f]{64}$/.test(epoch) &&
      isArray(roll) &&
      roll.length > 0 &&
      roll.length < 2 ** 32,
    "invalid-bundle",
  );
  const spec = specification(bundle.spec, -1, epoch);
  let previous = "";
  const voters: string[] = [];
  for (const voter of roll) {
    checkVoterKey(voter);
    check(voter > previous, "invalid-frozen-roll");
    previous = voter;
    voters.push(voter);
  }
  check(
    digest === expectedDigest && digest === hash("freeze", spec, voters),
    "invalid-frozen-roll",
  );
  return { spec, roll: voters, digest };
}

function checkProof(voter: string, challenge: string, signature: unknown): void {
  check(typeof signature === "string" && /^[0-9a-f]{512}$/.test(signature), "invalid-proof");
  const key = createPublicKey({
    format: "jwk",
    key: { kty: "RSA", e: "AQAB", n: Buffer.from(voter, "hex").toString("base64url") },
  });
  check(
    verify(
      "sha256",
      enrollmentMessage(challenge),
      {
        key,
        padding: constants.RSA_PKCS1_PSS_PADDING,
        saltLength: 32,
      },
      Buffer.from(signature, "hex"),
    ),
    "invalid-proof",
  );
}

function transaction<Result>(db: DatabaseSync, fn: () => Result, write = true): Result {
  // Read the current membership, authorize and commit under one writer lock.
  db.exec(write ? "BEGIN IMMEDIATE" : "BEGIN");
  try {
    const value = fn();
    db.exec("COMMIT");
    return value;
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }
}

function openStore(filename: string, pin: string | undefined): DatabaseSync {
  if (filename !== ":memory:") {
    try {
      closeSync(openSync(filename, "wx", 0o600));
    } catch (err) {
      if (field(err, "code") !== "EEXIST") throw err;
    }
  }
  const db = new DatabaseSync(filename);
  try {
    db.exec("PRAGMA busy_timeout=5000; PRAGMA trusted_schema=OFF; PRAGMA foreign_keys=ON");
    transaction(db, () => {
      const app = statement<{ application_id: number }>(db, "PRAGMA application_id").get()
        ?.application_id;
      if (app === 0) {
        check(
          !statement<unknown>(db, "SELECT 1 FROM sqlite_schema LIMIT 1").get(),
          "wrong-control-store",
        );
        db.exec(schema);
        db.exec("PRAGMA application_id = " + application + "; PRAGMA user_version=1");
      } else check(app === application, "wrong-control-store");
      const version = statement<{ user_version: number }>(db, "PRAGMA user_version").get()
        ?.user_version;
      check(version === 1 || version === 2, "wrong-control-store");
      if (version === 2) {
        const stored = statement<{ pin: string }>(
          db,
          "SELECT pin FROM authority WHERE singleton=1",
        ).get();
        check(pin && stored?.pin === pin, "roster-policy-mismatch");
      } else if (pin) {
        check(app === 0, "practice-store-mismatch");
        db.exec(readFileSync(new URL("guard.sql", import.meta.url), "utf8"));
        statement<never>(db, "INSERT INTO authority VALUES (1,?)").run(pin);
      }
    });
    db.exec("PRAGMA secure_delete=ON; PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL");
    return db;
  } catch (err) {
    db.close();
    throw err;
  }
}

// The store wrote this text itself. A mismatch means the file was altered
// outside the registrar, so no public error code describes it.
function specOf(row: { spec: string }): ElectionSpec {
  const spec: unknown = JSON.parse(row.spec);
  if (!isElectionSpec(spec)) throw Error("corrupt-control-store");
  return spec;
}

// The chain is an exportable consistency check. Independent checkpoints are
// required to catch rollback or malicious replacement of the entire store.
const eventDigest = (
  id: string,
  revision: number,
  at: number,
  action: string,
  seat: string | null,
  commitment: string | null,
  previous: string,
): string => hash("history", id, revision, at, action, seat, commitment, previous);

function matchedAccount(scope: RosterRequest, recipient: unknown): string {
  check(field(recipient, "issuer") === scope.origin + "/registration", "invalid-invite");
  return accountCommitment(scope, field(recipient, "subject"));
}

function draft(row: { digest: string | null; spec: string }, time: number): void {
  check(row.digest === null, "election-frozen");
  check(time < specOf(row).start, "enrollment-closed");
}

function invitation(
  row: { spec: string },
  at: number,
): { token: string; hash: string; expires: number } {
  const token = randomBytes(32).toString("base64url");
  return {
    token,
    hash: hash("invite", token),
    expires: Math.min(at + 7 * 86400, specOf(row).start),
  };
}

function proofMessage(seat: SeatRow, nonce: string, deadline: number, voter: unknown): string {
  return hash(
    "enroll",
    seat.election,
    seat.id,
    specOf(seat).epoch,
    seat.token_hash,
    nonce,
    deadline,
    keyFingerprint(voter),
  );
}

function limitsOf(input: Partial<ControlLimits> = {}): ControlLimits {
  const limits = { ...defaultLimits, ...input };
  for (const value of [limits.elections, limits.invitations])
    check(Number.isSafeInteger(value) && value >= 1, "invalid-limits");
  return limits;
}

export function openControl(
  filename: string,
  {
    clock = () => Math.floor(Date.now() / 1000),
    policy: configuration,
    origin,
    limits: caps,
  }: ControlOptions = {},
): Control {
  const limits = limitsOf(caps);
  const policy = configuration === undefined ? undefined : rosterPolicy(configuration);
  if (policy) validateOrigin(origin);
  const db = openStore(filename, policy && registrationDigest("store", [policy, origin]));
  const sql = <Row = never>(text: string) => statement<Row>(db, text);
  function now(): number {
    const t = clock();
    check(Number.isSafeInteger(t) && t >= 0, "invalid-clock");
    return t;
  }
  function owned(actor: unknown, id: unknown): ElectionRow {
    const owner = principal(actor);
    check(typeof id === "string", "not-found");
    const row = sql<ElectionRow>(
      "SELECT id,spec,revision,digest FROM elections WHERE owner=? AND id=?",
    ).get(owner, id);
    check(row, "not-found");
    return row;
  }
  function summary(row: ElectionRow): ElectionSummary {
    const counts: SeatCounts = { invited: 0, enrolled: 0, withdrawn: 0 };
    for (const { status, n } of sql<{ status: SeatStatus; n: number }>(
      "SELECT status, count(*) n FROM seats WHERE election=? GROUP BY status",
    ).all(row.id))
      counts[status] = n;
    return {
      id: row.id,
      ...specOf(row),
      revision: row.revision,
      counts,
      state: row.digest ? "frozen" : "draft",
      digest: row.digest,
    };
  }
  function detail(row: ElectionRow): ElectionDetail {
    const seats = sql<SeatView>(
      "SELECT id,label,status,expires FROM seats WHERE election=? ORDER BY rowid",
    ).all(row.id);
    // Rows have no prototype. Copy them into ordinary objects for callers.
    const result: ElectionDetail = {
      ...summary(row),
      seats: seats.map(({ id, label, status, expires }) => ({ id, label, status, expires })),
    };
    if (policy) {
      const stored = sql<RosterRow>("SELECT digest,signed FROM rosters WHERE election=?").get(
        row.id,
      );
      const records = stored?.signed ? verifiedRecords(row, stored) : [];
      const assigned = new Set(seats.filter((s) => s.status !== "withdrawn").map((s) => s.label));
      result.roster = {
        district: policy.district,
        style: policy.style,
        digest: stored?.digest ?? null,
        missing: records.filter((r) => !assigned.has(r.id)).map((r) => r.id),
      };
    }
    return result;
  }

  function record(
    row: { id: string; revision: number },
    at: number,
    action: string,
    seat: string | null = null,
    commitment: string | null = null,
  ): void {
    const previous = row.revision
      ? sql<{ digest: string }>("SELECT digest FROM history WHERE election=? AND revision=?").get(
          row.id,
          row.revision,
        )?.digest
      : "0".repeat(64);
    check(previous, "invalid-history");
    const args = [row.id, row.revision + 1, at, action, seat, commitment, previous] as const;
    sql("INSERT INTO history VALUES (?,?,?,?,?,?,?,?)").run(...args, eventDigest(...args));
    sql("UPDATE elections SET revision=revision+1 WHERE id=?").run(row.id);
  }
  function history(row: ElectionRow): HistoryEntry[] {
    const rows = sql<HistoryEntry>(
      "SELECT revision,at,action,seat_id AS seatId,commitment,previous,digest FROM history WHERE election=? ORDER BY revision",
    ).all(row.id);
    let previous = "0".repeat(64);
    check(rows.length === row.revision, "invalid-history");
    const entries: HistoryEntry[] = [];
    for (const [i, entry] of rows.entries()) {
      const { revision, at, action, seatId, commitment, digest } = entry;
      check(
        revision === i + 1 &&
          entry.previous === previous &&
          digest === eventDigest(row.id, revision, at, action, seatId, commitment, previous),
        "invalid-history",
      );
      entries.push({ revision, at, action, seatId, commitment, previous, digest });
      previous = digest;
    }
    check(
      entries[0]?.commitment === hash("spec", specOf(row)) &&
        (!row.digest || entries.at(-1)?.commitment === row.digest),
      "invalid-history",
    );
    return entries;
  }
  function audit(actor: unknown, id: unknown): HistoryEntry[] {
    return history(owned(actor, id));
  }

  function create(actor: unknown, input: unknown): ElectionDetail {
    const owner = principal(actor),
      at = now();
    const spec = specification(input, at),
      id = randomUUID();
    const held = sql<{ n: number }>("SELECT count(*) n FROM elections WHERE owner=?").get(owner);
    check((held?.n ?? 0) < limits.elections, "election-limit-reached");
    sql("INSERT INTO elections (id,owner,spec) VALUES (?,?,?)").run(
      id,
      owner,
      JSON.stringify(spec),
    );
    record(owned(actor, id), at, "created", null, hash("spec", spec));
    return detail(owned(actor, id));
  }

  function requestFor(row: { id: string; spec: string }): RosterRequest {
    check(policy, "roster-policy-required");
    return rosterRequest(policy, origin, row.id, specOf(row));
  }
  function request(actor: unknown, id: unknown): RosterRequest {
    const row = owned(actor, id);
    draft(row, now());
    return requestFor(row);
  }
  function verifiedRecords(
    row: { id: string; spec: string },
    stored: RosterRow | undefined = sql<RosterRow>(
      "SELECT signed,digest FROM rosters WHERE election=?",
    ).get(row.id),
  ): RosterRecord[] {
    check(stored?.signed, "roster-required");
    check(policy, "roster-policy-required");
    const signed: unknown = JSON.parse(stored.signed);
    const verified = verifyRoster(policy, requestFor(row), signed);
    check(verified.digest === stored.digest, "invalid-roster");
    return verified.roster.records;
  }
  function importRoster(actor: unknown, id: unknown, signed: unknown): ElectionDetail {
    const row = owned(actor, id),
      at = now();
    draft(row, at);
    check(policy, "roster-policy-required");
    const scope = requestFor(row);
    check(
      !sql<unknown>("SELECT 1 FROM rosters WHERE election=?").get(row.id),
      "roster-already-set",
    );
    const commitment = verifyRoster(policy, scope, signed).digest;
    sql("INSERT INTO rosters (election,digest,signed) VALUES (?,?,?)").run(
      row.id,
      commitment,
      JSON.stringify(signed),
    );
    record(row, at, "roster", null, commitment);
    return detail(owned(actor, id));
  }
  // Seats and history are permanent, so every issued link counts, including
  // links that were later replaced or withdrawn.
  function invitationBudget(id: string): void {
    const issued = sql<{ n: number }>(
      "SELECT count(*) n FROM history WHERE election=? AND action IN ('invited','reissued')",
    ).get(id);
    check((issued?.n ?? 0) < limits.invitations, "invitation-limit-reached");
  }
  function invite(actor: unknown, id: unknown, value: unknown, recipient: unknown): Invitation {
    const row = owned(actor, id),
      at = now();
    draft(row, at);
    const label = labelOf(value),
      labelKey = label.toLowerCase();
    let target: string | null;
    if (policy) {
      const entry = verifiedRecords(row).find((item) => item.id === value);
      check(
        entry &&
          (recipient === undefined || matchedAccount(requestFor(row), recipient) === entry.account),
        "ineligible-voter",
      );
      target = entry.account;
    } else target = recipient === undefined ? null : principal(recipient);
    const prior = sql<unknown>(
      "SELECT 1 FROM seats WHERE election=? AND status<>'withdrawn' AND (label_key=? OR recipient=?)",
    );
    check(!prior.get(row.id, labelKey, target), "duplicate-label");
    invitationBudget(row.id);
    const seat = randomUUID();
    // Issue under this transaction so no observer sees an uninitialized invitation.
    const link = invitation(row, at);
    sql(`INSERT INTO seats (id,election,label,label_key,recipient,status,token_hash,expires)
         VALUES (?,?,?,?,?,'invited',?,?)`).run(
      seat,
      row.id,
      label,
      labelKey,
      target,
      link.hash,
      link.expires,
    );
    record(row, at, "invited", seat);
    return { seatId: seat, token: link.token, expires: link.expires, bound: target !== null };
  }
  function current(
    id: string,
    seat: unknown,
  ): { seat: string; status: SeatStatus; recipient: string | null } {
    check(typeof seat === "string", "seat-unavailable");
    const old = sql<{ status: SeatStatus; recipient: string | null }>(
      "SELECT status,recipient FROM seats WHERE id=? AND election=?",
    ).get(seat, id);
    check(old && old.status !== "withdrawn", "seat-unavailable");
    return { seat, status: old.status, recipient: old.recipient };
  }
  function reissue(actor: unknown, id: unknown, seatId: unknown): Invitation {
    const row = owned(actor, id),
      at = now();
    draft(row, at);
    const existing = current(row.id, seatId);
    check(existing.status === "invited", "seat-unavailable");
    invitationBudget(row.id);
    const link = invitation(row, at);
    sql("UPDATE seats SET token_hash=?,expires=?,nonce=NULL,proof_deadline=NULL WHERE id=?").run(
      link.hash,
      link.expires,
      existing.seat,
    );
    record(row, at, "reissued", existing.seat);
    return {
      seatId: existing.seat,
      token: link.token,
      expires: link.expires,
      bound: existing.recipient !== null,
    };
  }
  function withdraw(actor: unknown, id: unknown, seatId: unknown): ElectionDetail {
    const row = owned(actor, id),
      at = now();
    draft(row, at);
    const { seat } = current(row.id, seatId);
    sql(`UPDATE seats SET status='withdrawn',recipient=NULL,token_hash=NULL,expires=NULL,
        nonce=NULL,proof_deadline=NULL,voter=NULL WHERE id=?`).run(seat);
    record(row, at, "withdrawn", seat);
    return detail(owned(actor, id));
  }

  function lookup(token: unknown, recipient: unknown, at: number): SeatRow {
    check(typeof token === "string" && /^[A-Za-z0-9_-]{43}$/.test(token), "invalid-invite");
    const seat =
      sql<SeatRow>(`SELECT s.*, e.spec,e.revision,e.digest FROM seats s JOIN elections e ON e.id=s.election
      WHERE s.token_hash=? AND s.status='invited'`).get(hash("invite", token));
    check(seat, "invalid-invite");
    if (policy) {
      const scope = rosterRequest(policy, origin, seat.election, specOf(seat));
      check(matchedAccount(scope, recipient) === seat.recipient, "invalid-invite");
    } else {
      check(
        seat.recipient === null || (recipient && principal(recipient) === seat.recipient),
        "invalid-invite",
      );
    }
    check(at < seat.expires, "invite-expired");
    draft(seat, at);
    return seat;
  }
  function preview(token: unknown, recipient: unknown): InvitePreview {
    const seat = lookup(token, recipient, now());
    const { title, start, stop } = specOf(seat);
    return { title, start, stop, expires: seat.expires };
  }
  function challenge(token: unknown, voter: unknown, recipient: unknown): EnrollmentChallenge {
    const at = now(),
      seat = lookup(token, recipient, at);
    const nonce = hex(32),
      deadline = Math.min(at + 300, seat.expires);
    const message = proofMessage(seat, nonce, deadline, voter);
    sql("UPDATE seats SET nonce=?,proof_deadline=? WHERE id=?").run(nonce, deadline, seat.id);
    const { title, start, stop } = specOf(seat);
    return { title, start, stop, challenge: message, expires: deadline };
  }
  function enroll(
    token: unknown,
    voter: unknown,
    signature: unknown,
    recipient: unknown,
  ): Enrollment {
    const at = now(),
      seat = lookup(token, recipient, at);
    const { nonce, proof_deadline: deadline } = seat;
    check(nonce !== null && deadline !== null && at < deadline, "challenge-expired");
    checkVoterKey(voter);
    checkProof(voter, proofMessage(seat, nonce, deadline, voter), signature);
    const fingerprint = keyFingerprint(voter);
    check(
      !sql<unknown>("SELECT 1 FROM used_keys WHERE fingerprint=?").get(fingerprint),
      "key-already-used",
    );
    sql("INSERT INTO used_keys VALUES (?)").run(fingerprint);
    sql(`UPDATE seats SET status='enrolled',token_hash=NULL,expires=NULL,nonce=NULL,
        proof_deadline=NULL,voter=? WHERE id=?`).run(voter, seat.id);
    record({ id: seat.election, revision: seat.revision }, at, "enrolled", seat.id);
    return { title: specOf(seat).title, status: "enrolled" };
  }

  // In a signed-roster store the packet is what the reviewer approves.
  function prepare(
    row: ElectionRow,
    revision: unknown,
    at: number,
  ): { bundle: ElectionBundle; packet: ReviewPacket | null } {
    const id = row.id;
    draft(row, at);
    check(
      typeof revision === "number" && Number.isSafeInteger(revision) && revision === row.revision,
      "stale-revision",
    );
    const { counts } = summary(row);
    check(!counts.invited, "pending-invites");
    check(counts.enrolled > 0, "empty-roll");
    const roll = sql<{ voter: string }>(
      "SELECT voter FROM seats WHERE election=? AND status='enrolled' ORDER BY voter",
    )
      .all(id)
      .map((s) => s.voter);
    for (const voter of roll) keyFingerprint(voter);
    const spec = specOf(row);
    const digest = hash("freeze", spec, roll);
    const events = history(row);
    const bundle = { spec, roll, digest };
    if (!policy) return { bundle, packet: null };
    const records = verifiedRecords(row);
    const enrolled = sql<{ label: string; recipient: string | null }>(
      "SELECT label,recipient FROM seats WHERE election=? AND status='enrolled' ORDER BY label",
    ).all(id);
    check(
      enrolled.length === records.length &&
        enrolled.every(
          (seat, i) => seat.label === records[i]?.id && seat.recipient === records[i]?.account,
        ),
      "incomplete-roster",
    );
    const rosterDigest = sql<{ digest: string }>("SELECT digest FROM rosters WHERE election=?").get(
      id,
    )?.digest;
    const imported = events[1],
      head = events.at(-1);
    check(
      rosterDigest && head && imported?.action === "roster" && imported.commitment === rosterDigest,
      "invalid-history",
    );
    return {
      bundle,
      packet: reviewPacket(requestFor(row), revision, head.digest, rosterDigest, bundle),
    };
  }
  function review(actor: unknown, id: unknown, revision: unknown): ReviewPacket {
    const row = owned(actor, id);
    check(policy, "roster-policy-required");
    const { packet } = prepare(row, revision, now());
    check(packet, "roster-policy-required");
    return packet;
  }
  function freeze(
    actor: unknown,
    id: unknown,
    revision: unknown,
    approval: unknown,
  ): ElectionDetail {
    const row = owned(actor, id),
      at = now();
    const { bundle, packet } = prepare(row, revision, at);
    const { roll, digest } = bundle;
    if (policy && packet) {
      verifyApproval(policy, packet, approval);
      sql("UPDATE rosters SET signed=NULL,approval=? WHERE election=?").run(
        JSON.stringify(approval),
        row.id,
      );
      record(row, at, "approved", null, approval.reviewDigest);
      row.revision++;
    }
    record(row, at, "frozen", null, digest);
    // Drop the live mapping before sealing. Historical backups and WAL pages
    // still require operational protections and a retention policy.
    sql("UPDATE seats SET voter=NULL, recipient=NULL WHERE election=?").run(row.id);
    sql("UPDATE elections SET frozen_roll=?,digest=? WHERE id=?").run(
      JSON.stringify(roll),
      digest,
      row.id,
    );
    return detail(owned(actor, id));
  }
  function exportElection(actor: unknown, id: unknown): ElectionBundle {
    const row = owned(actor, id);
    check(row.digest !== null, "not-frozen");
    const events = history(row);
    const list = sql<{ frozen_roll: string | null }>(
      "SELECT frozen_roll FROM elections WHERE id=?",
    ).get(row.id)?.frozen_roll;
    check(typeof list === "string", "not-frozen");
    const roll: unknown = JSON.parse(list);
    const bundle = validateBundle({ spec: specOf(row), roll, digest: row.digest }, row.digest);
    if (policy) {
      const stored = sql<{ digest: string; approval: string | null }>(
        "SELECT digest,approval FROM rosters WHERE election=?",
      ).get(row.id);
      const approved = events.at(-2),
        imported = events[1];
      check(
        stored?.approval &&
          approved?.action === "approved" &&
          imported?.action === "roster" &&
          imported.commitment === stored.digest,
        "invalid-history",
      );
      const packet = reviewPacket(
        requestFor(row),
        row.revision - 2,
        approved.previous,
        stored.digest,
        bundle,
      );
      const approval: unknown = JSON.parse(stored.approval);
      verifyApproval(policy, packet, approval);
      check(approved.commitment === approval.reviewDigest, "invalid-history");
    }
    return bundle;
  }
  const run =
    <Args extends unknown[], Result>(fn: (...args: Args) => Result) =>
    (...args: Args): Result =>
      transaction(db, () => fn(...args));
  const read =
    <Args extends unknown[], Result>(fn: (...args: Args) => Result) =>
    (...args: Args): Result =>
      transaction(db, () => fn(...args), false);
  return {
    create: run(create),
    get: read((actor: unknown, id: unknown) => detail(owned(actor, id))),
    list: read((actor: unknown) =>
      sql<ElectionRow>(
        "SELECT id,spec,revision,digest FROM elections WHERE owner=? ORDER BY rowid DESC",
      )
        .all(principal(actor))
        .map(summary),
    ),
    request: read(request),
    importRoster: run(importRoster),
    review: read(review),
    invite: run(invite),
    reissue: run(reissue),
    withdraw: run(withdraw),
    preview: read(preview),
    challenge: run(challenge),
    enroll: run(enroll),
    freeze: run(freeze),
    exportElection: read(exportElection),
    audit: read(audit),
    close: () => db.close(),
  };
}
