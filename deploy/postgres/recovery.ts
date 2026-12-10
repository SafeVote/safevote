// A second, separately administered PostgreSQL writer gates every protected
// admission. It retains object hashes, versions and at most one in-flight row.
// Witness certificates are domain separated from the terminal close.
import type { Pool, PoolClient } from "pg";
import { createHash, randomBytes } from "node:crypto";
import { createReadStream } from "node:fs";
import { createInterface } from "node:readline";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { setTimeout as pause } from "node:timers/promises";
import { join } from "node:path";
import { B, W, verify, signature } from "../../remote/shared.ts";
import { insertPoll, reconstruct, validateRoll } from "./intake.ts";
import type { BoxTrust as Trust } from "../../remote/shared.ts";
import type { Archive, Evidence, FrozenBoard, Link, Roles, WriterGate } from "./wire.ts";
import {
  at,
  bytea,
  isCastRow,
  isPacket,
  isTicket,
  linkOf,
  need,
  optionalBytea,
  optionalText,
  rows,
  text,
  tuple,
} from "./wire.ts";
import {
  withWitness,
  checkRequest,
  checkpointMessage as message,
  requirePrefix,
  type LiveRequest,
  type Statement,
  type WitnessVote,
  type Attestation,
} from "../../remote/witness-state.ts";
export type { LiveRequest } from "../../remote/witness-state.ts";
export type { WriterGate } from "./wire.ts";
export type Certificate = [Statement, WitnessVote[]];
export type CheckpointSummary = {
  generation: number;
  phase: "live" | "handoff";
  admissions: number;
  close: string;
  boardHash: string;
  turnout: number;
};
export type PrefixReader = {
  trust: Trust;
  roll: string[];
  observer: Pool;
  archive: Archive;
  request: LiveRequest;
};
export type Activation = { owner: Pool; target: Pool; trust: Trust; token: string };
export type Promotion = Activation & {
  roles: Roles;
  roll: string[];
  archive: Archive;
  certificate: unknown;
};
type Replay = { board: string; statement: Statement; summary: FrozenBoard; head: Buffer };
const sha = (data: Uint8Array | string): Buffer => createHash("sha256").update(data).digest();
const nonce = (): string => randomBytes(32).toString("hex");
const raw = (h: unknown): Buffer => Buffer.from(W.raw(h, 32));
const initial = (pin: string): Buffer => sha(raw(pin));
export const bindingFor = (token: string): string => sha(raw(token)).toString("hex");
const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);
// WebCrypto wants a view over a plain ArrayBuffer. The bytes are unchanged.
const digest = (statement: Statement): Uint8Array<ArrayBuffer> =>
  Uint8Array.from(message(statement));
const isVote = (value: unknown): value is WitnessVote =>
  Array.isArray(value) &&
  value.length === 2 &&
  typeof value[0] === "string" &&
  typeof value[1] === "string";
function extend(head: Buffer, row: Evidence): Buffer {
  const slot = Buffer.alloc(8);
  slot.writeBigUInt64BE(BigInt(row.slot));
  return sha(Buffer.concat([head, slot, row.body_hash, sha(row.object_version)]));
}
async function transaction<T>(pool: Pool, fn: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const result = await fn(client);
    await client.query("COMMIT");
    return result;
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}

export async function initializeGate(owner: Pool, pin: string, token: string): Promise<void> {
  const binding = bindingFor(token);
  await transaction(owner, async (c) => {
    await c.query("INSERT INTO sv_guard.writer(pin,generation,binding,head) VALUES($1,1,$2,$3)", [
      pin,
      binding,
      initial(pin),
    ]);
    await c.query(
      "INSERT INTO sv_guard.transition(pin,generation,certificate,instance,binding) VALUES($1,1,'genesis','',$2)",
      [pin, binding],
    );
  });
}

// The primary serves the authority's prefix, lacks exactly its last row, or neither.
type Agreement = "current" | "behind" | "apart";
// Milliseconds a caller waits before each further look at a primary that is one row behind.
const patience = [10, 30, 90];

