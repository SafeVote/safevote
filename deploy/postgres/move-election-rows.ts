import type { PoolClient } from "pg";

const scope = "tenant=$1 AND definition=$2 AND code=$3";

/** Internal owner transaction. The caller must hold the source lock and
 * authenticate the applicable transfer policy. No authority checks here. */
export async function moveElectionRows(
  client: PoolClient,
  key: string[],
  destination: string,
): Promise<void> {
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
    `INSERT INTO sv_format2.frozen(tenant,definition,code,size,root,close_id,history_digest)
     SELECT $4,definition,code,size,root,close_id,history_digest FROM sv_format2.frozen WHERE ${scope}`,
    args,
  );
  await client.query(`UPDATE sv_format2.slots SET tenant=$4 WHERE ${scope}`, args);
  await client.query(`UPDATE sv_format2.journal SET tenant=$4 WHERE ${scope}`, args);
  await client.query(`DELETE FROM sv_format2.frozen WHERE ${scope}`, key);
  await client.query(`DELETE FROM sv_format2.history WHERE ${scope}`, key);
}
