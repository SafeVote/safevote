// Only the disposable child intercepts SQLite. Restarting it takes the
// recorder path and public pins. A count crash can also replay a staged
// public response. No signing key enters the child.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { writeSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { mock } from "node:test";
import { fileURLToPath } from "node:url";
import { openPrefix, type PrefixStore } from "../remote/format2/prefix.ts";
import type { RecorderClose } from "../remote/format2/recorder-close.ts";
import type { Head, Pins } from "../remote/format2/recording.ts";
import { withRetention } from "../remote/format2/retained-store.ts";
import {
  openSqliteCloseCustody,
  type SQLiteCloseCustody,
} from "../remote/format2/sqlite-close-custody.ts";
import { openSqliteCustody, type SQLiteCustody } from "../remote/format2/sqlite-custody.ts";
import { openRecordingStore } from "../remote/format2/store.ts";

export function unexpected(): never {
  throw Error("unexpected signer or clock sample");
}

interface Recorder {
  authority: SQLiteCustody;
  ledger: SQLiteCloseCustody;
  prefix: PrefixStore;
  bind: RecorderClose["bindClose"];
  prepare: RecorderClose["prepareCanvass"];
  closed: RecorderClose["prepareClosed"];
  tally: RecorderClose["prepareTally"];
  close(): void;
}

export async function recorder(
  path: string,
  pins: Pins,
  opening?: Head & { history: Buffer },
): Promise<Recorder> {
  const writer = "sv_first";
  const authority = openSqliteCustody(
    path + ".authority",
    pins,
    opening && { writer, head: opening },
  );
  const prefix = await openPrefix(path + ".prefix", pins, opening?.history);
  const raw = await openRecordingStore(
    path,
    pins,
    opening?.history,
    opening ? () => 200 : unexpected,
    { writer, authority },
  );
  const store = withRetention(raw, pins, prefix);
  assert(store.bindClose && store.prepareCanvass && store.prepareClosed && store.prepareTally);
  if (opening) await store.freeze(opening);
  const ledger = openSqliteCloseCustody(path + ".ledger", pins, authority, !!opening);
  return {
    authority,
    ledger,
    prefix,
    bind: store.bindClose,
    prepare: store.prepareCanvass,
    closed: store.prepareClosed,
    tally: store.prepareTally,
    close() {
      store.close();
      prefix.close();
      ledger.close();
      authority.close();
    },
  };
}

export function killAtCommit(
  phase: string,
  select: (db: DatabaseSync) => "before" | "after" | undefined,
): void {
  function stop(): never {
    writeSync(1, phase);
    process.kill(process.pid, "SIGKILL");
    assert.fail("writer survived termination");
  }
  // A one-shot mock restores the native method before this callback runs.
  function intercept(this: DatabaseSync, sql: string) {
    const point = sql === "COMMIT" ? select(this) : undefined;
    if (point) assert(this.isTransaction);
    if (point === "before") stop();
    this.exec(sql);
    if (point === "after") {
      assert(!this.isTransaction);
      stop();
    }
    mock.method(DatabaseSync.prototype, "exec", intercept, { times: 1 });
  }
  mock.method(DatabaseSync.prototype, "exec", intercept, { times: 1 });
}

export function crash(script: string, path: string, pins: Pins, phase: string): void {
  const child = spawnSync(
    process.execPath,
    [fileURLToPath(script), path, pins.definition, pins.election, phase],
    { encoding: "utf8", timeout: 30000 },
  );
  assert.ifError(child.error);
  assert.equal(child.signal, "SIGKILL", child.stderr);
  assert.equal(child.stdout, phase);
}
