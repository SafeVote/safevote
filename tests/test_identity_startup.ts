// A writer can still be finishing its commit when the account service starts.
// Hold the real database from a different process so DatabaseSync can wait.
import { strict as assert } from "node:assert";
import { fork } from "node:child_process";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { setTimeout as delay } from "node:timers/promises";
import { identity } from "../remote/organizer/identity.ts";

const file = process.argv[2];
if (file) {
  const db = new DatabaseSync(file);
  try {
    db.exec("BEGIN EXCLUSIVE; CREATE TABLE marker (id INTEGER); INSERT INTO marker VALUES (1)");
    const release = once(process, "message");
    process.send?.("locked");
    await release;
    await delay(200);
    db.exec("COMMIT");
  } finally {
    db.close();
    process.disconnect();
  }
} else {
  const directory = mkdtempSync(join(tmpdir(), "sv-account-start-"));
  const path = join(directory, "accounts.sqlite");
  const writer = fork(import.meta.filename, [path], { execArgv: [] });
  const exited = once(writer, "exit");
  try {
    assert.equal((await Promise.race([once(writer, "message"), exited]))[0], "locked");
    writer.send("commit");
    const service = await identity({
      origin: "https://organizer.test",
      file: path,
      secret: randomBytes(32).toString("hex"),
    });
    service.close();
    assert.deepEqual(await exited, [0, null]);
    const db = new DatabaseSync(path);
    try {
      assert.equal(db.prepare("PRAGMA journal_mode").get()?.["journal_mode"], "wal");
      assert.equal(db.prepare("SELECT id FROM marker").get()?.["id"], 1);
      assert.equal(db.prepare("SELECT count(*) AS n FROM user").get()?.["n"], 0);
    } finally {
      db.close();
    }
  } finally {
    if (writer.exitCode === null) writer.kill();
    await exited;
    rmSync(directory, { recursive: true, force: true });
  }
}
