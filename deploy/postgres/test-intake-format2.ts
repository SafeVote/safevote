// Disposable cluster only. The owner supplies the Quint samples through
// the existing test clock seam. The ordinary tenant runs the real recorder.
import assert from "node:assert/strict";
import { basename } from "node:path";
import type { PoolClient } from "pg";
import type { Slot } from "../../remote/format2/persistence.ts";
import {
  replayIntake,
  type Observation,
  type Snapshot,
} from "../../specs/mbt/intake-format2-runner.ts";
import { openPostgresRecordingStore as open } from "./format2.ts";
import { connect, install } from "./transfer-fixture.ts";

const owner = connect("sv_owner");
const head = `SELECT high::integer, f.size, f.root FROM sv_format2.election
  LEFT JOIN sv_format2.frozen f USING (tenant,definition,code)
  WHERE tenant=session_user`;
type Row = { high: number; size: number | null; root: string | null };
function snapshot({ high, size, root }: Row, slots: Slot[]): Snapshot {
  if (size === null) return { high, slots, frozen: null };
  assert(root);
  return { high, slots, frozen: { size, root } };
}

try {
  await install(owner, "sv_skew", "sv_freeze", "sv_drain");
  // The election lock serializes samples. Capture state before the locked
  // decision updates high, adds a slot or writes the freeze marker.
  await owner.query(`
    CREATE TABLE sv_format2.samples (
      step integer PRIMARY KEY, seconds integer NOT NULL, freezing boolean,
      high integer, size integer, root text,
      position integer, payload bytea, credential bytea, note bytea
    );
    CREATE OR REPLACE FUNCTION sv_format2.clock() RETURNS bigint
      LANGUAGE plpgsql VOLATILE SET search_path=pg_catalog,pg_temp AS $$
    DECLARE sample integer;
    BEGIN
      UPDATE sv_format2.samples AS s
      SET high=b.high, size=b.size, root=b.root,
          freezing=current_query() LIKE '%sv_format2.freeze(%',
          (position,payload,credential,note)=(
            SELECT position,payload,credential,note FROM sv_format2.slots WHERE tenant=session_user
          )
      FROM (${head}) b
      WHERE step=(SELECT min(step) FROM sv_format2.samples WHERE high IS NULL)
      RETURNING seconds INTO STRICT sample;
      RETURN sample;
    END $$`);

  await replayIntake("PostgreSQL", async (path, pins, history, samples) => {
    const name = basename(path);
    const concurrent = name === "emptyFreezeTest";
    const role = concurrent ? "sv_freeze" : name === "drainTest" ? "sv_drain" : "sv_skew";
    await owner.query("TRUNCATE sv_format2.samples");
    await owner.query(
      `INSERT INTO sv_format2.samples(step,seconds)
       SELECT ordinality, seconds FROM unnest($1::integer[]) WITH ORDINALITY AS s(seconds,ordinality)`,
      [samples],
    );
    // Both pools authenticate as the same tenant. Each has max=1.
    let writer = connect(role);
    const reader = connect(role);
    try {
      const primary = await open(writer, pins, history);
      const other = concurrent ? await open(reader, pins) : undefined;
      const dispatched = Promise.withResolvers<PoolClient>();
      // Queue a checkout while dispatch holds the only writer connection.
      // It becomes available after COMMIT. Let the separately authenticated
      // freezer finish before the submitter can take its reservation lock.
      let store = other
        ? primary.withClock(async (prior, next) => {
            if (prior === 0 && next > 0) dispatched.resolve(writer.connect());
          })
        : primary;
      return {
        get store() {
          return store;
        },
        async restart() {
          assert(!other);
          store.close();
          await writer.end();
          writer = connect(role);
          store = await open(writer, pins);
        },
        async freeze(expected) {
          assert(other);
          const timeout = setTimeout(() => dispatched.reject(Error("missing dispatch")), 10000);
          try {
            const paused = await dispatched.promise;
            try {
              return await other.freeze(expected);
            } finally {
              paused.release();
            }
          } finally {
            clearTimeout(timeout);
          }
        },
        async observations(): Promise<Observation[]> {
          const { rows } = await owner.query<
            Row & {
              freezing: boolean;
              position: number | null;
              payload: Buffer | null;
              credential: Buffer | null;
              note: Buffer | null;
            }
          >(
            "SELECT high,size,root,freezing,position,payload,credential,note FROM sv_format2.samples WHERE high IS NOT NULL ORDER BY step",
          );
          return rows.map((row) => {
            const { position, payload, credential, note } = row;
            const slots: Slot[] = [];
            if (position !== null) {
              assert(payload && credential);
              slots.push({ position, payload, credential, note });
            }
            return { freezing: row.freezing, before: snapshot(row, slots) };
          });
        },
        async read() {
          const { rows } = await reader.query<Row>(head);
          const row = rows[0];
          assert(row);
          const slots = await reader.query<Slot>(
            "SELECT position,payload,credential,note FROM sv_format2.slots ORDER BY position",
          );
          return snapshot(row, slots.rows);
        },
        async close() {
          store.close();
          other?.close();
          await Promise.all([reader.end(), writer.end()]);
        },
      };
    } catch (error) {
      await Promise.all([reader.end(), writer.end()]);
      throw error;
    }
  });
} finally {
  await owner.end();
}
