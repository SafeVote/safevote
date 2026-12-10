// Hosted intake adapter for sv-box-1. Dependencies are injected per process.
// pool.query must be an autocommit statement on the primary. Do not pass a client
// already inside a transaction to submit, retainNext or freeze.
import type { Pool, PoolClient } from "pg";
import { createHash } from "node:crypto";
import { open, link, unlink } from "node:fs/promises";
import { authenticateReturn } from "../../remote/submission.ts";
import { B, W, checkEnvelope, verify, audit } from "../../remote/shared.ts";
import type { BoxTrust as Trust, Election, Receipt as Ticket } from "../../remote/shared.ts";
import type {
  Archive,
  Evidence,
  FrozenBoard,
  Packet,
  Roles,
  Row,
  Sign,
  WriterGate,
} from "./wire.ts";
import {
  evidenceOf,
  isPacket,
  isTicket,
  need,
  record,
  retainedTicket,
  rows,
  text,
  tuple,
} from "./wire.ts";
export type { Archive, Roles } from "./wire.ts";

export type Pending = { state: "pending" };
export type Submission = Pending | { state: "accepted"; ticket: Ticket };
export type HostedBox = {
  e: Election;
  votingTime(): Promise<number>;
  trust: Trust;
  consumeStatus(nonce: string, second: number): Promise<void>;
  /** Refuses a key outside the roll with `unknown-key`, without replaying any proof. */
  enrolled(voter: unknown): Promise<void>;
  lookup(voter: unknown): Promise<null | Pending | [Packet, Ticket]>;
  accept(packet: unknown): Promise<Ticket | Pending>;
  close(): Promise<void>;
};
export type DrainResult = { processed: number; reason: "aborted" | "budget" | "idle" | "limit" };
type HostedOptions = { trust: Trust; intake: Pool; gate?: WriterGate };
type BatchOptions = {
  worker: Pool;
  gate?: WriterGate;
  trust: Trust;
  sign: Sign;
  archive: Archive;
  maxRows?: number;
  budgetMs?: number;
  signal?: AbortSignal;
};
type Checkpoint = { close: string; boardHash: string; turnout: unknown };
const sha = (data: Uint8Array): Buffer => createHash("sha256").update(data).digest();
const bytes = (row: unknown): Buffer => Buffer.from(JSON.stringify(row) + "\n");
const slotKey = (pin: string, slot: number): string =>
  pin + "/slots/" + String(slot).padStart(10, "0");
const voterKey = /^[a-f0-9]{512}$/;

export async function validateRoll(trust: Trust, roll: string[]): Promise<Election> {
  const [pin, cfg] = trust;
  verify("box-config", trust, []);
  const e = await B.election(pin, cfg);
  need(roll.length === e.eligible, "incomplete-roll");
  let root = await B.empty(),
    last = "";
  for (const voter of roll) {
    need(last < voter && !e.keys.includes(voter), "invalid-roll");
    // Each key extends the previous roll hash.
    root = await B.addKey(root, voter);
    last = voter;
  }
  need(W.hex(root) === e.roll, "roll-mismatch");
  return e;
}

