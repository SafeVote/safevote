// Fail before either local service opens or creates persistent identity state.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const cwd = mkdtempSync(join(tmpdir(), "sv-poll-options-"));
try {
  function refused(args: string[], status: number, env: NodeJS.ProcessEnv = {}) {
    const result = spawnSync(
      process.execPath,
      [resolve("scripts/dev/organizer-review.ts"), ...args],
      {
        cwd,
        env,
        encoding: "utf8",
        timeout: 15000,
        input: "quit\n",
      },
    );
    assert.ifError(result.error);
    assert.equal(result.status, status);
    assert.equal(result.stdout, "");
    assert.match(result.stderr, status === 2 ? /Use --vote/ : /Could not run the PostgreSQL poll/);
    assert(!result.stderr.includes("private-example"));
    assert.deepEqual(readdirSync(cwd), []);
  }
  refused(["--postgres"], 2);
  refused(["--vote", "--postgress"], 2);
  refused(["--vote", "--postgres", "--postgres"], 2);
  refused(["--vote", "--postgres"], 1);
  // An empty local directory has no listening database. No SQLite fallback.
  refused(["--vote", "--postgres", "--ephemeral"], 1, {
    SV_POLL_SOCKET: cwd,
    SV_POLL_DATABASE: "poll",
    SV_POLL_USER: "poll_writer",
    PGPASSWORD: "private-example",
  });
  console.log("The poll rejects invalid options and missing database access before serving.");
} finally {
  rmSync(cwd, { recursive: true, force: true });
}