// Only these methods are needed by running servers. All comparisons are to
// independent state under the authority's shared writer lock. `wait` is the
// pause between two looks at a primary that is one row behind.
export function writerGate(
  pool: Pool,
  pin: string,
  token: string,
  wait: (ms: number) => Promise<unknown> = pause,
): WriterGate {
  const binding = bindingFor(token);
  const args = [pin, raw(token)];
  // Takes the shared writer lock. `agreement` then compares the primary's own
  // prefix with the authority's, and `last` is the authority's newest slot.
  async function entered(
    client: PoolClient,
    primary: Pool,
  ): Promise<{ last: number; agreement: () => Promise<Agreement> }> {
    const [live] = await rows(client, "SELECT * FROM sv_guard.enter($1,$2)", args);
    need(live, "writer-fenced");
    const retained = text(live, "retained"),
      head = bytea(live, "head"),
      previous = optionalBytea(live, "previous_head");
    const agreement = async (): Promise<Agreement> => {
      const [stored] = await rows(primary, "SELECT * FROM sv_box.prefix($1,$2)", [pin, binding]);
      if (!stored) return "apart";
      const root = bytea(stored, "head");
      if (stored["retained"] === retained && root.equals(head)) return "current";
      const oneBehind =
        Number(stored["retained"]) === Number(retained) - 1 && previous && root.equals(previous);
      return oneBehind ? "behind" : "apart";
    };
    return { last: Number(retained) - 1, agreement };
  }
  // `catchupSlot` names the one slot the primary may still lack: the slot whose
  // confirmation the caller is about to make. For every other caller a primary
  // that is exactly one row behind is a confirmation in progress, which follows
  // its retention within milliseconds. That caller lets go of the writer lock
  // and looks again before it refuses, so a voter is not told to try again for
  // a state that is about to pass. Any other disagreement is refused at once.
  async function run<T>(
    primary: Pool,
    action: (binding: string, client: PoolClient) => Promise<T>,
    catchupSlot?: number,
  ): Promise<T> {
    for (let attempt = 0; ; attempt++) {
      const done = await transaction(pool, async (client): Promise<{ result: T } | null> => {
        const { last, agreement } = await entered(client, primary);
        const before = await agreement();
        if (before === "behind" && catchupSlot !== last) return null;
        need(before !== "apart", "authority-prefix-disagreement");
        const result = await action(binding, client);
        need((await agreement()) === "current", "authority-prefix-disagreement");
        return { result };
      });
      if (done) return done.result;
      const ms = patience[attempt];
      need(ms !== undefined, "authority-prefix-disagreement");
      await wait(ms);
    }
  }
  async function offer(slot: number, bytes: Buffer): Promise<Buffer> {
    const [row] = await rows(pool, "SELECT sv_guard.offer($1,$2,$3,$4) AS bytes", [
      ...args,
      slot,
      bytes,
    ]);
    need(row, "invalid-database-row");
    return bytea(row, "bytes");
  }
  // The authority's prefix moves only for a primary that still serves the slot
  // before it. sv_guard.retain locks the writer row, so a stop waits for this
  // commit, and a source that an interrupted stop has already retired is found
  // here. Otherwise the authority could pass a retired source by one row, and
  // neither a confirmation nor a repeated halt could bring the two together.
  async function retain(primary: Pool, slot: number, version: string, hash: Buffer): Promise<void> {
    await transaction(pool, async (client) => {
      await client.query("SELECT sv_guard.retain($1,$2,$3,$4,$5)", [...args, slot, version, hash]);
      const { last, agreement } = await entered(client, primary);
      const after = await agreement();
      need(
        after === "current" || (after === "behind" && slot === last),
        "authority-prefix-disagreement",
      );
    });
  }
  async function consumeStatus(primary: Pool, used: Buffer, second: number): Promise<void> {
    await run(primary, async (_, client) => {
      await client.query("SELECT sv_guard.consume_status($1,$2,$3,$4)", [...args, used, second]);
    });
  }
  return { binding, run, offer, retain, consumeStatus };
}