// Call from a separate, privileged provisioning process. The independently
// distributed public header and sorted roll must also be available for recovery.
export async function provision(
  owner: Pool,
  trust: Trust,
  roll: string[],
  roles: Roles,
  binding = "",
): Promise<void> {
  const e = await validateRoll(trust, roll);
  const client = await owner.connect();
  try {
    await client.query("BEGIN");
    await insertPoll(client, e, roll, roles, binding);
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

const authorized = <T>(
  gate: WriterGate | undefined,
  pool: Pool,
  fn: (writer: string) => Promise<T>,
): Promise<T> => (gate ? gate.run(pool, fn) : fn(""));
const entered = async (): Promise<void> => {};
// sv_box.reserve and sv_box.freeze return a refusal that follows a read of the
// clock at the deadline, and do not raise it, so that the latch they stored
// commits. It is thrown here, after the statement.
function unrefused(row: Row | undefined): Row {
  need(row, "invalid-database-row");
  const refusal = row["refusal"];
  if (typeof refusal === "string") throw Error(refusal);
  return row;
}
// One long-lived configuration per process. Parse it once, not once per return.
const elections = new WeakMap<Trust, Promise<Election>>();
function electionFor(trust: Trust): Promise<Election> {
  let e = elections.get(trust);
  if (!e) {
    e = B.election(trust[0], trust[1]);
    elections.set(trust, e);
  }
  return e;
}

export async function insertPoll(
  client: PoolClient,
  e: Election,
  roll: string[],
  roles: Roles,
  binding: string,
  instance = "",
): Promise<void> {
  const logins = [roles.intake, roles.archive, roles.close];
  need(
    logins.every((s) => typeof s === "string" && /^[a-z][a-z0-9_]{0,62}$/.test(s)),
    "bad-login",
  );
  await client.query(
    "INSERT INTO sv_box.poll(pin,opens,stops,intake_role,archive_role,close_role,writer_hash,archive_root,retired,instance) VALUES ($1,$2,$3,$4,$5,$6,$7,sha256(decode($1,'hex')),$8,$9)",
    [e.pin, e.start, e.stop, ...logins, binding, instance !== "", instance],
  );
  for (let i = 0; i < roll.length; i += 1000) {
    // One transaction on one connection.
    await client.query("INSERT INTO sv_box.roll(pin,voter) SELECT $1,unnest($2::text[])", [
      e.pin,
      roll.slice(i, i + 1000),
    ]);
  }
}

// A pending reservation has no externally valid receipt. An exact retry is
// safe after timeout, process loss or the closing deadline.
//
// The roll never changes once provisioned, so membership needs no writer lock:
// an enrolled key costs one indexed read. A refusal is repeated under the gate,
// because a fenced or retired writer must say so and never tell an enrolled
// voter that the key is unknown.
async function requireEnrolled(
  intake: Pool,
  pin: string,
  voter: string,
  gate: WriterGate | undefined,
): Promise<void> {
  const latest = (writer: string): Promise<unknown> =>
    rows(intake, "SELECT 1 FROM sv_box.latest($1,$2,$3)", [pin, voter, writer]);
  if (!gate) {
    await latest("");
    return;
  }
  try {
    await latest(gate.binding);
  } catch {
    await gate.run(intake, latest);
  }
}

// Lean replays every proof in the envelope, so it runs last. The voter
// signature costs one RSA verification and the roll one indexed query. Without
// them anyone could occupy the verifier with unsigned or off-roll envelopes.
// The signature comes first, so an unsigned request never reaches a database.
// sv_box.reserve repeats the roll check under its own lock.
export async function submit(
  intake: Pool,
  trust: Trust,
  packet: unknown,
  gate?: WriterGate,
): Promise<Submission> {
  const [pin] = trust;
  const { body, sig, id } = await authenticateReturn(() => electionFor(trust), packet);
  const raw = JSON.stringify(body);
  // Both calls are short, independently fenced transactions. A pending or
  // receipted exact retry needs no second ballot proof check.
  const inspect = async (write: boolean): Promise<Row> => {
    const sql = write
      ? "SELECT * FROM sv_box.reserve($1,$2,$3,$4)"
      : "SELECT * FROM sv_box.preflight($1,$2,$3,$4)";
    const [result] = await authorized(gate, intake, (writer) =>
      rows(intake, sql, [pin, raw, sig, writer]),
    );
    const row = unrefused(result);
    need(row["tracker"] === id, "tracker-mismatch");
    return row;
  };
  let row = await inspect(false);
  if (row["slot"] === null) {
    const checked = await checkEnvelope(trust, [body, sig]);
    need(checked.electionPin === pin && checked.tracker === id, "verifier-disagreement");
    row = await inspect(true);
  }
  need(typeof row["slot"] === "string", "invalid-database-row");
  if (!row["receipt"]) return { state: "pending" };
  const ticket: unknown = JSON.parse(text(row, "receipt"));
  verify("box-receipt", trust, ticket);
  need(
    isTicket(ticket) &&
      ticket[1] === row["slot"] &&
      ticket[2] === String(row["received"]) &&
      ticket[3] === id,
    "receipt-mismatch",
  );
  return { state: "accepted", ticket };
}

// Format 1 storage interface. Its dedicated pool may reserve and look up only the
// configured election. Startup checks the full sorted roll, timing and pin.
export async function openHostedBox({
  trust: input,
  intake,
  gate,
}: HostedOptions): Promise<HostedBox> {
  const trust = structuredClone(input);
  tuple(trust, 2);
  const [pin, config] = trust;
  verify("box-config", trust, []);
  const e = await B.election(pin, config);
  const [metadata] = await rows(intake, "SELECT * FROM sv_box.bound_poll($1)", [pin]);
  need(
    metadata &&
      Number(metadata["opens"]) === e.start &&
      Number(metadata["stops"]) === e.stop &&
      Number(metadata["eligible"]) === e.eligible &&
      metadata["roll_hash"] === e.roll,
    "wrong-database",
  );
  need(metadata["writer_hash"] === (gate?.binding ?? ""), "writer-binding");
  await authorized(gate, intake, entered);
  elections.set(trust, Promise.resolve(e));
  async function consumeStatus(nonce: string, second: number): Promise<void> {
    if (gate) return gate.consumeStatus(intake, Buffer.from(nonce, "hex"), second);
    await intake.query("SELECT sv_box.consume_status($1,$2,$3,$4)", [
      pin,
      Buffer.from(nonce, "hex"),
      second,
      "",
    ]);
  }
  // sv_box.latest raises unknown-key for a key outside the roll.
  async function enrolled(voter: unknown): Promise<void> {
    need(typeof voter === "string" && voterKey.test(voter), "unknown-key");
    await requireEnrolled(intake, pin, voter, gate);
  }
  async function lookup(voter: unknown): Promise<null | Pending | [Packet, Ticket]> {
    need(typeof voter === "string" && voterKey.test(voter), "unknown-key");
    const [row] = await authorized(gate, intake, (writer) =>
      rows(intake, "SELECT * FROM sv_box.latest($1,$2,$3)", [pin, voter, writer]),
    );
    if (!row) return null;
    if (!row["receipt"]) return { state: "pending" };
    const packet: unknown = JSON.parse(text(row, "packet")),
      ticket: unknown = JSON.parse(text(row, "receipt"));
    const checked = await checkEnvelope(trust, packet);
    need(
      isPacket(packet) &&
        isTicket(ticket) &&
        packet[0][0] === voter &&
        checked.electionPin === pin &&
        checked.tracker === ticket[3],
      "receipt-mismatch",
    );
    verify("box-receipt", trust, ticket);
    return [packet, ticket];
  }
  async function accept(packet: unknown): Promise<Ticket | Pending> {
    const result = await submit(intake, trust, packet, gate);
    return result.state === "accepted" ? result.ticket : result;
  }
  return {
    e,
    trust: structuredClone(trust),
    async votingTime() {
      const [row] = await rows(intake, "SELECT sv_box.voting_time($1,$2) AS seconds", [
        pin,
        gate?.binding ?? "",
      ]);
      need(row && typeof row["seconds"] === "string", "busy");
      return Number(row["seconds"]);
    },
    consumeStatus,
    enrolled,
    lookup,
    accept,
    close: () => intake.end(),
  };
}

// archive.createOnce must retain exact bytes or leave an existing version alone.
// archive.read(key) returns {bytes: Buffer, version: string} or null on verified
// absence only. Timeouts, permission errors and unprotected versions must throw.
// sign(message) returns a lowercase RSA-PSS signature over the message as bytes.
export async function retainNext(
  worker: Pool,
  trust: Trust,
  sign: Sign,
  archive: Archive,
  gate?: WriterGate,
): Promise<boolean> {
  const [pin] = trust;
  const [row] = await rows(worker, "SELECT * FROM sv_box.next_packet($1,$2)", [
    pin,
    gate?.binding ?? "",
  ]);
  if (!row) {
    await authorized(gate, worker, entered);
    return false;
  }
  const packet: unknown = JSON.parse(text(row, "packet")),
    tracker = text(row, "tracker");
  const checked = await checkEnvelope(trust, packet);
  need(checked.electionPin === pin && checked.tracker === tracker, "invalid-reservation");
  const e = await B.election(trust[0], trust[1]);
  const slot = Number(row["slot"]),
    second = Number(row["received"]);
  need(e.start <= second && second < e.stop, "outside-window");
  const key = slotKey(pin, slot);
  const fields = [pin, String(slot), String(second), tracker];
  let retained = await archive.read(key);
  if (!retained) {
    if (gate) await gate.run(worker, entered);
    const sig = await sign(await B.message(e, slot, second, tracker));
    const ticket = [...fields, sig];
    await B.receipt(e, ticket, tracker);
    const candidate = bytes(["cast", packet, ticket]);
    const proposed = gate ? await gate.offer(slot, candidate) : candidate;
    const offered = retainedTicket(proposed);
    need(
      isTicket(offered) &&
        fields.every((v, i) => v === offered[i]) &&
        bytes(["cast", packet, offered]).equals(proposed),
      "authority-intent-conflict",
    );
    verify("box-receipt", trust, offered);
    await archive.createOnce(key, proposed);
    retained = await archive.read(key);
  }
  // Another worker may have written a different valid PSS salt. Publish exactly
  // the signed bytes read back from the archive, including after a lost response.
  need(
    retained &&
      retained.version &&
      Buffer.isBuffer(retained.bytes) &&
      retained.bytes.length <= 1048577,
    "missing-archive",
  );
  const { version } = retained,
    bodyHash = sha(retained.bytes);
  const ticket = retainedTicket(retained.bytes);
  need(
    isTicket(ticket) &&
      fields.every((v, i) => v === ticket[i]) &&
      bytes(["cast", packet, ticket]).equals(retained.bytes),
    "archive-conflict",
  );
  verify("box-receipt", trust, ticket);
  if (gate) await gate.retain(worker, slot, version, bodyHash);
  const confirm = async (writer: string): Promise<void> => {
    await worker.query("SELECT sv_box.confirm($1,$2,$3,$4,$5,$6)", [
      pin,
      slot,
      ticket[4],
      version,
      bodyHash,
      writer,
    ]);
  };
  if (gate) await gate.run(worker, confirm, slot);
  else await confirm("");
  return true;
}

// A bounded work unit for an external scheduler. Never interrupt a packet
// halfway through retention simply to meet the soft scheduling budget.
// Network deadlines on each client remain necessary. A failed attempt throws,
// leaving the same slot next in line for an idempotent retry.
export async function drainArchive({
  worker,
  gate,
  trust,
  sign,
  archive,
  maxRows = 16,
  budgetMs = 30000,
  signal,
}: BatchOptions): Promise<DrainResult> {
  need(
    Number.isSafeInteger(maxRows) && maxRows > 0 && Number.isSafeInteger(budgetMs) && budgetMs >= 0,
    "invalid-work-budget",
  );
  const started = performance.now();
  let processed = 0;
  while (processed < maxRows) {
    if (signal?.aborted) return { processed, reason: "aborted" };
    if (performance.now() - started >= budgetMs) return { processed, reason: "budget" };
    // Slots are retained strictly in order.
    if (!(await retainNext(worker, trust, sign, archive, gate)))
      return { processed, reason: "idle" };
    processed++;
  }
  return { processed, reason: "limit" };
}

// Recovery must match the independently retained freeze summary. This
// prevents accepting a valid but different board, including a shorter prefix.
export async function recoverBoard(
  trust: Trust,
  roll: string[],
  checkpoint: unknown,
  archive: Archive,
  output: string,
): Promise<FrozenBoard> {
  const fields = record(checkpoint) ?? {};
  const { close, boardHash, turnout, admissions } = fields;
  need(
    fields["check"] === "proposed-close" &&
      fields["electionPin"] === trust[0] &&
      typeof close === "string" &&
      /^[a-f0-9]{64}$/.test(close) &&
      typeof boardHash === "string" &&
      /^[a-f0-9]{64}$/.test(boardHash),
    "invalid-recovery-checkpoint",
  );
  need(typeof admissions === "number", "invalid-size");
  return reconstruct(trust, roll, admissions, archive, output, null, {
    close,
    boardHash,
    turnout,
  });
}
export async function reconstruct(
  trust: Trust,
  roll: string[],
  count: number,
  archive: Archive,
  output: string,
  expectedPage: ((offset: number) => Promise<Evidence[]>) | null,
  checkpoint: Checkpoint | null = null,
  live = false,
): Promise<FrozenBoard> {
  need(Number.isSafeInteger(count) && count >= 0 && count <= 0xffffffff, "invalid-size");
  const e = await validateRoll(trust, roll);
  const tmp = output + "." + W.hex(B.random(12)) + ".tmp";
  const file = await open(tmp, "wx", 0o600);
  const hash = createHash("sha256");
  const append = (data: Buffer): Promise<void> => {
    hash.update(data);
    return file.writeFile(data);
  };
  try {
    try {
      await append(bytes(["sv-box-1", trust[1]]));
      // Appends to one file in record order.
      for (const k of roll) await append(bytes(["key", k]));
      let page: Evidence[] = [];
      for (let i = 0; i < count; i++) {
        // The caller folds pages into a hash chain.
        if (expectedPage && i % 512 === 0) page = await expectedPage(i);
        // Bounded memory, one archive object at a time.
        const saved = await archive.read(slotKey(e.pin, i));
        need(
          saved &&
            saved.version &&
            Buffer.isBuffer(saved.bytes) &&
            saved.bytes.length <= 1048577 &&
            saved.bytes.at(-1) === 10 &&
            saved.bytes.indexOf(10) === saved.bytes.length - 1,
          "invalid-archive-row",
        );
        if (expectedPage) {
          const expected = page[i % 512];
          need(
            expected &&
              Number(expected.slot) === i &&
              saved.version === expected.object_version &&
              sha(saved.bytes).equals(expected.body_hash),
            "archive-mismatch",
          );
        }
        // Appends to one file in record order.
        await append(saved.bytes);
      }
      if (!live) need((await archive.read(slotKey(e.pin, count))) === null, "stale-primary");
      await file.sync();
    } finally {
      await file.close();
    }
    const summary = { ...audit("inspect", e.pin, tmp), boardHash: hash.digest("hex") };
    need(summary.admissions === count, "wrong-row-count");
    if (checkpoint)
      need(
        summary.close === checkpoint.close &&
          summary.boardHash === checkpoint.boardHash &&
          summary.turnout === checkpoint.turnout,
        "recovery-mismatch",
      );
    await link(tmp, output);
    return summary;
  } finally {
    await unlink(tmp);
  }
}

export async function freeze(
  closer: Pool,
  trust: Trust,
  roll: string[],
  archive: Archive,
  output: string,
  gate?: WriterGate,
): Promise<FrozenBoard> {
  const [frozen] = await authorized(gate, closer, (writer) =>
    rows(closer, "SELECT * FROM sv_box.freeze($1,$2)", [trust[0], writer]),
  );
  const slots = Number(unrefused(frozen)["slots"]);
  return reconstruct(trust, roll, slots, archive, output, async (offset) =>
    (await rows(closer, "SELECT * FROM sv_box.frozen_page($1,$2)", [trust[0], offset])).map(
      evidenceOf,
    ),
  );
}
