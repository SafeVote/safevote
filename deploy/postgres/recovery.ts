// A second, separately administered PostgreSQL writer gates every protected
// admission. It retains object hashes, versions and at most one in-flight row.
// Witness certificates are domain separated from the terminal close.
import type { Pool, PoolClient } from "pg";
import { createHash, randomBytes } from "node:crypto";
import { createReadStream } from "node:fs";
import { createInterface } from "node:readline";
import { open, readFile, rename, unlink, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { B, W, verify, signature, read } from "../../remote/shared.ts";
import type { Archive, Roles } from "./intake.ts";
import { insertPoll, reconstruct, validateRoll } from "./intake.ts";
export type LiveRequest = [
  format: "sv-live-1",
  pin: string,
  generation: string,
  phase: "live" | "handoff",
  retained: string,
  head: string,
  nonce: string,
  successor: string,
];
type Statement = [request: LiveRequest, close: string, boardHash: string, turnout: string];
type WitnessVote = [index: string, signature: string];
type Attestation = [Statement, WitnessVote];
type Certificate = [Statement, WitnessVote[]];
type PrefixReader = {
  trust: unknown;
  roll: string[];
  observer: Pool;
  archive: Archive;
  request: LiveRequest;
};
type Activation = { owner: Pool; target: Pool; trust: unknown; token: string };
type Promotion = Activation & {
  roles: Roles;
  roll: string[];
  archive: Archive;
  certificate: Certificate;
};
const { need } = B;
const sha = (data) => createHash("sha256").update(data).digest();
const nonce = () => randomBytes(32).toString("hex");
const raw = (h) => Buffer.from(W.raw(h, 32));
const initial = (pin) => sha(raw(pin));
export const bindingFor = (token: string) => sha(raw(token)).toString("hex");
const message = (payload) =>
  sha(Buffer.concat([Buffer.from("SafeVote/live-1\0"), Buffer.from(JSON.stringify(payload))]));
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
function checkRequest(pin: string, request: unknown): asserts request is LiveRequest {
  const [format, election, generation, phase, retained, head, challenge, successor] = W.arr(request, 8);
  need(
    format === "sv-live-1" &&
      election === pin &&
      B.number(generation) > 0 &&
      (phase === "live" || phase === "handoff"),
    "invalid-challenge",
  );
  B.number(retained);
  raw(head);
  raw(challenge);
  if (phase === "handoff") raw(successor);
  else need(successor === "", "invalid-challenge");
}
function extend(head, row) {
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

export async function initializeGate(owner: Pool, pin: string, token: string) {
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

// Only these methods are needed by running servers. All comparisons are to
// independent state under the authority's shared writer lock.
export function writerGate(pool: Pool, pin: string, token: string) {
  const binding = bindingFor(token);
  const args = [pin, raw(token)];
  async function run<T>(
    primary: Pool,
    action: (binding: string, client: PoolClient) => Promise<T>,
    catchupSlot?: number,
  ) {
    return transaction(pool, async (client) => {
      const {
        rows: [live],
      } = await client.query("SELECT * FROM sv_guard.enter($1,$2)", args);
      async function assertPrefix(allowCatchup = false) {
        const {
          rows: [stored],
        } = await primary.query("SELECT * FROM sv_box.prefix($1,$2)", [pin, binding]);
        const current = stored && stored.retained === live.retained && stored.head.equals(live.head);
        const oneBehind =
          allowCatchup &&
          stored &&
          catchupSlot === Number(live.retained) - 1 &&
          Number(stored.retained) === catchupSlot &&
          live.previous_head &&
          stored.head.equals(live.previous_head);
        need(current || oneBehind, "authority-prefix-disagreement");
      }
      await assertPrefix(catchupSlot !== undefined);
      const result = await action(binding, client);
      await assertPrefix();
      return result;
    });
  }
  async function offer(slot: number, bytes: Buffer): Promise<Buffer> {
    const {
      rows: [row],
    } = await pool.query("SELECT sv_guard.offer($1,$2,$3,$4) AS bytes", [...args, slot, bytes]);
    return row.bytes;
  }
  async function retain(slot: number, version: string, hash: Buffer) {
    await pool.query("SELECT sv_guard.retain($1,$2,$3,$4,$5)", [...args, slot, version, hash]);
  }
  async function consumeStatus(primary: Pool, nonce: Buffer, second: number) {
    await run(primary, async (_, client) => {
      await client.query("SELECT sv_guard.consume_status($1,$2,$3,$4)", [...args, nonce, second]);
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
) {
  raw(oldBinding);
  raw(successor);
  need(successor !== oldBinding, "reused-writer");
  await transaction(owner, async (client) => {
    const {
      rows: [boundary],
    } = await client.query(
      `UPDATE sv_guard.writer w SET stopped=true,
      successor=$3,challenge=$4 WHERE pin=$1 AND binding=$2 AND NOT stopped
      AND NOT EXISTS (SELECT 1 FROM sv_guard.transition t WHERE t.pin=w.pin AND t.binding=$3) RETURNING retained,head,intent`,
      [pin, oldBinding, successor, nonce()],
    );
    need(boundary, "writer-fenced");
    // Lock order is always authority, then primary. Once the independent fence
    // commits even direct, stale application SQL is rejected by the old primary.
    // If the process crashes between commits, the same halt can be retried.
    await transaction(primary, async (source) => {
      const {
        rows: [old],
      } = await source.query(
        `UPDATE sv_box.poll SET retired=true WHERE pin=$1 AND writer_hash=$2
         RETURNING slots,retained,archive_root`,
        [pin, oldBinding],
      );
      need(old, "wrong-primary");
      // A stale snapshot may trail the independent prefix. Never switch away
      // from an unexplained branch or a locally pending, unprotected return.
      need(+old.retained <= +boundary.retained, "authority-rollback");
      const expected =
        old.retained === boundary.retained
          ? boundary.head
          : old.retained === "0"
            ? initial(pin)
            : (
                await client.query("SELECT head FROM sv_guard.record WHERE pin=$1 AND slot=$2", [
                  pin,
                  +old.retained - 1,
                ])
              ).rows[0]?.head;
      need(expected && old.archive_root.equals(expected), "authority-prefix-disagreement");
      if (old.slots !== old.retained) {
        need(
          old.retained === boundary.retained && +old.slots === +old.retained + 1 && boundary.intent,
          "drain-required",
        );
        const {
          rows: [pending],
        } = await source.query(
          "SELECT packet,received,tracker FROM sv_box.admission WHERE pin=$1 AND slot=$2",
          [pin, old.retained],
        );
        const [, packet, ticket] = JSON.parse(boundary.intent.toString("utf8"));
        need(
          pending &&
            pending.packet === JSON.stringify(packet) &&
            ticket[1] === old.retained &&
            ticket[2] === pending.received &&
            ticket[3] === pending.tracker,
          "authority-intent-conflict",
        );
      }
    });
  });
}

// Retrying a pending remote write after the old host disappears always uses
// the byte-exact first offer. Approval later requires an independent Lean replay.
export async function settle(owner: Pool, trust, archive: Archive) {
  const [pin] = trust;
  verify("box-config", trust, []);
  const {
    rows: [p],
  } = await owner.query("SELECT * FROM sv_guard.writer WHERE pin=$1 AND stopped", [pin]);
  need(p, "stop-required");
  if (!p.intent) return;
  const row = JSON.parse(p.intent.toString("utf8"));
  need(
    row[0] === "cast" &&
      row.length === 3 &&
      row[2][1] === p.retained &&
      verify("box-envelope", trust, row[1]).tracker === verify("box-receipt", trust, row[2]).tracker,
    "invalid-intent",
  );
  const key = pin + "/slots/" + String(p.retained).padStart(10, "0");
  if (!(await archive.read(key))) await archive.createOnce(key, p.intent);
  const stored = await archive.read(key);
  need(stored?.version && stored.bytes.equals(p.intent), "archive-conflict");
  const version = stored.version,
    hash = sha(stored.bytes);
  const newHead = extend(p.head, { slot: p.retained, body_hash: hash, object_version: version });
  await transaction(owner, async (client) => {
    const { rowCount } = await client.query(
      `UPDATE sv_guard.writer SET retained=retained+1,
      intent=NULL,head=$5 WHERE pin=$1 AND stopped AND challenge=$2 AND retained=$3 AND intent=$4`,
      [pin, p.challenge, p.retained, p.intent, newHead],
    );
    need(rowCount === 1, "stale-intent");
    await client.query("INSERT INTO sv_guard.record VALUES($1,$2,$3,$4,$5)", [
      pin,
      p.retained,
      hash,
      version,
      newHead,
    ]);
  });
}

export async function challenge(observer: Pool, pin: string, requested = nonce()): Promise<LiveRequest> {
  raw(requested);
  const {
    rows: [p],
  } = await observer.query("SELECT * FROM sv_guard.observation($1)", [pin]);
  need(p && (!p.stopped || !p.pending), "unsettled-authority");
  return [
    "sv-live-1",
    pin,
    p.generation,
    p.stopped ? "handoff" : "live",
    p.retained,
    p.head.toString("hex"),
    p.challenge ?? requested,
    p.successor ?? "",
  ];
}
async function page(observer, pin, from, count) {
  const { rows } = await observer.query(
    `SELECT slot,object_version,body_hash,head FROM sv_guard.record
    WHERE pin=$1 AND slot>=$2 AND slot<$3 ORDER BY slot LIMIT 512`,
    [pin, from, count],
  );
  return rows;
}
async function withBoard<T>(
  { trust, roll, observer, archive, request }: PrefixReader,
  prior: LiveRequest | null,
  fn: (replay: {
    board: string;
    statement: Statement;
    summary: Awaited<ReturnType<typeof reconstruct>>;
    head: Buffer;
  }) => Promise<T>,
) {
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
  const checkPrior = (n) => {
    if (prior && n === +prior[4]) need(prior[5] === head.toString("hex"), "checkpoint-fork");
  };
  checkPrior(0);
  const expected = async (offset) => {
    const rows = await page(observer, pin, offset, count);
    for (const row of rows) {
      head = extend(head, row);
      need(head.equals(row.head), "history-fork");
      checkPrior(Number(row.slot) + 1);
    }
    return rows;
  };
  const dir = await mkdtemp(join(tmpdir(), "safevote-prefix-"));
  try {
    const board = join(dir, "board");
    const summary = await reconstruct(trust, roll, count, archive, board, expected, null, live);
    need(head.toString("hex") === request[5], "prefix-root-mismatch");
    const statement: Statement = [request, summary.close, summary.boardHash, String(summary.turnout)];
    return await fn({ board, statement, summary, head });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

// Serialize per-witness updates. A crash can leave a lock requiring operator
// review. Never discard the witness cursor in order to make a signature pass.
export async function attest(options: PrefixReader, keyFile: string): Promise<Attestation> {
  const { trust, request } = options,
    pin = trust[0];
  const key = read(keyFile),
    index = String(key.i);
  need(key.pin === pin, "wrong-witness");
  const state = keyFile + ".prefix",
    lock = await open(state + ".lock", "wx", 0o600);
  try {
    let prior;
    try {
      prior = JSON.parse(await readFile(state, "utf8"));
      checkRequest(pin, prior);
    } catch (e) {
      if (e.code !== "ENOENT") throw e;
    }
    return await withBoard<Attestation>(options, prior, async ({ statement }) => {
      const sig = signature(key.key, message(statement));
      need(await W.signed(trust[1][9][key.i], message(statement), sig), "wrong-witness");
      const cursor = request;
      const tmp = state + "." + nonce();
      const out = await open(tmp, "wx", 0o600);
      try {
        await out.writeFile(JSON.stringify(cursor));
        await out.sync();
      } finally {
        await out.close();
      }
      await rename(tmp, state);
      const folder = await open(dirname(state), "r");
      try {
        await folder.sync();
      } finally {
        await folder.close();
      }
      return [statement, [index, sig]];
    });
  } finally {
    await lock.close();
    await unlink(state + ".lock");
  }
}
export async function certify(
  trust,
  request: LiveRequest,
  attestations: Attestation[],
): Promise<Certificate> {
  checkRequest(trust[0], request);
  verify("box-config", trust, []);
  const statement = attestations[0]?.[0];
  need(
    request[0] === "sv-live-1" &&
      request[1] === trust[0] &&
      same(statement?.[0], request) &&
      attestations.every((a) => same(a[0], statement)),
    "checkpoint-disagreement",
  );
  const [, close, boardHash, turnout] = W.arr(statement, 4);
  raw(close);
  raw(boardHash);
  need(B.number(turnout) <= B.number(request[4]), "impossible-turnout");
  const signatures = attestations.map((a) => a[1]);
  await W.quorum(trust[1][9], message(statement), signatures, "checkpoint-quorum");
  return [statement, signatures];
}
export async function verifyCheckpoint(trust, request: LiveRequest, certificate: Certificate) {
  const [statement, signatures] = W.arr(certificate, 2);
  await certify(
    trust,
    request,
    signatures.map((s) => [statement, s]),
  );
  return {
    generation: +request[2],
    phase: request[3],
    admissions: +request[4],
    close: statement[1],
    boardHash: statement[2],
    turnout: +statement[3],
  };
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
}: Promotion) {
  const pin = trust[0],
    binding = bindingFor(token),
    instance = nonce();
  const request = await challenge(owner, pin);
  need(request[3] === "handoff" && request[7] === binding, "wrong-successor");
  const summary = await verifyCheckpoint(trust, request, certificate);
  const e = await validateRoll(trust, roll);
  await withBoard(
    { trust, roll, observer: owner, archive, request },
    null,
    async ({ board, statement, head }) => {
      need(same(statement, certificate[0]), "handoff-mismatch");
      await transaction(target, async (client) => {
        await insertPoll(client, e, roll, roles, binding, instance);
        let index = 0,
          last = "0",
          entries;
        const lines = createInterface({ input: createReadStream(board), crlfDelay: Infinity });
        for await (const line of lines) {
          const i = index++ - 1 - roll.length;
          if (i < 0) continue;
          if (i % 512 === 0) entries = await page(owner, pin, i, summary.admissions);
          const record = entries[i % 512];
          need(
            record?.slot === String(i) && sha(line + "\n").equals(record.body_hash),
            "changed-replay",
          );
          const [, packet, ticket] = JSON.parse(line);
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
            record.object_version,
            record.body_hash,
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
        const {
          rows: [claim],
        } = await client.query(
          `UPDATE sv_guard.writer SET generation=generation+1,
        binding=$3,stopped=false,successor=NULL,challenge=NULL WHERE pin=$1 AND generation=$2
        AND stopped AND successor=$3 AND challenge=$4 AND head=$5 AND retained=$6 AND intent IS NULL RETURNING generation`,
          [pin, request[2], binding, request[6], head, request[4]],
        );
        need(claim, "handoff-consumed");
        await client.query("INSERT INTO sv_guard.transition VALUES($1,$2,$3,$4,$5)", [
          pin,
          claim.generation,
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
export async function finishPromotion({ owner, target, trust, token }: Activation) {
  const pin = trust[0],
    binding = bindingFor(token);
  return transaction(owner, async (guard) => {
    const {
      rows: [live],
    } = await guard.query(
      `SELECT w.retained,w.generation,w.head,t.certificate,t.instance
      FROM sv_guard.writer w JOIN sv_guard.transition t USING(pin,generation,binding)
      WHERE pin=$1 AND binding=$2 AND NOT w.stopped AND w.generation>1 FOR SHARE OF w`,
      [pin, binding],
    );
    need(live, "writer-fenced");
    const certificate = JSON.parse(live.certificate),
      request = certificate[0][0];
    const summary = await verifyCheckpoint(trust, request, certificate);
    need(
      summary.phase === "handoff" &&
        BigInt(request[2]) + 1n === BigInt(live.generation) &&
        request[7] === binding &&
        request[4] === live.retained &&
        request[5] === live.head.toString("hex"),
      "stale-promotion",
    );
    await transaction(target, async (client) => {
      const {
        rows: [poll],
      } = await client.query(
        `SELECT * FROM sv_box.poll WHERE pin=$1 AND writer_hash=$2
        AND instance=$3 AND retired AND NOT frozen FOR UPDATE`,
        [pin, binding, live.instance],
      );
      need(
        poll &&
          poll.retained === live.retained &&
          poll.slots === live.retained &&
          poll.archive_root.equals(live.head),
        "wrong-candidate",
      );
      const keys = await client.query("SELECT voter FROM sv_box.roll WHERE pin=$1 ORDER BY voter", [
        pin,
      ]);
      const e = await validateRoll(
        trust,
        keys.rows.map((row) => row.voter),
      );
      need(+poll.opens === e.start && +poll.stops === e.stop, "wrong-database");
      let head = initial(pin),
        last = "0",
        count = 0;
      while (true) {
        const { rows } = await client.query(
          `SELECT a.*,t.receipt,t.body_hash,t.object_version
          FROM sv_box.admission a LEFT JOIN sv_box.evidence t USING(pin,slot)
          WHERE a.pin=$1 AND a.slot >= $2 ORDER BY a.slot LIMIT 512`,
          [pin, count],
        );
        for (const row of rows) {
          const packet = JSON.parse(row.packet),
            ticket = JSON.parse(row.receipt);
          need(
            row.slot === String(count++) &&
              packet[0][0] === row.voter &&
              packet[0][1] === row.revision &&
              ticket[0] === pin &&
              ticket[1] === row.slot &&
              ticket[2] === row.received &&
              ticket[3] === row.tracker &&
              sha('["cast",' + row.packet + "," + row.receipt + "]\n").equals(row.body_hash),
            "damaged-candidate",
          );
          head = extend(head, row);
          last = row.received;
        }
        if (rows.length < 512) break;
      }
      need(
        count === summary.admissions && last === poll.last_second && head.equals(live.head),
        "damaged-candidate",
      );
      await client.query("UPDATE sv_box.poll SET retired=false WHERE pin=$1", [pin]);
    });
    return summary;
  });
}
