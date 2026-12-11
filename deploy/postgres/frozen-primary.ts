// Owner-only transfer of a stopped recorder on one reachable primary.
// The supervisor independently checks the retained history, custody ledgers,
// signer checkpoint and authorization. Neither login can perform this move.
import { createHash } from "node:crypto";
import type { PoolClient } from "pg";
import {
  closeStages,
  copyClosePrimary,
  emptyClosePrimary,
  type ClosePair,
  type CloseStage,
} from "../../remote/format2/close-custody.ts";
import type { FrozenPrimary } from "../../remote/format2/frozen-evidence.ts";
import {
  checkRecording,
  checkReissue,
  verifiedWindowHead,
  type Head,
  type Pins,
} from "../../remote/format2/recording.ts";
import { checkWindow } from "./format2.ts";

type Row = Record<string, unknown>;
type Window = Awaited<ReturnType<typeof verifiedWindowHead>>["window"];
const scope = "tenant=$1 AND definition=$2 AND code=$3";
const sha = (bytes: Buffer | string) => createHash("sha256").update(bytes).digest("hex");

function match(ok: boolean): asserts ok {
  if (!ok) throw Error("custody-mismatch");
}

export function frozenSite(system: string, database: string): string {
  return sha(JSON.stringify(["frozen-primary-1", system, database]));
}

async function roles(client: PoolClient, source: string, destination: string) {
  const { rows } = await client.query<{
    system: string;
    database: string;
    owner: string;
    original: string;
    successor: string;
  }>(
    `SELECT system_identifier::text AS system,current_database() AS database,
       session_user::regrole::oid::text AS owner,
       a.oid::text AS original,b.oid::text AS successor
       FROM pg_control_system(), pg_roles a, pg_roles b
       WHERE a.rolname::text=$1 AND b.rolname::text=$2`,
    [source, destination],
  );
  const names = rows[0];
  match(!!names);
  const identity = frozenSite(names.system, names.database);
  return { identity, owners: [names.owner, source, names.original, destination, names.successor] };
}

// Read one step at a time. A test election may retain up to 256 complete
// histories, each as large as 16 MiB. No Lean process runs under a writer lock.
async function replay(client: PoolClient, key: string[], pins: Pins, heads: Head[]) {
  const first = heads[0];
  match(!!first);
  const start = await client.query<{ history: Buffer }>(
    `SELECT history FROM sv_format2.history WHERE ${scope} AND size=$4`,
    [...key, first.size],
  );
  let history = start.rows[0]?.history;
  match(!!history);
  const checked = await verifiedWindowHead(pins, history);
  match(checked.size === first.size && checked.root === first.root);
  for (const head of heads.slice(1)) {
    const result = await client.query<{
      payload: Buffer;
      credential: Buffer;
      note: Buffer;
      history: Buffer;
    }>(
      `SELECT s.payload,s.credential,s.note,h.history FROM sv_format2.slots s
       JOIN sv_format2.history h USING(tenant,definition,code)
       WHERE s.tenant=$1 AND s.definition=$2 AND s.code=$3 AND s.position=$4-1 AND h.size=$4`,
      [...key, head.size],
    );
    const row = result.rows[0];
    match(!!row?.note);
    const { payload, credential, note } = row;
    const next: { position: number; root: string; history: Buffer } = credential.length
      ? await checkReissue(pins, history, payload, credential, note)
      : await checkRecording(pins, history, payload, note);
    match(
      next.position === head.size - 1 &&
        next.root === head.root &&
        next.history.equals(row.history),
    );
    history = row.history;
  }
  return checked.window;
}

