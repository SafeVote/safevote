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
  reviewPacket,
  rosterPolicy,
  rosterRequest,
  validateOrigin,
  verifyApproval,
  verifyRoster,
} from "./roster.ts";

import { statement } from "../sqlite.ts";
import type { StatementSync } from "node:sqlite";
type ElectionRow = { id: string; spec: string; revision: number; digest: string | null };
type RosterRow = { signed: string; digest: string };
type SeatRow = ElectionRow & {
  election: string;
  token_hash: string;
  recipient: string;
  expires: number;
  nonce: string;
  proof_deadline: number;
};
type HistoryRow = {
  revision: number;
  at: number;
  action: string;
  seatId: string;
  commitment: string;
  previous: string;
  digest: string;
};
const application = 0x53564331;
const schema = readFileSync(new URL("schema.sql", import.meta.url), "utf8");
const hex = (n) => randomBytes(n).toString("hex");
const hash = (purpose, ...values) =>
  createHash("sha256")
    .update("SafeVote/control-1/" + purpose + "\0")
    .update(JSON.stringify(values))
    .digest("hex");
const check = (ok, code) => {
  if (!ok) throw Object.assign(new Error(code), { code });
};

function principal(actor) {
  const valid = (s) =>
    typeof s === "string" &&
    s.length > 0 &&
    s.length <= 1024 &&
    s.isWellFormed() &&
    s.trim() === s &&
    !/\p{Cc}/u.test(s);
  check(valid(actor?.issuer) && valid(actor?.subject), "unauthenticated");
  return hash("principal", actor.issuer, actor.subject);
}

function specification(input, now, epoch = hex(32)) {
  const { title, contests, start, stop } = input ?? {};
  // The current Lean box profile reserves a final blank column for each contest.
  const printable = (s) => typeof s === "string" && /^[ -~]{1,308}$/.test(s) && s.trim() === s;
  check(printable(title), "invalid-title");
  check(
    Number.isInteger(start) &&
      Number.isInteger(stop) &&
      now < start &&
      start < stop &&
      stop < 2 ** 32,
    "invalid-window",
  );
  check(
    Array.isArray(contests) && contests.length >= 1 && contests.length <= 16,
    "invalid-contests",
  );
  let width = 0;
  const names = new Set();
  for (const contest of contests) {
    check(Array.isArray(contest) && contest.length === 2, "invalid-contests");
    const [name, options] = contest;
    check(
      printable(name) &&
        !names.has(name) &&
        Array.isArray(options) &&
        options.length >= 2 &&
        options.length <= 31 &&
        options.every(printable) &&
        new Set(["Leave blank", ...options]).size === options.length + 1,
      "invalid-contests",
    );
    names.add(name);
    width += options.length + 1;
  }
  check(width <= 128, "invalid-contests");
  return { epoch, title, contests, start, stop };
}

function labelOf(value) {
  check(
    typeof value === "string" && value.length <= 256 && !/[\p{Cc}\p{Cf}\p{Cs}]/u.test(value),
    "invalid-label",
  );
  const label = value.normalize("NFKC").trim().replace(/\s+/g, " ");
  check(label.length >= 1 && label.length <= 128, "invalid-label");
  return label;
}

function keyFingerprint(voter) {
  check(
    typeof voter === "string" && /^[89a-f][0-9a-f]{510}[13579bdf]$/.test(voter),
    "invalid-voter-key",
  );
  return hash("key", voter);
}

// Never offer a registrar an oracle for signing 32-byte ballot trackers.
// The client must independently attach this prefix before it signs.
export function enrollmentMessage(challenge) {
  check(typeof challenge === "string" && /^[0-9a-f]{64}$/.test(challenge), "invalid-challenge");
  return Buffer.concat([
    Buffer.from("SafeVote/control-1/enrollment-proof\0"),
    Buffer.from(challenge, "hex"),
  ]);
}

