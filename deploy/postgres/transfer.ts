import type { Pool, PoolClient } from "pg";
import type { PrefixStore } from "../../remote/format2/prefix.ts";
import { verifiedWindowHead, type Head, type Pins } from "../../remote/format2/recording.ts";
import { checkWindow, transaction } from "./format2.ts";
import { checkPollRole, checkWriterGrants } from "./poll-config.ts";

async function checkLogins(client: PoolClient, source: string, destination: string) {
  const result = await client.query<{ database: string }>(
    `SELECT current_database() AS database FROM pg_namespace n
     WHERE n.nspname='sv_format2' AND current_user=session_user
       AND n.nspowner=(SELECT oid FROM pg_roles WHERE rolname=session_user)`,
  );
  const owner = result.rows[0];
  if (!owner) throw Error("not-owner");
  if (source === destination) throw Error("invalid-tenant");
  for (const user of [source, destination]) {
    try {
      await checkPollRole(client, user, owner.database);
      await checkWriterGrants(client, user);
    } catch (error) {
      if (error instanceof Error && error.message === "invalid-poll-login")
        throw Error("invalid-tenant", { cause: error });
      throw error;
    }
  }
}

const scope = "tenant=$1 AND definition=$2 AND code=$3";

/** Trusted migration owner, same primary and separately granted logins. Stop
 * new work and keep the independent prefix and role grants stable throughout.
 * Moving these rows does not revoke signer access or cancel in-flight signing. */
export async function transferWriter(
  owner: Pool,
  pins: Pins,
  source: string,
  destination: string,
  prefix: Pick<PrefixStore, "state" | "retainClock">,
): Promise<Head> {
  const trusted = { ...pins };
  const retained = await prefix.state();
  const { size, root, frozen } = retained;
  const history = Buffer.from(retained.history);
  const head = await verifiedWindowHead(trusted, history);
  if (head.size !== size || head.root !== root) throw Error("stale-prefix");

  return transaction(owner, async (client) => {
    await checkLogins(client, source, destination);
    const key = [source, trusted.definition, trusted.election];
    const locked = await client.query<Record<string, unknown>>(
      `SELECT * FROM sv_format2.election WHERE ${scope} FOR UPDATE`,
      key,
    );
    if (!locked.rows[0]) throw Error("wrong-election");
    // This transaction cannot transfer an independent authority. Only a
    // marked ordinary source may move, even when the signed tips agree.
    if (locked.rows[0]["custody"] !== "ordinary") throw Error("custody-unsupported");

    // A separate READ COMMITTED snapshot sees the last lock holder's changes.
    // A freeze leaves the tip bytes unchanged. Compare both in that snapshot.
    const latest = await client.query<{ matches: boolean; frozen: boolean }>(
      `SELECT size=$4 AND root=$5 AND history=$6 AS matches,
              EXISTS (SELECT FROM sv_format2.frozen WHERE ${scope}) AS frozen
       FROM sv_format2.history WHERE ${scope} ORDER BY size DESC LIMIT 1`,
      [...key, size, root, history],
    );
    if (!latest.rows[0]) throw Error("writer-retired");
    const high = checkWindow(locked.rows[0], head.window);
    if (!latest.rows[0].matches || latest.rows[0].frozen !== frozen) throw Error("stale-prefix");
    // A refused request can advance time without changing the signed tip.
    if (head.window) {
      if (!prefix.retainClock) throw Error("stale-prefix");
      await prefix.retainClock(high, high);
    }
    // A mixed restore must not shed a close binding during an ordinary move.
    const inconsistent = await client.query(
      `SELECT 1 FROM sv_format2.frozen WHERE ${scope}
         AND (size<>$4 OR root<>$5 OR close_id IS NOT NULL OR history_digest IS NOT NULL)
       UNION ALL
       SELECT 1 FROM sv_format2.slots WHERE ${scope} AND note IS NULL AND
         (position<>$4 OR EXISTS (SELECT FROM sv_format2.frozen WHERE ${scope}))`,
      [...key, size, root],
    );
    if (inconsistent.rowCount) throw Error("damaged-history");

    // Carry the exact database high-water mark, even on an open election
    // whose last request was refused. Never resample time during handoff.
    const args = [...key, destination];
    const claimed = await client.query(
      `INSERT INTO sv_format2.election(tenant,definition,code,opens,closes,high,custody)
       SELECT $4,definition,code,opens,closes,high,custody FROM sv_format2.election WHERE ${scope}
       ON CONFLICT DO NOTHING`,
      args,
    );
    if (claimed.rowCount !== 1) throw Error("election-exists");

    // Copy parents before moving children so immediate foreign keys hold.
    // Keep the source election key occupied, permanently fencing provision.
    await client.query(
      `INSERT INTO sv_format2.history(tenant,definition,code,size,root,history)
       SELECT $4,definition,code,size,root,history FROM sv_format2.history WHERE ${scope}`,
      args,
    );
    await client.query(
      `INSERT INTO sv_format2.frozen(tenant,definition,code,size,root)
       SELECT $4,definition,code,size,root FROM sv_format2.frozen WHERE ${scope}`,
      args,
    );
    await client.query(`UPDATE sv_format2.slots SET tenant=$4 WHERE ${scope}`, args);
    await client.query(`UPDATE sv_format2.journal SET tenant=$4 WHERE ${scope}`, args);
    await client.query(`DELETE FROM sv_format2.frozen WHERE ${scope}`, key);
    await client.query(`DELETE FROM sv_format2.history WHERE ${scope}`, key);
    return { size, root };
  });
}
