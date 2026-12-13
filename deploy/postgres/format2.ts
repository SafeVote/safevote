// Test-mode storage only. The coordinator owns the protocol. All pools must
// connect directly as one non-owner tenant login to the same writable primary.
// Do not switch roles to multiplex tenants or recycle login names while
// their data remains. The caller retains pool ownership.
import type { Pool, PoolClient } from "pg";
import { checkPollLogin, checkWriterGrants } from "./poll-config.ts";
import {
  recoverClock,
  type ClockReview,
  type ClockRepair,
} from "../../remote/format2/recover-clock.ts";
import { recoverAcknowledgment } from "../../remote/format2/recover-ack.ts";
import type { PrefixStore } from "../../remote/format2/prefix.ts";
import { copyCustody, type CustodyState } from "../../remote/format2/reservation-custody.ts";
import {
  openTallyRecorder,
  recordingStore,
  type OpenRecordingStore,
  type RecordingStore,
} from "../../remote/format2/coordinator.ts";
import {
  checkCustodyId,
  checkCustodyStartup,
  checkGuardedTip,
  authorizeWindow,
  readInstallation,
  type ActivationPin,
  initialCustodyId,
  type CustodyBinding,
} from "../../remote/format2/custody-dispatch.ts";
import {
  closeStages,
  emptyClosePrimary,
  requestLimit,
  responseLimit,
  type ClosePair,
  type CloseStage,
} from "../../remote/format2/close-custody.ts";
import type {
  CloseBinding,
  Persistence,
  Slot,
  Snapshot,
  Transaction,
} from "../../remote/format2/persistence.ts";
import {
  activeHead,
  type ActiveSchedule,
  clockDecision,
  verifiedWindowHead,
  verifyOpenStoreHead,
  type Head,
  type Pins,
} from "../../remote/format2/recording.ts";

export async function transaction<T>(
  pool: Pool,
  fn: (client: PoolClient) => Promise<T>,
): Promise<T> {
  const client = await pool.connect();
  let discard = false;
  try {
    await client.query("BEGIN ISOLATION LEVEL READ COMMITTED");
    await client.query(
      "SET LOCAL search_path = pg_catalog, pg_temp; SET LOCAL synchronous_commit = on",
    );
    const result = await fn(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    try {
      await client.query("ROLLBACK");
    } catch {
      discard = true;
    }
    throw error;
  } finally {
    client.release(discard);
  }
}

/** Migration owner only. Grant access to one ordinary application login,
 * never all roles or all future functions in the schema. */
export async function grantFormat2(
  owner: Pool,
  role: string,
  scope: "all" | "guarded" = "all",
): Promise<void> {
  await transaction(owner, (client) => grantFormat2InTransaction(client, role, scope));
}

/** Use only on an owner connection inside the migration transaction. */
export async function grantFormat2InTransaction(
  client: PoolClient,
  role: string,
  scope: "all" | "guarded",
): Promise<void> {
  const { rows } = await client.query<{ login: unknown }>(
    `
      SELECT pg_catalog.quote_ident(rolname) AS login FROM pg_catalog.pg_roles
      WHERE rolname::text=$1 AND rolcanlogin AND NOT rolsuper AND NOT rolbypassrls
        AND NOT pg_catalog.pg_has_role(oid, (SELECT nspowner FROM pg_catalog.pg_namespace WHERE nspname='sv_format2'), 'MEMBER')`,
    [role],
  );
  const login = rows[0]?.login;
  if (typeof login !== "string") throw Error("invalid-tenant");
  await client.query(`
      GRANT USAGE ON SCHEMA sv_format2 TO ${login};
      GRANT SELECT ON sv_format2.election,sv_format2.history,sv_format2.slots,
        sv_format2.frozen,sv_format2.journal TO ${login};
      GRANT EXECUTE ON FUNCTION
        sv_format2.provision(text,text,integer,text,bytea,bigint,bigint,text),
        sv_format2.observe_window(text,text,boolean),
        sv_format2.lock_election(text,text),
        sv_format2.reserve(text,text,integer,bytea,bytea),
        sv_format2.complete(text,text,integer,bytea,bytea,bytea,text,bytea),
        sv_format2.freeze_guarded(text,text,integer,text,text),
        sv_format2.bind_guarded(text,text,integer,text,text,text,text),
        sv_format2.save_guarded(text,text,integer,text,text,text,text,bytea,bytea) TO ${login}`);
  if (scope === "all")
    await client.query(`GRANT EXECUTE ON FUNCTION
      sv_format2.freeze(text,text,integer,text),
      sv_format2.save(text,text,text,bytea,bytea) TO ${login}`);
}

type Row = Record<string, unknown>;
function bytes(value: unknown): Buffer {
  if (!Buffer.isBuffer(value)) throw Error("damaged-history");
  return value;
}
function number(value: unknown): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value)) throw Error("damaged-history");
  return value;
}
function head(row: Row): Head {
  const root = row["root"];
  if (typeof root !== "string") throw Error("damaged-history");
  return { size: number(row["size"]), root };
}
function snapshot(row: Row): Snapshot {
  return { ...head(row), history: bytes(row["history"]) };
}
function slot(row: Row | undefined): Slot | undefined {
  return (
    row && {
      position: number(row["position"]),
      payload: bytes(row["payload"]),
      credential: bytes(row["credential"]),
      note: row["note"] === null ? null : bytes(row["note"]),
    }
  );
}

