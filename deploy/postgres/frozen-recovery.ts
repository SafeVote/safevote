// Supervisor-only preflight and reconstruction for the disposable cluster in test-postgres.sh.
// A lost move reply leaves the old database's owner ambiguous. Nobody may
// infer its ownership from the restored copy or the independent journals.
import { createHash } from "node:crypto";
import type { Pool, PoolClient } from "pg";
import { closeStages } from "../../remote/format2/close-custody.ts";
import { completed, type Reservation } from "../../remote/format2/reservation-custody.ts";
import { copyCountSignerBinding } from "../../remote/format2/count-signer.ts";
import {
  frozenEvidenceDigest,
  frozenPhase,
  verifyFrozenEvidence,
  type FrozenScope,
  type FrozenPrimary,
} from "../../remote/format2/frozen-evidence.ts";
import type { FrozenPorts } from "../../remote/format2/frozen-transfer.ts";
import { frozenSite, inspectFrozen } from "./frozen-primary.ts";
import { readOnlySnapshot } from "./recovery-snapshot.ts";

interface Site {
  database: string;
  oid: string;
}

export interface ReplacementScope extends FrozenScope {
  original: Site;
  replacement: Site;
}

export interface ReplacementReaders {
  custody: Pick<FrozenPorts["custody"], "snapshot">;
  signer: Pick<FrozenPorts["signer"], "snapshot">;
  retained: FrozenPorts["retained"];
  decision: Pick<FrozenPorts["decision"], "read">;
  // Independent, continuing storage fence. No catalog query can prove this.
  isolated(identity: string, databaseOid: string, writer: string): boolean;
}

function match(value: unknown): asserts value {
  if (value !== true) throw Error("custody-mismatch");
}

// Check the stopped sites in the same snapshot as the restored rows.
// Disabling connections alone does not remove earlier sessions or prepared work.
async function sites(client: PoolClient, scope: ReplacementScope) {
  const { original, replacement, source, destination } = scope;
  const result = await client.query<{ system: string }>(
    `SELECT system_identifier::text AS system
       FROM pg_control_system(), pg_database old, pg_database candidate
      WHERE inet_client_addr() IS NULL AND current_setting('listen_addresses')=''
        AND current_setting('unix_socket_directories') ~ '^/tmp/safevote-pg-[A-Za-z0-9]+$'
        AND NOT pg_is_in_recovery() AND current_user=session_user
        AND candidate.datdba=session_user::regrole::oid
        AND candidate.datdba=(SELECT nspowner FROM pg_namespace WHERE nspname='sv_format2')
        AND old.datname::text=$1 AND old.oid::text=$2 AND NOT old.datallowconn
        AND candidate.datname=current_database() AND candidate.datname::text=$3
        AND candidate.oid::text=$4 AND candidate.oid<>old.oid
        AND NOT has_database_privilege($5, candidate.oid, 'CONNECT')
        AND NOT has_database_privilege($6, candidate.oid, 'CONNECT')
        AND NOT EXISTS (SELECT FROM pg_stat_activity WHERE datid IN (old.oid,candidate.oid)
                            AND pid<>pg_backend_pid())
        AND NOT EXISTS (SELECT FROM pg_prepared_xacts WHERE database IN (old.datname,candidate.datname))`,
    [original.database, original.oid, replacement.database, replacement.oid, source, destination],
  );
  const row = result.rows[0];
  match(row && frozenSite(row.system, original.database) === scope.primaryIdentity);
  return frozenSite(row.system, replacement.database);
}

type Result = { proposal: string; authority: "unknown" };
type Slot = Reservation & { note: Buffer };

/** Return material for a separate site decision. No move, signature or grant. */
export function checkFrozenReplacement(
  owner: Pool,
  input: ReplacementScope,
  readers: ReplacementReaders,
): Promise<Result> {
  return compare(owner, input, readers);
}

/** Stopped test cluster only. The reservation journal commits the last note,
 * not every prior reservation. Supply the original bytes from a separate copy.
 * This operation cannot install a writer or complete the partial count. */
export async function reconstructFrozenReplacement(
  owner: Pool,
  input: ReplacementScope,
  readers: ReplacementReaders,
  reservation: (position: number) => Slot | undefined,
): Promise<Result> {
  match(typeof reservation === "function");
  return compare(owner, input, readers, reservation);
}