// The new private token must be generated off the retired deployment and
// remain there. Only its SHA-256 digest is committed before witnesses sign.
export async function halt(
  owner: Pool,
  primary: Pool,
  pin: string,
  oldBinding: string,
  successor: string,
): Promise<void> {
  raw(oldBinding);
  raw(successor);
  need(successor !== oldBinding, "reused-writer");
  await transaction(owner, async (client) => {
    const [boundary] = await rows(
      client,
      `UPDATE sv_guard.writer w SET stopped=true,
      successor=$3,challenge=$4 WHERE pin=$1 AND binding=$2 AND NOT stopped
      AND NOT EXISTS (SELECT 1 FROM sv_guard.transition t WHERE t.pin=w.pin AND t.binding=$3) RETURNING retained,head,intent,
      (SELECT instance FROM sv_guard.transition t WHERE t.pin=w.pin AND t.generation=w.generation) AS instance`,
      [pin, oldBinding, successor, nonce()],
    );
    need(boundary, "writer-fenced");
    const retained = text(boundary, "retained"),
      head = bytea(boundary, "head"),
      intent = optionalBytea(boundary, "intent");
    // Lock order is always authority, then primary. Once the independent fence
    // commits even direct, stale application SQL is rejected by the old primary.
    // If the process crashes between commits, the same halt can be retried.
    await transaction(primary, async (source) => {
      // A candidate that lost an earlier promotion carries the same binding.
      // Only the instance the authority bound to this generation is the source.
      const [old] = await rows(
        source,
        `UPDATE sv_box.poll SET retired=true WHERE pin=$1 AND writer_hash=$2 AND instance=$3
         RETURNING slots,retained,archive_root,frozen,ended`,
        [pin, oldBinding, text(boundary, "instance")],
      );
      need(old, "wrong-primary");
      need(!old["frozen"], "already-frozen");
      // The authority row is already locked. If its commit is lost, the
      // retired source still holds this bit for the next halt attempt.
      need(typeof old["ended"] === "boolean", "wrong-primary");
      if (old["ended"])
        await client.query("UPDATE sv_guard.writer SET ended=true WHERE pin=$1", [pin]);
      const local = text(old, "retained"),
        slots = text(old, "slots");
      // A stale snapshot may trail the independent prefix. Never switch away
      // from an unexplained branch or a locally pending, unprotected return.
      need(+local <= +retained, "authority-rollback");
      const expected =
        local === retained
          ? head
          : local === "0"
            ? initial(pin)
            : (
                await rows(client, "SELECT head FROM sv_guard.record WHERE pin=$1 AND slot=$2", [
                  pin,
                  +local - 1,
                ])
              )[0]?.["head"];
      need(
        Buffer.isBuffer(expected) && bytea(old, "archive_root").equals(expected),
        "authority-prefix-disagreement",
      );
      if (slots !== local) {
        need(local === retained && +slots === +local + 1 && intent, "drain-required");
        const [pending] = await rows(
          source,
          "SELECT packet,received,tracker FROM sv_box.admission WHERE pin=$1 AND slot=$2",
          [pin, local],
        );
        const row: unknown = JSON.parse(intent.toString("utf8")),
          ticket = at(row, 2);
        need(
          pending &&
            pending["packet"] === JSON.stringify(at(row, 1)) &&
            isTicket(ticket) &&
            ticket[1] === local &&
            ticket[2] === pending["received"] &&
            ticket[3] === pending["tracker"],
          "authority-intent-conflict",
        );
      }
    });
  });
}

// Retrying a pending remote write after the old host disappears always uses
// the byte-exact first offer. Approval later requires an independent Lean replay.
export async function settle(owner: Pool, trust: Trust, archive: Archive): Promise<void> {
  const [pin] = trust;
  verify("box-config", trust, []);
  const [p] = await rows(owner, "SELECT * FROM sv_guard.writer WHERE pin=$1 AND stopped", [pin]);
  need(p, "stop-required");
  const intent = optionalBytea(p, "intent");
  if (!intent) return;
  const retained = text(p, "retained"),
    challenged = p["challenge"];
  const row: unknown = JSON.parse(intent.toString("utf8"));
  need(
    Array.isArray(row) &&
      row.length === 3 &&
      at(row, 0) === "cast" &&
      at(at(row, 2), 1) === retained &&
      verify("box-envelope", trust, at(row, 1)).tracker ===
        verify("box-receipt", trust, at(row, 2)).tracker,
    "invalid-intent",
  );
  const key = pin + "/slots/" + retained.padStart(10, "0");
  if (!(await archive.read(key))) await archive.createOnce(key, intent);
  const stored = await archive.read(key);
  need(stored?.version && stored.bytes.equals(intent), "archive-conflict");
  const version = stored.version,
    hash = sha(stored.bytes);
  const newHead = extend(bytea(p, "head"), {
    slot: retained,
    body_hash: hash,
    object_version: version,
  });
  await transaction(owner, async (client) => {
    const { rowCount } = await client.query(
      `UPDATE sv_guard.writer SET retained=retained+1,
      intent=NULL,head=$5 WHERE pin=$1 AND stopped AND challenge=$2 AND retained=$3 AND intent=$4`,
      [pin, challenged, retained, intent, newHead],
    );
    need(rowCount === 1, "stale-intent");
    await client.query("INSERT INTO sv_guard.record VALUES($1,$2,$3,$4,$5)", [
      pin,
      retained,
      hash,
      version,
      newHead,
    ]);
  });
}