type Schedule = Awaited<ReturnType<typeof verifiedWindowHead>>["window"];

// node-postgres returns int8 as text. Keep every conversion exact.
function second(value: unknown): number {
  if (typeof value !== "string" || !/^(0|[1-9][0-9]*)$/.test(value)) throw Error("damaged-history");
  return number(Number(value));
}
export function checkWindow(row: Row, window: Schedule): number {
  const high = second(row["high"]);
  if (
    row["opens"] !== (window?.opens.toString() ?? null) ||
    row["closes"] !== (window?.closes.toString() ?? null) ||
    (high !== 0 && !window)
  )
    throw Error("damaged-history");
  return high;
}

async function lockElection(client: PoolClient, pins: Pins, binding?: CustodyBinding) {
  if (binding) await checkWriter(client, binding);
  const { rows } = await client.query<Row>("SELECT * FROM sv_format2.lock_election($1,$2)", [
    pins.definition,
    pins.election,
  ]);
  const locked = rows[0];
  if (!locked) throw Error("wrong-election");
  // The composite result on an old installation has no marker. An
  // undefined field must fail even when the caller supplied no binding.
  checkCustodyId(locked["custody"], binding);
  if (binding) await checkCloseSupport(client);
  else {
    // Do not open an ordinary signer on a mixed restore of a guarded freeze.
    // Use a separate statement after any wait on the election lock.
    const mixed = await client.query(
      `SELECT 1 FROM sv_format2.frozen WHERE tenant=session_user AND definition=$1 AND code=$2
       AND (close_id IS NOT NULL OR history_digest IS NOT NULL)`,
      [pins.definition, pins.election],
    );
    if (mixed.rowCount) throw Error("custody-mismatch");
  }
  return locked;
}

// The stopped approval rehearsal needs the checked SQL sample before the
// independent spend. The observer supplies neither time nor authorization.
type PostgresCustody = CustodyBinding & { reservedAt?: (at: number) => void };