async function fill(
  client: PoolClient,
  scope: ReplacementScope,
  readers: ReplacementReaders,
  reservation: (position: number) => Slot | undefined,
) {
  const { custody, ledger } = readers.custody.snapshot(scope);
  const signer = readers.signer.snapshot();
  match(custody.fenced && custody.writer === scope.source && ledger.writer === scope.destination);
  match(signer.state.gate === "fenced" && signer.state.slots.every((slot) => slot.pair !== null));
  const { pins, head } = scope.binding;
  const key = [scope.source, pins.definition, pins.election];
  const count = completed(custody);
  match(Number.isInteger(count) && count >= 0 && count < head.size);
  for (let position = head.size - count; position < head.size; position++) {
    const slot = reservation(position);
    if (!slot || slot.position !== position) throw Error("custody-mismatch");
    const { payload, credential, note } = slot;
    match(
      Buffer.isBuffer(payload) &&
        payload.length > 0 &&
        payload.length <= 16777216 &&
        Buffer.isBuffer(credential) &&
        credential.length <= 1048576 &&
        Buffer.isBuffer(note) &&
        note.length > 0 &&
        note.length <= 1048576,
    );
    const values = [...key, position, payload, credential, note];
    const inserted = await client.query(
      `INSERT INTO sv_format2.slots(tenant,definition,code,position,payload,credential,note)
       VALUES($1,$2,$3,$4,$5,$6,$7) ON CONFLICT DO NOTHING`,
      values,
    );
    if (!inserted.rowCount) {
      const same = await client.query(
        `SELECT 1 FROM sv_format2.slots WHERE tenant=$1 AND definition=$2 AND code=$3
         AND position=$4 AND payload=$5 AND credential=$6 AND note=$7`,
        values,
      );
      match(same.rowCount === 1);
    }
  }
  // The primary receives only whole, acknowledged stages. In particular,
  // never turn a signer prefix into a completed counts response.
  for (const stage of closeStages.slice(0, 5)) {
    const pair = ledger[stage];
    if (!pair?.acknowledged || !pair.response) throw Error("custody-mismatch");
    await client.query(
      `INSERT INTO sv_format2.journal(tenant,definition,code,stage,request,response)
       VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT DO NOTHING`,
      [...key, stage, pair.request, pair.response],
    );
  }
}

async function compare(
  owner: Pool,
  input: ReplacementScope,
  readers: ReplacementReaders,
  reservation?: (position: number) => Slot | undefined,
): Promise<Result> {
  const scope = Object.freeze({
    ...input,
    binding: copyCountSignerBinding(input.binding),
    original: Object.freeze({ ...input.original }),
    replacement: Object.freeze({ ...input.replacement }),
  });
  const { source, destination, primaryIdentity, original, replacement } = scope;
  const decision = readers.decision.read();
  match(typeof decision === "string" && /^[a-f0-9]{64}$/.test(decision));
  function requireFence() {
    for (const user of [source, destination])
      match(readers.isolated(primaryIdentity, original.oid, user));
    match(readers.decision.read() === decision);
  }

  async function evidenceFor(primary: FrozenPrimary) {
    const evidence = {
      primary,
      retained: await readers.retained(),
      ...readers.custody.snapshot(scope),
      signer: readers.signer.snapshot(),
    };
    match(frozenPhase(scope, evidence) === "rebound");
    match(frozenEvidenceDigest(scope, evidence) === decision);
    return evidence;
  }

  async function read(client: PoolClient) {
    requireFence();
    const identity = await sites(client, scope);
    const { snapshot, digestAt } = await inspectFrozen(
      client,
      source,
      destination,
      scope.binding.pins,
    );
    match(snapshot.identity === identity && snapshot.writer === source);
    // Hold every byte and both role OIDs fixed. Only the site hash changes
    // when testing the earlier handoff decision against this stopped copy.
    const primary = { ...snapshot, identity: primaryIdentity, digest: digestAt(primaryIdentity) };
    return { identity, digest: snapshot.digest, evidence: await evidenceFor(primary) };
  }

  async function restore(get: (position: number) => Slot | undefined) {
    requireFence();
    const client = await owner.connect();
    try {
      await client.query("BEGIN");
      await client.query("SET LOCAL search_path = pg_catalog, pg_temp");
      await sites(client, scope);
      // Only a disposable, stopped copy may hold these locks during replay.
      await client.query(`LOCK TABLE sv_format2.election, sv_format2.history,
         sv_format2.slots, sv_format2.frozen, sv_format2.journal IN EXCLUSIVE MODE NOWAIT`);
      await fill(client, scope, readers, get);
      const staged = await read(client);
      match((await verifyFrozenEvidence(scope, staged.evidence)) === decision);
      await client.query("SELECT pg_stat_clear_snapshot()");
      match((await sites(client, scope)) === staged.identity);
      await evidenceFor(staged.evidence.primary);
      requireFence();
      await client.query("COMMIT");
      return staged;
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      // A subsequent preflight needs a new connection. Never leave an idle
      // owner session on the stopped candidate, even if rollback failed.
      client.release(true);
    }
  }

  const before = reservation ? await restore(reservation) : await readOnlySnapshot(owner, read);
  if (!reservation) match((await verifyFrozenEvidence(scope, before.evidence)) === decision);
  // A fresh snapshot after Lean replay must still see the same site, exact
  // rows, decision, custody and independently checkpointed signer.
  const after = await readOnlySnapshot(owner, read);
  match(before.identity === after.identity && before.digest === after.digest);
  requireFence();
  const proposal = createHash("sha256")
    .update("SafeVote/frozen-replacement-proposal/1\0")
    .update(
      JSON.stringify([
        decision,
        primaryIdentity,
        original.oid,
        after.identity,
        replacement.oid,
        after.digest,
      ]),
    )
    .digest("hex");
  return { proposal, authority: "unknown" };
}