// The snapshot commits both logins in a fixed order. Only the active writer
// changes when the rows move. The original election remains as a tombstone.
export async function inspectFrozen(
  client: PoolClient,
  source: string,
  destination: string,
  pins: Pins,
  lockedWindow?: Window,
): Promise<{ snapshot: FrozenPrimary; window: Window; digestAt: (site: string) => string }> {
  const { identity, owners } = await roles(client, source, destination);
  const locked = lockedWindow !== undefined;
  async function election(user: string) {
    const result = await client.query<Row>(
      `SELECT custody,opens,closes,high FROM sv_format2.election WHERE ${scope}${locked ? " FOR UPDATE" : ""}`,
      [user, pins.definition, pins.election],
    );
    return result.rows[0];
  }
  const original = await election(source);
  match(!!original);
  const successor = await election(destination);
  const writer = successor ? destination : source;
  const key = [writer, pins.definition, pins.election];
  if (successor) {
    const left = await client.query(`SELECT 1 FROM sv_format2.history WHERE ${scope} LIMIT 1`, [
      source,
      pins.definition,
      pins.election,
    ]);
    match(left.rowCount === 0 && successor["custody"] === original["custody"]);
  }
  const reservationId = original["custody"];
  match(typeof reservationId === "string" && /^[0-9a-f]{64}$/.test(reservationId));
  const marker = (
    await client.query<Head & { close_id: string; history_digest: string; history: Buffer }>(
      `SELECT f.size,f.root,f.close_id,f.history_digest,h.history
     FROM sv_format2.frozen f JOIN sv_format2.history h USING(tenant,definition,code,size,root)
     WHERE ${scope}`,
      key,
    )
  ).rows[0];
  match(
    !!marker &&
      typeof marker.close_id === "string" &&
      /^[0-9a-f]{64}$/.test(marker.close_id) &&
      marker.history_digest === sha(marker.history),
  );
  const head = { size: marker.size, root: marker.root };
  const { rows: heads } = await client.query<
    Head & {
      history: string;
      payload: string | null;
      credential: string | null;
      note: string | null;
    }
  >(
    `SELECT h.size,h.root,encode(sha256(h.history),'hex') AS history,
       encode(sha256(s.payload),'hex') AS payload,encode(sha256(s.credential),'hex') AS credential,
       encode(sha256(s.note),'hex') AS note
     FROM sv_format2.history h LEFT JOIN sv_format2.slots s
       ON (h.tenant,h.definition,h.code,h.size)=(s.tenant,s.definition,s.code,s.position)
     WHERE h.tenant=$1 AND h.definition=$2 AND h.code=$3 ORDER BY h.size`,
    key,
  );
  match(heads.at(-1)?.size === head.size && heads.length <= 256);
  for (const [index, row] of heads.entries()) {
    match(row.size === head.size - heads.length + index + 1);
    if (row.size === head.size) match(row.payload === null);
    else match(row.note !== null);
  }
  const window = lockedWindow === undefined ? await replay(client, key, pins, heads) : lockedWindow;
  const high = checkWindow(original, window);
  if (successor) match(checkWindow(successor, window) === high);
  match(!window || high >= window.closes);
  const journal = await client.query<ClosePair & { stage: CloseStage }>(
    `SELECT stage,request,response FROM sv_format2.journal WHERE ${scope} LIMIT 6`,
    key,
  );
  const rows = emptyClosePrimary();
  const stages = closeStages.slice(0, 5);
  match(journal.rows.length === stages.length);
  const commitments = stages.map((stage) => {
    const pair = journal.rows.find((row) => row.stage === stage);
    match(!!pair);
    const { request, response } = pair;
    rows[stage] = { request, response };
    return [stage, sha(request), sha(response)];
  });
  // Recovery can compare the unchanged row commitment at the original
  // site against a prior decision. The snapshot always names the actual site.
  const digestAt = (site: string) =>
    sha(
      JSON.stringify([
        "frozen-storage-1",
        site,
        owners,
        pins.definition,
        pins.election,
        original["opens"],
        original["closes"],
        high,
        reservationId,
        marker.close_id,
        marker.history_digest,
        heads,
        commitments,
      ]),
    );
  const snapshot: FrozenPrimary = {
    identity,
    digest: digestAt(identity),
    source,
    destination,
    writer,
    pins: { ...pins },
    head,
    high: window ? high : null,
    slots: heads.length - 1,
    id: marker.close_id,
    reservationId,
    historyDigest: marker.history_digest,
    history: marker.history,
    rows: copyClosePrimary(rows),
  };
  return { snapshot, window, digestAt };
}

export function compareFrozen(expected: FrozenPrimary, actual: FrozenPrimary): void {
  match(
    expected.identity === actual.identity &&
      expected.digest === actual.digest &&
      expected.source === actual.source &&
      expected.destination === actual.destination &&
      expected.pins.definition === actual.pins.definition &&
      expected.pins.election === actual.pins.election &&
      expected.head.size === actual.head.size &&
      expected.head.root === actual.head.root &&
      expected.id === actual.id &&
      expected.reservationId === actual.reservationId &&
      expected.high === actual.high &&
      expected.slots === actual.slots &&
      expected.historyDigest === actual.historyDigest &&
      expected.history.equals(actual.history),
  );
  for (const stage of closeStages) {
    const pair = expected.rows[stage],
      saved = actual.rows[stage];
    match(
      pair && saved
        ? pair.request.equals(saved.request) && pair.response.equals(saved.response)
        : pair === saved,
    );
  }
}