function operations(
  client: PoolClient,
  pins: Pins,
  window: Schedule,
  custody?: PostgresCustody,
): Transaction {
  const custodyId = custody?.authority.id;
  const scope = "tenant=session_user AND definition=$1 AND code=$2";
  async function query(sql: string, ...args: unknown[]): Promise<Row | undefined> {
    const result = await client.query<Row>(sql, [pins.definition, pins.election, ...args]);
    if (result.rows.length > 1) throw Error("damaged-history");
    return result.rows[0];
  }
  function closeKey(binding: CloseBinding) {
    if (
      binding.pins.definition !== pins.definition ||
      binding.pins.election !== pins.election ||
      binding.reservationId !== custodyId
    )
      throw Error("custody-mismatch");
    return [binding.head.size, binding.head.root, binding.reservationId, binding.id];
  }
  async function boundKey(binding: CloseBinding) {
    const key = closeKey(binding);
    const row = await query(
      `SELECT 1 FROM sv_format2.frozen WHERE ${scope} AND size=$3 AND root=$4
         AND close_id=$6 AND history_digest=$7 AND EXISTS (
           SELECT FROM sv_format2.election WHERE ${scope} AND custody=$5)`,
      ...key,
      binding.historyDigest,
    );
    if (!row) throw Error("custody-mismatch");
    return key;
  }
  // The database fences direct writes. Replay that very sample with Lean
  // under the lock before committing either a write or a durable refusal.
  async function checked(row: Row | undefined, action: "reserve" | "freeze", pending: boolean) {
    if (!row) throw Error("damaged-history");
    if (!window) {
      if (row["allowed"] !== true) throw Error("damaged-history");
      return true;
    }
    const decision = await clockDecision(
      window,
      second(row["prior"]),
      second(row["observed"]),
      action,
      pending,
    );
    if (decision.high !== second(row["high"]) || decision.allowed !== row["allowed"])
      throw Error("damaged-history");
    return decision.allowed;
  }
  const slots = `SELECT position,payload,credential,note FROM sv_format2.slots WHERE ${scope}`;
  const history = `SELECT size,root,history FROM sv_format2.history WHERE ${scope}`;
  return {
    async first() {
      const row = await query(history + " ORDER BY size LIMIT 1");
      if (!row) throw Error("missing-history");
      return snapshot(row);
    },
    async latest() {
      const row = await query(history + " ORDER BY size DESC LIMIT 1");
      if (!row) throw Error("missing-history");
      return snapshot(row);
    },
    async at(position) {
      const row = await query(history + " AND size=$3", position);
      return row && snapshot(row);
    },
    async slotAt(position) {
      return slot(await query(slots + " AND position=$3", position));
    },
    async existing(payload, credential) {
      return slot(
        await query(
          slots +
            ` AND sha256(payload)=sha256($3::bytea)
        AND sha256(credential)=sha256($4::bytea) AND payload=$3 AND credential=$4`,
          payload,
          credential,
        ),
      );
    },
    async pending() {
      return slot(await query(slots + " AND note IS NULL"));
    },
    async frozen() {
      const row = await query(`SELECT size,root FROM sv_format2.frozen WHERE ${scope}`);
      return row && head(row);
    },
    async observeWindow(action, pending) {
      if (!window) return true;
      const row = await query(
        "SELECT * FROM sv_format2.observe_window($1,$2,$3)",
        action === "freeze",
      );
      return checked(row, action, pending);
    },
    async freeze(expected) {
      const row = await query(
        "SELECT * FROM sv_format2.freeze($1,$2,$3,$4)",
        expected.size,
        expected.root,
      );
      return checked(row, "freeze", false);
    },
    ...(custodyId !== undefined && {
      async freezeGuarded(expected: Head) {
        await query(
          "SELECT sv_format2.freeze_guarded($1,$2,$3,$4,$5)",
          expected.size,
          expected.root,
          custodyId,
        );
      },
      async bindClose(binding: CloseBinding) {
        await query(
          "SELECT sv_format2.bind_guarded($1,$2,$3,$4,$5,$6,$7)",
          ...closeKey(binding),
          binding.historyDigest,
        );
      },
      async closeRows(binding: CloseBinding) {
        await boundKey(binding);
        // Preserve unknown stages and bound both blobs before transfer.
        // Reading one additional row detects an overlong journal.
        const { rows } = await client.query<Row>(
          `SELECT stage,
             CASE WHEN octet_length(request) BETWEEN 1 AND max_request THEN request END AS request,
             CASE WHEN octet_length(response) BETWEEN 1 AND max_response
                    AND (stage<>'freeze' OR response=decode('01','hex')) THEN response END AS response
           FROM sv_format2.journal
           LEFT JOIN unnest($3::text[], $4::integer[], $5::integer[]) WITH ORDINALITY
             AS limits(stage,max_request,max_response,position) USING (stage)
           WHERE ${scope} ORDER BY position LIMIT $6`,
          [
            pins.definition,
            pins.election,
            closeStages,
            closeStages.map(requestLimit),
            closeStages.map(responseLimit),
            closeStages.length + 1,
          ],
        );
        const result = emptyClosePrimary();
        for (const [index, row] of rows.entries()) {
          const stage = closeStages[index];
          const { request, response } = row;
          if (
            !stage ||
            row["stage"] !== stage ||
            !Buffer.isBuffer(request) ||
            !Buffer.isBuffer(response)
          )
            throw Error("custody-mismatch");
          result[stage] = { request, response };
        }
        return result;
      },
      async saveClose(binding: CloseBinding, stage: CloseStage, pair: ClosePair) {
        const key = await boundKey(binding);
        await query(
          "SELECT sv_format2.save_guarded($1,$2,$3,$4,$5,$6,$7,$8,$9)",
          ...key,
          stage,
          pair.request,
          pair.response,
        );
      },
    }),
    async reserve(position, payload, credential) {
      const row = await query(
        "SELECT * FROM sv_format2.reserve($1,$2,$3,$4,$5)",
        position,
        payload,
        credential,
      );
      const allowed = await checked(row, "reserve", false);
      if (allowed && window) custody?.reservedAt?.(second(row?.["observed"]));
      return allowed;
    },
    async commit(position, payload, credential, note, next) {
      if (next.size !== position + 1) throw Error("damaged-history");
      await query(
        "SELECT sv_format2.complete($1,$2,$3,$4,$5,$6,$7,$8)",
        position,
        payload,
        credential,
        note,
        next.root,
        next.history,
      );
    },
    async journal(stage) {
      const row = await query(
        `SELECT request,response FROM sv_format2.journal WHERE ${scope} AND stage=$3`,
        stage,
      );
      return row && { request: bytes(row["request"]), response: bytes(row["response"]) };
    },
    async save(stage, request, response) {
      await query("SELECT sv_format2.save($1,$2,$3,$4,$5)", stage, request, response);
    },
  };
}

