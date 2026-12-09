// Hosted intake adapter for sv-box-1. Dependencies are injected per process.
// pool.query must be an autocommit statement on the primary. Do not pass a client
// already inside a transaction to submit, retainNext or freeze.
import type { Pool, PoolClient } from "pg";
import type { writerGate } from "./recovery.ts";
import { createHash } from "node:crypto";
import { open, link, unlink } from "node:fs/promises";
import { B, W, checkEnvelope, verify, audit } from "../../remote/shared.ts";

type Gate = ReturnType<typeof writerGate>;
export type Roles = { intake: string; archive: string; close: string };
export type Archive = {
  read(key: string): Promise<{ bytes: Buffer; version: string } | null>;
  createOnce(key: string, bytes: Buffer): Promise<void>;
};
type Sign = (message: Uint8Array) => Promise<string> | string;
type HostedOptions = { trust: unknown; intake: Pool; gate?: Gate };
type BatchOptions = {
  worker: Pool;
  gate?: Gate;
  trust: unknown;
  sign: Sign;
  archive: Archive;
  maxRows?: number;
  budgetMs?: number;
  signal?: AbortSignal;
};
const sha = (bytes) => createHash("sha256").update(bytes).digest();
const bytes = (row) => Buffer.from(JSON.stringify(row) + "\n");
const slotKey = (pin, slot) => pin + "/slots/" + String(slot).padStart(10, "0");
const { need } = B;

export async function validateRoll(trust, roll) {
  const [pin, cfg] = trust;
  verify("box-config", trust, []);
  const e = await B.election(pin, cfg);
  need(roll.length === e.eligible, "incomplete-roll");
  let root = await B.empty(),
    last = "";
  for (const voter of roll) {
    need(last < voter && !e.keys.includes(voter), "invalid-roll");
    root = await B.addKey(root, voter);
    last = voter;
  }
  need(W.hex(root) === e.roll, "roll-mismatch");
  return e;
}

// Call from a separate, privileged provisioning process. The independently
// distributed public header and sorted roll must also be available for recovery.
export async function provision(owner: Pool, trust, roll: string[], roles: Roles, binding = "") {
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

const authorized = (gate, pool, fn) => (gate ? gate.run(pool, fn) : fn(""));

export async function insertPoll(
  client: PoolClient,
  e,
  roll: string[],
  roles: Roles,
  binding: string,
  instance = "",
) {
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
    await client.query("INSERT INTO sv_box.roll(pin,voter) SELECT $1,unnest($2::text[])", [
      e.pin,
      roll.slice(i, i + 1000),
    ]);
  }
}

// A pending reservation has no externally valid receipt. An exact retry is
// safe after timeout, process loss or the closing deadline.
export async function submit(intake: Pool, trust, packet, gate?: Gate) {
  const [pin] = trust;
  const encoded = JSON.stringify(packet);
  need(Buffer.byteLength(encoded) <= 1048576, "request-limit");
  const [body, signature] = W.arr(JSON.parse(encoded), 2);
  const checked = await checkEnvelope(trust, [body, signature]);
  need(checked.electionPin === pin, "pin-mismatch");
  const {
    rows: [row],
  } = await authorized(gate, intake, (writer) =>
    intake.query("SELECT * FROM sv_box.reserve($1,$2,$3,$4)", [
      pin,
      JSON.stringify(body),
      signature,
      writer,
    ]),
  );
  need(row.tracker === checked.tracker, "tracker-mismatch");
  if (!row.receipt) return { state: "pending" };
  const ticket = JSON.parse(row.receipt);
  verify("box-receipt", trust, ticket);
  need(
    ticket[1] === String(row.slot) &&
      ticket[2] === String(row.received) &&
      ticket[3] === checked.tracker,
    "receipt-mismatch",
  );
  return { state: "accepted", ticket };
}

// HTTP ingress interface. Its dedicated pool may reserve and look up only the
// configured election. Startup checks the full sorted roll, timing and pin.
export async function openHostedBox({ trust: input, intake, gate }: HostedOptions) {
  const trust = structuredClone(input);
  const [pin, config] = W.arr(trust, 2);
  verify("box-config", trust, []);
  const e = await B.election(pin, config);
  const {
    rows: [metadata],
  } = await intake.query("SELECT * FROM sv_box.bound_poll($1)", [pin]);
  need(
    metadata &&
      Number(metadata.opens) === e.start &&
      Number(metadata.stops) === e.stop &&
      Number(metadata.eligible) === e.eligible &&
      metadata.roll_hash === e.roll,
    "wrong-database",
  );
  need(metadata.writer_hash === (gate?.binding ?? ""), "writer-binding");
  await authorized(gate, intake, async () => {});
  async function consumeStatus(nonce, second) {
    if (gate) return gate.consumeStatus(intake, Buffer.from(nonce, "hex"), second);
    await authorized(gate, intake, (writer) =>
      intake.query("SELECT sv_box.consume_status($1,$2,$3,$4)", [
        pin,
        Buffer.from(nonce, "hex"),
        second,
        writer,
      ]),
    );
  }
  async function lookup(voter) {
    need(typeof voter === "string" && /^[a-f0-9]{512}$/.test(voter), "unknown-key");
    const {
      rows: [row],
    } = await authorized(gate, intake, (writer) =>
      intake.query("SELECT * FROM sv_box.latest($1,$2,$3)", [pin, voter, writer]),
    );
    if (!row) return null;
    if (!row.receipt) return { state: "pending" };
    const packet = JSON.parse(row.packet),
      ticket = JSON.parse(row.receipt);
    const checked = await checkEnvelope(trust, packet);
    need(
      packet[0][0] === voter && checked.electionPin === pin && checked.tracker === ticket[3],
      "receipt-mismatch",
    );
    verify("box-receipt", trust, ticket);
    return [packet, ticket];
  }
  async function accept(packet) {
    const result = await submit(intake, trust, packet, gate);
    return result.state === "accepted" ? result.ticket : result;
  }
  return {
    e,
    trust: structuredClone(trust),
    consumeStatus,
    lookup,
    accept,
    close: () => intake.end(),
  };
}

