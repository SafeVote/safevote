// Supervisor-only preflight for the disposable cluster in test-postgres.sh.
// A lost move reply leaves the old database's owner ambiguous. Nobody may
// infer its ownership from the restored copy or the independent journals.
import { createHash } from "node:crypto";
import type { Pool, PoolClient } from "pg";
import { copyCountSignerBinding } from "../../remote/format2/count-signer.ts";
import {
  frozenEvidenceDigest,
  frozenPhase,
  verifyFrozenEvidence,
  type FrozenScope,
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

/** Return material for a separate site decision. No move, signature or grant. */
export async function checkFrozenReplacement(
  owner: Pool,
  input: ReplacementScope,
  readers: ReplacementReaders,
): Promise<{ proposal: string; authority: "unknown" }> {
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

  async function read() {
    requireFence();
    const site = await readOnlySnapshot(owner, async (client) => {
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
      return { identity, digest: snapshot.digest, primary };
    });
    const evidence = {
      primary: site.primary,
      retained: await readers.retained(),
      ...readers.custody.snapshot(scope),
      signer: readers.signer.snapshot(),
    };
    match(frozenPhase(scope, evidence) === "rebound");
    match(frozenEvidenceDigest(scope, evidence) === decision);
    return { ...site, evidence };
  }

  const before = await read();
  match((await verifyFrozenEvidence(scope, before.evidence)) === decision);
  // A fresh snapshot after Lean replay must still see the same site, exact
  // rows, decision, custody and independently checkpointed signer.
  const after = await read();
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