async function checkWriter(client: PoolClient, binding: CustodyBinding) {
  const result = await client.query<{ writer: string }>("SELECT session_user AS writer");
  if (result.rows[0]?.writer !== binding.writer) throw Error("custody-mismatch");
}

async function checkCloseSupport(client: PoolClient) {
  // Direct guarded pools bypass connectPollStore. Check the close capability
  // before the caller can write independent binding intent on an old schema.
  const result = await client.query<{ supported: boolean | null }>(
    `SELECT to_regprocedure('sv_format2.guarded_close_stages()') IS NOT NULL
       AND to_regprocedure('sv_format2.guarded_stage_valid(text,bytea,bytea)') IS NOT NULL
       AND has_function_privilege(to_regprocedure('sv_format2.bind_guarded(text,text,integer,text,text,text,text)'), 'EXECUTE')
       AND has_function_privilege(to_regprocedure('sv_format2.save_guarded(text,text,integer,text,text,text,text,bytea,bytea)'), 'EXECUTE')
       AND (SELECT count(*)=2 FROM pg_catalog.pg_attribute
            WHERE attrelid='sv_format2.frozen'::regclass AND attname IN ('close_id','history_digest')
              AND NOT attisdropped) AS supported`,
  );
  if (result.rows[0]?.supported !== true) throw Error("custody-unsupported");
}