export function validateBundle(bundle, expectedDigest?: string) {
  const exact = (obj, fields) =>
    obj &&
    Object.keys(obj).length === fields.length &&
    fields.every((field) => Object.hasOwn(obj, field));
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
      Array.isArray(roll) &&
      roll.length > 0 &&
      roll.length < 2 ** 32,
    "invalid-bundle",
  );
  const spec = specification(bundle.spec, -1, epoch);
  let previous = "";
  for (const voter of roll) {
    keyFingerprint(voter);
    check(voter > previous, "invalid-frozen-roll");
    previous = voter;
  }
  check(digest === expectedDigest && digest === hash("freeze", spec, roll), "invalid-frozen-roll");
  return { spec, roll, digest };
}

function checkProof(voter, challenge, signature) {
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

function transaction(db, fn, write = true) {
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

function openStore(filename, pin) {
  if (filename !== ":memory:") {
    try {
      closeSync(openSync(filename, "wx", 0o600));
    } catch (err) {
      if (err.code !== "EEXIST") throw err;
    }
  }
  const db = new DatabaseSync(filename);
  try {
    db.exec("PRAGMA busy_timeout=5000; PRAGMA trusted_schema=OFF; PRAGMA foreign_keys=ON");
    transaction(db, () => {
      const app = db.prepare("PRAGMA application_id").get().application_id;
      if (app === 0) {
        check(!db.prepare("SELECT 1 FROM sqlite_schema LIMIT 1").get(), "wrong-control-store");
        db.exec(schema);
        db.exec("PRAGMA application_id = " + application + "; PRAGMA user_version=1");
      } else check(app === application, "wrong-control-store");
      const version = db.prepare("PRAGMA user_version").get().user_version;
      check(version === 1 || version === 2, "wrong-control-store");
      if (version === 2) {
        check(
          pin && db.prepare("SELECT pin FROM authority WHERE singleton=1").get()?.pin === pin,
          "roster-policy-mismatch",
        );
      } else if (pin) {
        check(app === 0, "practice-store-mismatch");
        db.exec(readFileSync(new URL("guard.sql", import.meta.url), "utf8"));
        db.prepare("INSERT INTO authority VALUES (1,?)").run(pin);
      }
    });
    db.exec("PRAGMA secure_delete=ON; PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL");
    return db;
  } catch (err) {
    db.close();
    throw err;
  }
}

export function openControl(
  filename,
  {
    clock = () => Math.floor(Date.now() / 1000),
    policy: configuration,
    origin,
  }: { clock?: () => number; policy?: unknown; origin?: string } = {},
) {
  const policy = configuration === undefined ? undefined : rosterPolicy(configuration);
  if (policy) validateOrigin(origin);
  const db = openStore(filename, policy && registrationDigest("store", [policy, origin]));
  const sql = <Row = ReturnType<StatementSync["get"]>>(text: string) => statement<Row>(db, text);
  function now() {
    const t = clock();
    check(Number.isSafeInteger(t) && t >= 0, "invalid-clock");
    return t;
  }
  function owned(actor, id) {
    const owner = principal(actor);
    check(typeof id === "string", "not-found");
    const row = sql<ElectionRow>(
      "SELECT id,spec,revision,digest FROM elections WHERE owner=? AND id=?",
    ).get(owner, id);
    check(row, "not-found");
    return row;
  }
  function draft(row, time) {
    check(row.digest === null, "election-frozen");
    check(time < JSON.parse(row.spec).start, "enrollment-closed");
  }
  function summary(row) {
    const counts = { invited: 0, enrolled: 0, withdrawn: 0 };
    for (const { status, n } of sql<{ status: keyof typeof counts; n: number }>(
      "SELECT status, count(*) n FROM seats WHERE election=? GROUP BY status",
    ).all(row.id))
      counts[status] = n;
    return {
      id: row.id,
      ...JSON.parse(row.spec),
      revision: row.revision,
      counts,
      state: row.digest ? "frozen" : "draft",
      digest: row.digest,
    };
  }
  function detail(row) {
    const seats = sql(
      "SELECT id,label,status,expires FROM seats WHERE election=? ORDER BY rowid",
    ).all(row.id);
    const result = { ...summary(row), seats: seats.map((s) => ({ ...s })) };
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

  // The chain is an exportable consistency check. Independent checkpoints are
  // required to catch rollback or malicious replacement of the entire store.
  const eventDigest = (id, revision, at, action, seat, commitment, previous) =>
    hash("history", id, revision, at, action, seat, commitment, previous);
  function record(row, at, action, seat = null, commitment = null) {
    const previous = row.revision
      ? sql("SELECT digest FROM history WHERE election=? AND revision=?").get(row.id, row.revision)
          ?.digest
      : "0".repeat(64);
    check(previous, "invalid-history");
    const args = [row.id, row.revision + 1, at, action, seat, commitment, previous] as const;
    sql("INSERT INTO history VALUES (?,?,?,?,?,?,?,?)").run(...args, eventDigest(...args));
    sql("UPDATE elections SET revision=revision+1 WHERE id=?").run(row.id);
  }
  function audit(actor, id) {
    const row = owned(actor, id);
    const entries = sql<HistoryRow>(
      "SELECT revision,at,action,seat_id AS seatId,commitment,previous,digest FROM history WHERE election=? ORDER BY revision",
    ).all(id);
    let previous = "0".repeat(64);
    check(entries.length === row.revision, "invalid-history");
    for (const [i, entry] of entries.entries()) {
      const { revision, at, action, seatId, commitment, digest } = entry;
      check(
        revision === i + 1 &&
          entry.previous === previous &&
          digest === eventDigest(id, revision, at, action, seatId, commitment, previous),
        "invalid-history",
      );
      previous = digest;
    }
    check(
      entries[0]?.commitment === hash("spec", JSON.parse(row.spec)) &&
        (!row.digest || entries.at(-1)?.commitment === row.digest),
      "invalid-history",
    );
    return entries.map((entry) => ({ ...entry }));
  }

  function create(actor, input) {
    const owner = principal(actor),
      at = now();
    const spec = specification(input, at),
      id = randomUUID();
    sql("INSERT INTO elections (id,owner,spec) VALUES (?,?,?)").run(
      id,
      owner,
      JSON.stringify(spec),
    );
    record(owned(actor, id), at, "created", null, hash("spec", spec));
    return detail(owned(actor, id));
  }

  function requestFor(row) {
    check(policy, "roster-policy-required");
    return rosterRequest(policy, origin, row.id, JSON.parse(row.spec));
  }
  function request(actor, id) {
    const row = owned(actor, id);
    draft(row, now());
    return requestFor(row);
  }
  function verifiedRecords(
    row,
    stored = sql<RosterRow>("SELECT signed,digest FROM rosters WHERE election=?").get(row.id),
  ) {
    check(stored?.signed, "roster-required");
    const signed = JSON.parse(stored.signed);
    check(verifyRoster(policy, requestFor(row), signed) === stored.digest, "invalid-roster");
    return signed.roster.records;
  }
  function importRoster(actor, id, signed) {
    const row = owned(actor, id),
      at = now();
    draft(row, at);
    const scope = requestFor(row);
    check(!sql("SELECT 1 FROM rosters WHERE election=?").get(id), "roster-already-set");
    const commitment = verifyRoster(policy, scope, signed);
    sql("INSERT INTO rosters (election,digest,signed) VALUES (?,?,?)").run(
      id,
      commitment,
      JSON.stringify(signed),
    );
    record(row, at, "roster", null, commitment);
    return detail(owned(actor, id));
  }
  function matchedAccount(scope, recipient) {
    check(recipient?.issuer === scope.origin + "/registration", "invalid-invite");
    return accountCommitment(scope, recipient.subject);
  }
  function invite(actor, id, value, recipient) {
    const row = owned(actor, id),
      at = now();
    draft(row, at);
    const label = labelOf(value),
      labelKey = label.toLowerCase();
    let target;
    if (policy) {
      const record = verifiedRecords(row).find((item) => item.id === value);
      check(
        record &&
          (recipient === undefined ||
            matchedAccount(requestFor(row), recipient) === record.account),
        "ineligible-voter",
      );
      target = record.account;
    } else target = recipient === undefined ? null : principal(recipient);
    const prior = sql(
      "SELECT 1 FROM seats WHERE election=? AND status<>'withdrawn' AND (label_key=? OR recipient=?)",
    );
    check(!prior.get(id, labelKey, target), "duplicate-label");
    const seat = randomUUID();
    // Issue under this transaction so no observer sees an uninitialized invitation.
    const link = invitation(row, at);
    sql(`INSERT INTO seats (id,election,label,label_key,recipient,status,token_hash,expires)
         VALUES (?,?,?,?,?,'invited',?,?)`).run(
      seat,
      id,
      label,
      labelKey,
      target,
      link.hash,
      link.expires,
    );
    record(row, at, "invited", seat);
    return { seatId: seat, token: link.token, expires: link.expires, bound: target !== null };
  }
  function invitation(row, at) {
    const token = randomBytes(32).toString("base64url");
    return {
      token,
      hash: hash("invite", token),
      expires: Math.min(at + 7 * 86400, JSON.parse(row.spec).start),
    };
  }
  function current(id, seat) {
    check(typeof seat === "string", "seat-unavailable");
    const old = sql("SELECT status,recipient FROM seats WHERE id=? AND election=?").get(seat, id);
    check(old && old.status !== "withdrawn", "seat-unavailable");
    return old;
  }
  function reissue(actor, id, seat) {
    const row = owned(actor, id),
      at = now();
    draft(row, at);
    const existing = current(id, seat);
    check(existing.status === "invited", "seat-unavailable");
    const link = invitation(row, at);
    sql("UPDATE seats SET token_hash=?,expires=?,nonce=NULL,proof_deadline=NULL WHERE id=?").run(
      link.hash,
      link.expires,
      seat,
    );
    record(row, at, "reissued", seat);
    return {
      seatId: seat,
      token: link.token,
      expires: link.expires,
      bound: existing.recipient !== null,
    };
  }
  function withdraw(actor, id, seat) {
    const row = owned(actor, id),
      at = now();
    draft(row, at);
    current(id, seat);
    sql(`UPDATE seats SET status='withdrawn',recipient=NULL,token_hash=NULL,expires=NULL,
        nonce=NULL,proof_deadline=NULL,voter=NULL WHERE id=?`).run(seat);
    record(row, at, "withdrawn", seat);
    return detail(owned(actor, id));
  }

  function lookup(token, recipient, at) {
    check(typeof token === "string" && /^[A-Za-z0-9_-]{43}$/.test(token), "invalid-invite");
    const seat =
      sql<SeatRow>(`SELECT s.*, e.spec,e.revision,e.digest FROM seats s JOIN elections e ON e.id=s.election
      WHERE s.token_hash=? AND s.status='invited'`).get(hash("invite", token));
    check(seat, "invalid-invite");
    if (policy) {
      const scope = rosterRequest(policy, origin, seat.election, JSON.parse(seat.spec));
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
  function preview(token, recipient) {
    const seat = lookup(token, recipient, now());
    const { title, start, stop } = JSON.parse(seat.spec);
    return { title, start, stop, expires: seat.expires };
  }
  function proofMessage(seat, voter) {
    return hash(
      "enroll",
      seat.election,
      seat.id,
      JSON.parse(seat.spec).epoch,
      seat.token_hash,
      seat.nonce,
      seat.proof_deadline,
      keyFingerprint(voter),
    );
  }
  function challenge(token, voter, recipient) {
    const at = now(),
      seat = lookup(token, recipient, at);
    seat.nonce = hex(32);
    seat.proof_deadline = Math.min(at + 300, seat.expires);
    const message = proofMessage(seat, voter);
    sql("UPDATE seats SET nonce=?,proof_deadline=? WHERE id=?").run(
      seat.nonce,
      seat.proof_deadline,
      seat.id,
    );
    const { title, start, stop } = JSON.parse(seat.spec);
    return { title, start, stop, challenge: message, expires: seat.proof_deadline };
  }
  function enroll(token, voter, signature, recipient) {
    const at = now(),
      seat = lookup(token, recipient, at);
    check(seat.nonce !== null && at < seat.proof_deadline, "challenge-expired");
    checkProof(voter, proofMessage(seat, voter), signature);
    const fingerprint = keyFingerprint(voter);
    check(!sql("SELECT 1 FROM used_keys WHERE fingerprint=?").get(fingerprint), "key-already-used");
    sql("INSERT INTO used_keys VALUES (?)").run(fingerprint);
    sql(`UPDATE seats SET status='enrolled',token_hash=NULL,expires=NULL,nonce=NULL,
        proof_deadline=NULL,voter=? WHERE id=?`).run(voter, seat.id);
    record({ id: seat.election, revision: seat.revision }, at, "enrolled", seat.id);
    return { title: JSON.parse(seat.spec).title, status: "enrolled" };
  }

  function prepare(actor, row, revision, at) {
    const id = row.id;
    draft(row, at);
    check(Number.isSafeInteger(revision) && revision === row.revision, "stale-revision");
    const { counts } = summary(row);
    check(!counts.invited, "pending-invites");
    check(counts.enrolled > 0, "empty-roll");
    const roll = sql(
      "SELECT voter FROM seats WHERE election=? AND status='enrolled' ORDER BY voter",
    )
      .all(id)
      .map((s) => s.voter);
    for (const voter of roll) keyFingerprint(voter);
    const digest = hash("freeze", JSON.parse(row.spec), roll);
    const history = audit(actor, id);
    const bundle = { spec: JSON.parse(row.spec), roll, digest };
    if (!policy) return { bundle };
    const records = verifiedRecords(row);
    const enrolled = sql(
      "SELECT label,recipient FROM seats WHERE election=? AND status='enrolled' ORDER BY label",
    ).all(id);
    check(
      enrolled.length === records.length &&
        enrolled.every(
          (seat, i) => seat.label === records[i].id && seat.recipient === records[i].account,
        ),
      "incomplete-roster",
    );
    const rosterDigest = sql("SELECT digest FROM rosters WHERE election=?").get(id).digest;
    check(
      history[1]?.action === "roster" && history[1].commitment === rosterDigest,
      "invalid-history",
    );
    return reviewPacket(requestFor(row), revision, history.at(-1).digest, rosterDigest, bundle);
  }
  function review(actor, id, revision) {
    const row = owned(actor, id);
    check(policy, "roster-policy-required");
    return prepare(actor, row, revision, now());
  }
  function freeze(actor, id, revision, approval) {
    const row = owned(actor, id),
      at = now();
    const packet = prepare(actor, row, revision, at);
    const { roll, digest } = packet.bundle;
    if (policy) {
      verifyApproval(policy, packet, approval);
      sql("UPDATE rosters SET signed=NULL,approval=? WHERE election=?").run(
        JSON.stringify(approval),
        id,
      );
      record(row, at, "approved", null, approval.reviewDigest);
      row.revision++;
    }
    record(row, at, "frozen", null, digest);
    // Drop the live mapping before sealing. Historical backups and WAL pages
    // still require operational protections and a retention policy.
    sql("UPDATE seats SET voter=NULL, recipient=NULL WHERE election=?").run(id);
    sql("UPDATE elections SET frozen_roll=?,digest=? WHERE id=?").run(
      JSON.stringify(roll),
      digest,
      id,
    );
    return detail(owned(actor, id));
  }
  function exportElection(actor, id) {
    const row = owned(actor, id);
    check(row.digest !== null, "not-frozen");
    const history = audit(actor, id);
    const list = sql<{ frozen_roll: string }>("SELECT frozen_roll FROM elections WHERE id=?").get(
      id,
    ).frozen_roll;
    const bundle = validateBundle(
      { spec: JSON.parse(row.spec), roll: JSON.parse(list), digest: row.digest },
      row.digest,
    );
    if (policy) {
      const stored = sql<{ digest: string; approval: string }>(
        "SELECT digest,approval FROM rosters WHERE election=?",
      ).get(id);
      const approved = history.at(-2);
      check(
        stored?.approval &&
          approved?.action === "approved" &&
          history[1]?.action === "roster" &&
          history[1].commitment === stored.digest,
        "invalid-history",
      );
      const packet = reviewPacket(
        requestFor(row),
        row.revision - 2,
        approved.previous,
        stored.digest,
        bundle,
      );
      const approval = JSON.parse(stored.approval);
      verifyApproval(policy, packet, approval);
      check(approved.commitment === approval.reviewDigest, "invalid-history");
    }
    return bundle;
  }
  const run =
    (fn) =>
    (...args) =>
      transaction(db, () => fn(...args));
  const read =
    (fn) =>
    (...args) =>
      transaction(db, () => fn(...args), false);
  return {
    create: run(create),
    get: read((actor, id) => detail(owned(actor, id))),
    list: read((actor) =>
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
