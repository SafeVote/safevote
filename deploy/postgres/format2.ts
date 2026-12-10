// Test-mode storage only. The coordinator owns the protocol. All pools must
// connect directly as one non-owner tenant login to the same writable primary.
// Do not switch roles to multiplex tenants or recycle login names while
// their data remains. The caller retains pool ownership.
import type { Pool, PoolClient } from "pg";
import { recordingStore, type RecordingStore } from "../../remote/format2/coordinator.ts";
import type { Persistence, Slot, Snapshot, Transaction } from "../../remote/format2/persistence.ts";
import { verifyHead, type Head, type Pins } from "../../remote/format2/recording.ts";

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
export async function grantFormat2(owner: Pool, role: string): Promise<void> {
  await transaction(owner, (client) => grantFormat2InTransaction(client, role));
}

/** Use only on an owner connection inside the migration transaction. */
export async function grantFormat2InTransaction(client: PoolClient, role: string): Promise<void> {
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
        sv_format2.provision(text,text,integer,text,bytea),
        sv_format2.lock_election(text,text),
        sv_format2.reserve(text,text,integer,bytea,bytea),
        sv_format2.complete(text,text,integer,bytea,bytea,bytea,text,bytea),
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

function operations(client: PoolClient, pins: Pins): Transaction {
  const scope = "tenant=session_user AND definition=$1 AND code=$2";
  async function query(sql: string, ...args: unknown[]): Promise<Row | undefined> {
    const result = await client.query<Row>(sql, [pins.definition, pins.election, ...args]);
    if (result.rows.length > 1) throw Error("damaged-history");
    return result.rows[0];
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
    async freeze(expected) {
      await query("SELECT sv_format2.freeze($1,$2,$3,$4)", expected.size, expected.root);
    },
    async reserve(position, payload, credential) {
      await query("SELECT sv_format2.reserve($1,$2,$3,$4,$5)", position, payload, credential);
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

function postgres(pool: Pool, pins: Pins): Persistence {
  let closed = false;
  return {
    async atomic(fn) {
      if (closed) throw Error("store-closed");
      return transaction(pool, async (client) => {
        await client.query("SELECT sv_format2.lock_election($1,$2)", [
          pins.definition,
          pins.election,
        ]);
        return fn(operations(client, pins));
      });
    },
    close() {
      closed = true;
    },
  };
}

/** Supply initial evidence only on exclusive creation. On reopen, always
 * replay the stored head with Lean under both independently retained pins. */
export async function openPostgresRecordingStore(
  pool: Pool,
  trusted: Pins,
  initial?: Uint8Array,
): Promise<RecordingStore> {
  const pins = { ...trusted };
  if (initial !== undefined) {
    if (initial.byteLength > 16 * 1024 * 1024) throw Error("limits.exceeded");
    const history = Buffer.from(initial);
    const first = await verifyHead(pins, history);
    await transaction(pool, async (client) => {
      await client.query("SELECT sv_format2.provision($1,$2,$3,$4,$5)", [
        pins.definition,
        pins.election,
        first.size,
        first.root,
        history,
      ]);
    });
  }
  const store = recordingStore(pins, postgres(pool, pins));
  if (initial === undefined) await store.head();
  return store;
}