// Recovery runs on the guarded login only. The shared replay checks the
// exact opening, predecessor and committed winner. Also require contiguous
// primary rows under the same lock on each read, with no close underway.
async function checkRecoveryRows(client: PoolClient, pins: Pins, writer: string, minimum = 2) {
  if (!client.database) throw Error("invalid-poll-login");
  await checkPollLogin(client, writer, client.database);
  await checkWriterGrants(client, writer, "guarded");
  const scope = "tenant=session_user AND definition=$1 AND code=$2";
  const result = await client.query(
    `SELECT 1 FROM (
       SELECT min(size) AS first_size, max(size) AS last_size, count(*) AS n
       FROM sv_format2.history WHERE ${scope}
     ) h WHERE h.n >= $3 AND h.n = h.last_size - h.first_size + 1
       AND (SELECT count(*) = h.n - 1 AND COALESCE(bool_and(
              note IS NOT NULL AND position >= h.first_size AND position < h.last_size), true)
            FROM sv_format2.slots WHERE ${scope})
       AND NOT EXISTS (SELECT FROM sv_format2.frozen WHERE ${scope})
       AND NOT EXISTS (SELECT FROM sv_format2.journal WHERE ${scope})`,
    [pins.definition, pins.election, minimum],
  );
  if (result.rowCount !== 1) throw Error("custody-mismatch");
}

function pgActivation(row: Row): ActivationPin | undefined {
  const size = row["activation_size"],
    hash = row["activation_digest"];
  if (size == null && hash == null) return undefined;
  if (typeof size !== "number" || typeof hash !== "string") throw Error("schedule-mismatch");
  return { size, digest: hash };
}

/** The schema owner operates a separate stopped process. The writer receives
 * no additional SQL privilege and cannot call this with its own connection.
 * Keep the tenant row locked through the independent clock/prefix checks. */
export async function activatePostgresWindow(
  owner: Pool,
  trusted: Pins,
  custody: CustodyBinding,
  prefix: PrefixStore,
  expected: ActivationPin,
): Promise<void> {
  const pin = { ...expected },
    pins = { ...trusted },
    binding = { ...custody },
    scope = [binding.writer, pins.definition, pins.election];
  await transaction(owner, async (client) => {
    const role = await client.query(
      "SELECT 1 FROM pg_catalog.pg_namespace WHERE nspname='sv_format2' AND pg_catalog.pg_get_userbyid(nspowner)=session_user AND current_user=session_user AND session_user<>$1",
      [binding.writer],
    );
    if (role.rowCount !== 1) throw Error("activation-authority");
    const tenant = "tenant=$1 AND definition=$2 AND code=$3";
    const query = async (sql: string, ...args: (string | number)[]) =>
      (await client.query<Row>(sql, [...scope, ...args])).rows[0];
    const locked = await query("SELECT * FROM sv_format2.election WHERE " + tenant + " FOR UPDATE");
    if (!locked) throw Error("wrong-election");
    checkCustodyId(locked["custody"], binding);
    const marker = pgActivation(locked);
    if (marker && (marker.size !== pin.size || marker.digest !== pin.digest))
      throw Error("schedule-mismatch");
    const history = "SELECT size,root,history FROM sv_format2.history WHERE " + tenant;
    const slots = "SELECT position,payload,credential,note FROM sv_format2.slots WHERE " + tenant;
    const tx = {
      async latest() {
        const r = await query(history + " ORDER BY size DESC LIMIT 1");
        if (!r) throw Error("missing-history");
        return snapshot(r);
      },
      async at(n: number) {
        const r = await query(history + " AND size=$4", n);
        return r && snapshot(r);
      },
      async pending() {
        return slot(await query(slots + " AND note IS NULL"));
      },
      async frozen() {
        const r = await query("SELECT size,root FROM sv_format2.frozen WHERE " + tenant);
        return r && head(r);
      },
      async slotAt(n: number) {
        return slot(await query(slots + " AND position=$4", n));
      },
    };
    const active = await authorizeWindow(pins, binding, prefix, tx, second(locked["high"]), pin);
    checkWindow(locked, { opens: active.opens, closes: marker ? active.closes : active.oldCloses });
    if (!marker) {
      const result = await client.query(
        "UPDATE sv_format2.election SET closes=$4, activation_size=$5,activation_digest=$6 WHERE " +
          tenant +
          " AND activation_size IS NULL AND activation_digest IS NULL",
        [...scope, active.closes, pin.size, pin.digest],
      );
      if (result.rowCount !== 1) throw Error("schedule-mismatch");
    }
  });
}
function postgres(
  pool: Pool,
  pins: Pins,
  window: Schedule,
  binding?: PostgresCustody,
  recovery = false,
  activePin?: ActivationPin,
): Persistence {
  let closed = false;
  return {
    async atomic(fn, retainClock) {
      if (closed) throw Error("store-closed");
      return transaction(pool, async (client) => {
        const locked = await lockElection(client, pins, binding);
        const fresh = pgActivation(locked);
        if (fresh?.size !== activePin?.size || fresh?.digest !== activePin?.digest)
          throw Error("schedule-mismatch");
        const prior = checkWindow(locked, window);
        if (recovery) {
          if (!binding) throw Error("custody-mismatch");
          if (window && prior < window.opens) throw Error("stale-prefix");
          await checkRecoveryRows(client, pins, binding.writer);
        }
        const tx = operations(client, pins, window, binding);
        if (!window || !retainClock) return fn(tx);
        // Cover reads and exact retries too. If either copy was restored,
        // do not let the primary silently overwrite the retained observation.
        await retainClock(prior, prior);
        const result = await fn(tx);
        const high = checkWindow(await lockElection(client, pins, binding), window);
        // Advance retention before COMMIT, including on ordinary refusals.
        // A failed primary commit leaves a mismatch for the next lock to detect.
        if (high !== prior) await retainClock(prior, high);
        return result;
      });
    },
    close() {
      closed = true;
    },
  };
}