export async function challenge(
  observer: Pool,
  pin: string,
  requested: string = nonce(),
): Promise<LiveRequest> {
  raw(requested);
  const [p] = await rows(observer, "SELECT * FROM sv_guard.observation($1)", [pin]);
  need(p && (!p["stopped"] || !p["pending"]), "unsettled-authority");
  return [
    "sv-live-1",
    pin,
    text(p, "generation"),
    p["stopped"] ? "handoff" : "live",
    text(p, "retained"),
    bytea(p, "head").toString("hex"),
    optionalText(p, "challenge") ?? requested,
    optionalText(p, "successor") ?? "",
  ];
}
async function page(observer: Pool, pin: string, from: number, count: number): Promise<Link[]> {
  const found = await rows(
    observer,
    `SELECT slot,object_version,body_hash,head FROM sv_guard.record
    WHERE pin=$1 AND slot>=$2 AND slot<$3 ORDER BY slot LIMIT 512`,
    [pin, from, count],
  );
  return found.map(linkOf);
}
async function withBoard<T>(
  { trust, roll, observer, archive, request }: PrefixReader,
  prior: LiveRequest | null,
  fn: (replay: Replay) => Promise<T>,
): Promise<T> {
  checkRequest(trust[0], request);
  const pin = trust[0],
    count = B.number(request[4]);
  const current = await challenge(observer, pin, request[6]);
  // A live challenge is an exact prefix. Later appends may proceed while an
  // observer reads it. A handoff must still match the entire stopped state.
  const live = request[3] === "live";
  need(
    same(request, current) ||
      (live &&
        current[3] === "live" &&
        count < +current[4] &&
        same(request.slice(0, 4), current.slice(0, 4)) &&
        request.length === 8 &&
        request[7] === ""),
    "stale-challenge",
  );
  if (prior) {
    checkRequest(pin, prior);
    need(
      +prior[4] <= count &&
        +prior[2] <= +request[2] &&
        (prior[2] !== request[2] || prior[3] !== "handoff" || same(prior, request)),
      "checkpoint-rollback",
    );
  }
  let head = initial(pin);
  const checkPrior = (n: number): void => {
    if (prior && n === +prior[4]) need(prior[5] === head.toString("hex"), "checkpoint-fork");
  };
  checkPrior(0);
  const expected = async (offset: number): Promise<Link[]> => {
    const links = await page(observer, pin, offset, count);
    for (const row of links) {
      head = extend(head, row);
      need(head.equals(row.head), "history-fork");
      checkPrior(Number(row.slot) + 1);
    }
    return links;
  };
  const dir = await mkdtemp(join(tmpdir(), "safevote-prefix-"));
  try {
    const board = join(dir, "board");
    const summary = await reconstruct(trust, roll, count, archive, board, expected, null, live);
    need(head.toString("hex") === request[5], "prefix-root-mismatch");
    const statement: Statement = [
      request,
      summary.close,
      summary.boardHash,
      String(summary.turnout),
    ];
    return await fn({ board, statement, summary, head });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

export async function attest(options: PrefixReader, keyFile: string): Promise<Attestation> {
  const { trust } = options;
  return withWitness(keyFile, async ({ witness, prior, closed, checkpoint }) => {
    need(witness.pin === trust[0], "wrong-witness");
    need(!closed, "witness-closed");
    return withBoard<Attestation>(
      options,
      prior?.[0] ?? null,
      async ({ board, statement, summary }) => {
        if (prior) await requirePrefix(board, options.roll.length, summary.admissions, prior);
        const sig = signature(witness.key, message(statement));
        need(await W.signed(trust[1][9][witness.i], digest(statement), sig), "wrong-witness");
        const attestation: Attestation = [statement, [String(witness.i), sig]];
        await checkpoint(attestation);
        return attestation;
      },
    );
  });
}
// The request and attestations may come straight from files. Everything the
// returned certificate carries has been compared or parsed here.
export async function certify(
  trust: Trust,
  request: unknown,
  attestations: unknown[],
): Promise<Certificate> {
  checkRequest(trust[0], request);
  verify("box-config", trust, []);
  const statement = at(attestations[0], 0);
  need(
    request[0] === "sv-live-1" &&
      request[1] === trust[0] &&
      same(at(statement, 0), request) &&
      attestations.every((a) => same(at(a, 0), statement)),
    "checkpoint-disagreement",
  );
  const [, close, boardHash, turnout] = tuple(statement, 4);
  // Equal JSON to the attested statement: the request was compared above and
  // the three remaining fields are canonical hex or decimal strings.
  const checked: Statement = [
    request,
    W.digits(close, 32),
    W.digits(boardHash, 32),
    String(B.number(turnout)),
  ];
  need(same(checked, statement), "checkpoint-disagreement");
  need(B.number(turnout) <= B.number(request[4]), "impossible-turnout");
  const signatures = attestations.map((a) => at(a, 1));
  await W.quorum(trust[1][9], digest(checked), signatures, "checkpoint-quorum");
  need(signatures.every(isVote), "checkpoint-quorum");
  return [checked, signatures];
}
async function checkCertificate(
  trust: Trust,
  request: unknown,
  certificate: unknown,
): Promise<Certificate> {
  const [statement, signatures] = tuple(certificate, 2);
  const votes: unknown[] = Array.isArray(signatures) ? signatures : [];
  return certify(
    trust,
    request,
    votes.map((s) => [statement, s]),
  );
}
function summarize([[request, close, boardHash, turnout]]: Certificate): CheckpointSummary {
  return {
    generation: +request[2],
    phase: request[3],
    admissions: +request[4],
    close,
    boardHash,
    turnout: +turnout,
  };
}
export async function verifyCheckpoint(
  trust: Trust,
  request: unknown,
  certificate: unknown,
): Promise<CheckpointSummary> {
  return summarize(await checkCertificate(trust, request, certificate));
}

// Rebuild a new, disabled primary from the public transcript. Claim a one-time
// transition only after the target has durably committed. Concurrent candidates
// get different instance IDs, even when using the same successor token.
export async function stagePromotion({
  owner,
  target,
  roles,
  trust,
  roll,
  archive,
  certificate,
  token,
}: Promotion): Promise<CheckpointSummary> {
  const pin = trust[0],
    binding = bindingFor(token),
    instance = nonce();
  const request = await challenge(owner, pin);
  need(request[3] === "handoff" && request[7] === binding, "wrong-successor");
  const checked = await checkCertificate(trust, request, certificate);
  const summary = summarize(checked),
    [certified] = checked;
  const e = await validateRoll(trust, roll);
  await withBoard(
    { trust, roll, observer: owner, archive, request },
    null,
    async ({ board, statement, head }) => {
      need(same(statement, certified), "handoff-mismatch");
      await transaction(target, async (client) => {
        await insertPoll(client, e, roll, roles, binding, instance);
        let index = 0,
          last = "0",
          entries: Link[] = [];
        const lines = createInterface({ input: createReadStream(board), crlfDelay: Infinity });
        for await (const line of lines) {
          const i = index++ - 1 - roll.length;
          if (i < 0) continue;
          if (i % 512 === 0) entries = await page(owner, pin, i, summary.admissions);
          const link = entries[i % 512];
          need(
            link?.slot === String(i) && sha(line + "\n").equals(link.body_hash),
            "changed-replay",
          );
          const row: unknown = JSON.parse(line);
          need(isCastRow(row), "changed-replay");
          const [, packet, ticket] = row;
          const [[voter, revision]] = packet;
          const [, slot, second, tracker] = ticket;
          await client.query("INSERT INTO sv_box.admission VALUES($1,$2,$3,$4,$5,$6,$7)", [
            pin,
            slot,
            voter,
            revision,
            second,
            JSON.stringify(packet),
            tracker,
          ]);
          await client.query("INSERT INTO sv_box.evidence VALUES($1,$2,$3,$4,$5)", [
            pin,
            slot,
            JSON.stringify(ticket),
            link.object_version,
            link.body_hash,
          ]);
          last = second;
        }
        need(index === 1 + roll.length + summary.admissions, "changed-replay");
        await client.query(
          `UPDATE sv_box.poll SET slots=$2,retained=$2,last_second=$3,
        archive_root=$4 WHERE pin=$1`,
          [pin, summary.admissions, last, head],
        );
      });
      await transaction(owner, async (client) => {
        const [claim] = await rows(
          client,
          `UPDATE sv_guard.writer SET generation=generation+1,
        binding=$3,stopped=false,successor=NULL,challenge=NULL WHERE pin=$1 AND generation=$2
        AND stopped AND successor=$3 AND challenge=$4 AND head=$5 AND retained=$6 AND intent IS NULL RETURNING generation`,
          [pin, request[2], binding, request[6], head, request[4]],
        );
        need(claim, "handoff-consumed");
        await client.query("INSERT INTO sv_guard.transition VALUES($1,$2,$3,$4,$5)", [
          pin,
          claim["generation"],
          JSON.stringify(certificate),
          instance,
          binding,
        ]);
      });
    },
  );
  return summary;
}

// Resume after a crash between the authority claim and target activation.
// Re-read the staged DB. Checking counters alone would let replaced rows,
// versions, prior receipts or per-voter revision indices pass unnoticed.
export async function finishPromotion({
  owner,
  target,
  trust,
  token,
}: Activation): Promise<CheckpointSummary> {
  const pin = trust[0],
    binding = bindingFor(token);
  return transaction(owner, async (guard) => {
    const [live] = await rows(
      guard,
      `SELECT w.retained,w.generation,w.head,w.ended,t.certificate,t.instance
      FROM sv_guard.writer w JOIN sv_guard.transition t USING(pin,generation,binding)
      WHERE pin=$1 AND binding=$2 AND NOT w.stopped AND w.generation>1 FOR SHARE OF w`,
      [pin, binding],
    );
    need(live, "writer-fenced");
    const retained = text(live, "retained"),
      liveHead = bytea(live, "head");
    const certificate: unknown = JSON.parse(text(live, "certificate"));
    const checked = await checkCertificate(trust, at(at(certificate, 0), 0), certificate);
    const summary = summarize(checked),
      [[request]] = checked;
    need(
      summary.phase === "handoff" &&
        BigInt(request[2]) + 1n === BigInt(text(live, "generation")) &&
        request[7] === binding &&
        request[4] === retained &&
        request[5] === liveHead.toString("hex"),
      "stale-promotion",
    );
    await transaction(target, async (client) => {
      const [poll] = await rows(
        client,
        `SELECT * FROM sv_box.poll WHERE pin=$1 AND writer_hash=$2
        AND instance=$3 AND retired AND NOT frozen FOR UPDATE`,
        [pin, binding, live["instance"]],
      );
      need(
        poll &&
          poll["retained"] === retained &&
          poll["slots"] === retained &&
          bytea(poll, "archive_root").equals(liveHead),
        "wrong-candidate",
      );
      const keys = await rows(client, "SELECT voter FROM sv_box.roll WHERE pin=$1 ORDER BY voter", [
        pin,
      ]);
      const e = await validateRoll(
        trust,
        keys.map((row) => text(row, "voter")),
      );
      need(Number(poll["opens"]) === e.start && Number(poll["stops"]) === e.stop, "wrong-database");
      let head = initial(pin),
        last = "0",
        count = 0;
      while (true) {
        // Keyset pages in slot order inside one transaction.
        const batch = await rows(
          client,
          `SELECT a.*,t.receipt,t.body_hash,t.object_version
          FROM sv_box.admission a LEFT JOIN sv_box.evidence t USING(pin,slot)
          WHERE a.pin=$1 AND a.slot >= $2 ORDER BY a.slot LIMIT 512`,
          [pin, count],
        );
        for (const row of batch) {
          const slot = text(row, "slot"),
            stored = text(row, "packet"),
            receipt = optionalText(row, "receipt"),
            bodyHash = row["body_hash"];
          const packet: unknown = JSON.parse(stored),
            ticket: unknown = receipt === null ? null : JSON.parse(receipt);
          need(
            slot === String(count++) &&
              isPacket(packet) &&
              isTicket(ticket) &&
              packet[0][0] === row["voter"] &&
              packet[0][1] === row["revision"] &&
              ticket[0] === pin &&
              ticket[1] === slot &&
              ticket[2] === row["received"] &&
              ticket[3] === row["tracker"] &&
              Buffer.isBuffer(bodyHash) &&
              sha('["cast",' + stored + "," + receipt + "]\n").equals(bodyHash),
            "damaged-candidate",
          );
          head = extend(head, {
            slot,
            body_hash: bodyHash,
            object_version: text(row, "object_version"),
          });
          last = ticket[2];
        }
        if (batch.length < 512) break;
      }
      need(
        count === summary.admissions && last === poll["last_second"] && head.equals(liveHead),
        "damaged-candidate",
      );
      // No staged target serves requests. Restore the cutoff in the same
      // commit that first enables this instance. Never clear a local latch.
      need(typeof live["ended"] === "boolean", "wrong-database");
      await client.query("UPDATE sv_box.poll SET ended=ended OR $2, retired=false WHERE pin=$1", [
        pin,
        live["ended"],
      ]);
    });
    return summary;
  });
}