// archive.createOnce must retain exact bytes or leave an existing version alone.
// archive.read(key) returns {bytes: Buffer, version: string} or null on verified
// absence only. Timeouts, permission errors and unprotected versions must throw.
// sign(message) returns a lowercase RSA-PSS signature over the message as bytes.
export async function retainNext(worker: Pool, trust, sign: Sign, archive: Archive, gate?: Gate) {
  const [pin] = trust;
  const {
    rows: [row],
  } = await worker.query("SELECT * FROM sv_box.next_packet($1,$2)", [pin, gate?.binding ?? ""]);
  if (!row) {
    await authorized(gate, worker, async () => {});
    return false;
  }
  const packet = JSON.parse(row.packet);
  const checked = await checkEnvelope(trust, packet);
  need(checked.electionPin === pin && checked.tracker === row.tracker, "invalid-reservation");
  const e = await B.election(trust[0], trust[1]);
  const slot = Number(row.slot),
    second = Number(row.received);
  need(e.start <= second && second < e.stop, "outside-window");
  const key = slotKey(pin, slot);
  const fields = [pin, String(slot), String(second), row.tracker];
  let retained = await archive.read(key);
  if (!retained) {
    if (gate) await gate.run(worker, async () => {});
    const sig = await sign(await B.message(e, slot, second, row.tracker));
    const ticket = [...fields, sig];
    await B.receipt(e, ticket, row.tracker);
    const candidate = bytes(["cast", packet, ticket]);
    const proposed = gate ? await gate.offer(slot, candidate) : candidate;
    const offered = JSON.parse(proposed.toString("utf8"))[2];
    need(
      fields.every((v, i) => v === offered[i]) && bytes(["cast", packet, offered]).equals(proposed),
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
  const ticket = JSON.parse(retained.bytes.toString("utf8"))[2];
  need(
    fields.every((v, i) => v === ticket[i]) &&
      bytes(["cast", packet, ticket]).equals(retained.bytes),
    "archive-conflict",
  );
  verify("box-receipt", trust, ticket);
  if (gate) await gate.retain(slot, retained.version, sha(retained.bytes));
  const confirm = (writer) =>
    worker.query("SELECT sv_box.confirm($1,$2,$3,$4,$5,$6)", [
      pin,
      slot,
      ticket[4],
      retained.version,
      sha(retained.bytes),
      writer,
    ]);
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
}: BatchOptions) {
  need(
    Number.isSafeInteger(maxRows) && maxRows > 0 && Number.isSafeInteger(budgetMs) && budgetMs >= 0,
    "invalid-work-budget",
  );
  const started = performance.now();
  let processed = 0;
  while (processed < maxRows) {
    if (signal?.aborted) return { processed, reason: "aborted" };
    if (performance.now() - started >= budgetMs) return { processed, reason: "budget" };
    if (!(await retainNext(worker, trust, sign, archive, gate)))
      return { processed, reason: "idle" };
    processed++;
  }
  return { processed, reason: "limit" };
}

// Recovery must match the independently retained freeze summary. This
// prevents accepting a valid but different board, including a shorter prefix.
export async function recoverBoard(trust, roll, checkpoint, archive, output) {
  need(
    checkpoint?.check === "proposed-close" &&
      checkpoint.electionPin === trust[0] &&
      /^[a-f0-9]{64}$/.test(checkpoint.close) &&
      /^[a-f0-9]{64}$/.test(checkpoint.boardHash),
    "invalid-recovery-checkpoint",
  );
  return reconstruct(trust, roll, checkpoint.admissions, archive, output, null, checkpoint);
}
export async function reconstruct(
  trust,
  roll,
  count,
  archive,
  output,
  expectedPage,
  checkpoint = null,
  live = false,
) {
  need(Number.isSafeInteger(count) && count >= 0 && count <= 0xffffffff, "invalid-size");
  const e = await validateRoll(trust, roll);
  const tmp = output + "." + W.hex(B.random(12)) + ".tmp";
  const file = await open(tmp, "wx", 0o600);
  const hash = createHash("sha256");
  const append = (data) => {
    hash.update(data);
    return file.writeFile(data);
  };
  try {
    try {
      await append(bytes(["sv-box-1", trust[1]]));
      for (const k of roll) await append(bytes(["key", k]));
      let page;
      for (let i = 0; i < count; i++) {
        if (expectedPage && i % 512 === 0) page = await expectedPage(i);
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
  trust,
  roll: string[],
  archive: Archive,
  output: string,
  gate?: Gate,
) {
  const {
    rows: [row],
  } = await authorized(gate, closer, (writer) =>
    closer.query("SELECT sv_box.freeze($1,$2) AS slots", [trust[0], writer]),
  );
  return reconstruct(
    trust,
    roll,
    Number(row.slots),
    archive,
    output,
    async (offset) =>
      (await closer.query("SELECT * FROM sv_box.frozen_page($1,$2)", [trust[0], offset])).rows,
  );
}