export function recoverPostgresClock(
  pool: Pool,
  trusted: Pins,
  custody: CustodyBinding,
  prefix: PrefixStore,
  expected: ClockRepair | ClockReview,
): Promise<void> {
  return recoverClock(
    trusted,
    custody,
    prefix,
    expected,
    (pins, binding, window, installation, run) =>
      transaction(pool, async (client) => {
        const row = await lockElection(client, pins, binding);
        const installed = await installation(
          operations(client, pins, window, binding),
          pgActivation(row),
        );
        const effective = installed ?? window;
        const high = async () => checkWindow(await lockElection(client, pins, binding), effective);
        await high();
        await checkRecoveryRows(client, pins, binding.writer, 1);
        const tx = operations(client, pins, effective, binding);
        await run({ tx, high, installed, slot: async (n) => tx.slotAt?.(n) });
      }),
  );
}

/** Explicit repair only. No provisioning, new clock sample, signer or receipt.
 * The caller separately retains the original pending authority snapshot. */
export async function recoverPostgresAcknowledgment(
  pool: Pool,
  trusted: Pins,
  custody: CustodyBinding,
  prefix: PrefixStore,
  expected: CustodyState,
): Promise<void> {
  const pins = { ...trusted };
  const binding = { ...custody };
  const prior = copyCustody(expected);
  const id = binding.authority?.id;
  checkCustodyId(id, binding);
  const activation = await transaction(pool, async (client) => {
    const locked = await lockElection(client, pins, binding);
    const marker = pgActivation(locked);
    const installed =
      marker && (await readInstallation(pins, operations(client, pins, null, binding), marker));
    return { marker, installed };
  });
  const window =
    activation.installed ?? (await verifiedWindowHead(pins, (await prefix.read()).history)).window;
  checkCustodyId(id, binding);
  const primary = postgres(pool, pins, window, binding, true, activation.marker);
  try {
    await recoverAcknowledgment(primary, pins, binding, prefix, prior, activation.installed);
  } finally {
    primary.close();
  }
}

/** Supply initial evidence only on exclusive creation. On reopen, always
 * replay the stored head with Lean under both independently retained pins. */
export async function openPostgresRecordingStore(
  pool: Pool,
  trusted: Pins,
  initial?: Uint8Array,
  custody?: PostgresCustody,
): Promise<RecordingStore> {
  return openDatabase(pool, trusted, initial, verifiedWindowHead, recordingStore, custody);
}

/** Manual synthetic open tally, using the same tenant transaction and exclusive provisioning. */
export function openPostgresTallyStore(
  pool: Pool,
  pins: Pins,
  initial?: Uint8Array,
): Promise<OpenRecordingStore> {
  return openDatabase(
    pool,
    pins,
    initial,
    async (trusted, history) => ({
      ...(await verifyOpenStoreHead(trusted, history)),
      window: null,
    }),
    openTallyRecorder,
  );
}

async function openDatabase<T extends Pick<RecordingStore, "head">>(
  pool: Pool,
  trusted: Pins,
  initial: Uint8Array | undefined,
  verifyOpening: typeof verifiedWindowHead,
  recorder: (...args: Parameters<typeof recordingStore>) => T,
  custody?: PostgresCustody,
): Promise<T> {
  const binding = custody === undefined ? undefined : { ...custody };
  const pins = { ...trusted };
  let window: Schedule;
  let marker: ActivationPin | undefined;
  let installed: ActiveSchedule | undefined;
  if (initial !== undefined) {
    if (initial.byteLength > 16 * 1024 * 1024) throw Error("limits.exceeded");
    const history = Buffer.from(initial);
    const first = await verifyOpening(pins, history);
    window = first.window;
    await transaction(pool, async (client) => {
      const id = initialCustodyId(pins, first, binding);
      if (binding) await checkWriter(client, binding);
      await client.query("SELECT sv_format2.provision($1,$2,$3,$4,$5,$6,$7,$8)", [
        pins.definition,
        pins.election,
        first.size,
        first.root,
        history,
        window?.opens ?? null,
        window?.closes ?? null,
        id,
      ]);
      if (binding) {
        await lockElection(client, pins, binding);
        await checkCustodyStartup(pins, operations(client, pins, window), binding);
      }
    });
  } else {
    const first = await transaction(pool, async (client) => {
      marker = pgActivation(await lockElection(client, pins, binding));
      const { rows } = await client.query<Row>(
        `SELECT size,root,history FROM sv_format2.history
         WHERE tenant=session_user AND definition=$1 AND code=$2 ORDER BY size LIMIT 1`,
        [pins.definition, pins.election],
      );
      if (!rows[0]) throw Error("missing-history");
      return snapshot(rows[0]);
    });
    const verified = await verifyOpening(pins, Buffer.from(first.history));
    if (verified.size !== first.size || verified.root !== first.root)
      throw Error("damaged-history");
    window = verified.window;
    if (marker) {
      if (!binding) throw Error("custody-mismatch");
      const fixed = marker;
      installed = await transaction(pool, async (client) => {
        const locked = await lockElection(client, pins, binding);
        const fresh = pgActivation(locked);
        if (fresh?.digest !== fixed.digest || fresh.size !== fixed.size)
          throw Error("schedule-mismatch");
        const result = await readInstallation(
          pins,
          operations(client, pins, verified.window, binding),
          fixed,
        );
        if (result.opens !== verified.window?.opens || result.oldCloses !== verified.window.closes)
          throw Error("schedule-mismatch");
        checkWindow(locked, { opens: result.opens, closes: result.closes });
        return result;
      });
      window = { opens: installed.opens, closes: installed.closes };
    }
  }
  const primary = postgres(pool, pins, window, binding, false, marker);
  const store = recorder(pins, primary, window !== null, binding, installed);
  if (initial === undefined) {
    // Only this startup read may precede attaching the retained clock.
    // Check the full custody state under the same lock as the history read.
    if (binding) {
      await primary.atomic(async (tx) => {
        await checkCustodyStartup(pins, tx, binding);
        const tip = await tx.latest();
        if (installed) {
          const verified = await activeHead(pins, installed, Buffer.from(tip.history));
          if (verified.size !== tip.size || verified.root !== tip.root)
            throw Error("schedule-mismatch");
        } else await checkGuardedTip(pins, tx, tip, binding);
      });
    } else await store.head();
  }
  return store;
}
