// Real commit boundaries from signerProvisioning. The writer and request
// are fixture inputs. No signing key or election service is needed here.
import assert from "node:assert/strict";
import { fork, spawnSync } from "node:child_process";
import { once } from "node:events";
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import { openSignerProvisioning } from "../remote/format2/signer-provisioning.ts";
import { openWitnessStore } from "../remote/format2/witness-store.ts";
import { killAtCommit } from "./recorder-crash.ts";

const scopeDigest = "11".repeat(32);
const request = "22".repeat(32);
const script = fileURLToPath(import.meta.url);
const refused = /provisioning-mismatch/;
const points = ["confirm", "shell", "claim", "anchor", "installed", "begun", "granted"] as const;

function fixture(dir: string, create = false) {
  const authorityPath = join(dir, "authority.sqlite");
  const signerPath = join(dir, "signer.sqlite");
  const checkpointPath = join(dir, "checkpoint.sqlite");
  const binding = { role: "close-witness" as const, scopeDigest, signerPath, checkpointPath };
  let requested = false;
  const authority = openSignerProvisioning(
    authorityPath,
    binding,
    (use) => {
      if (use === "admit") assert(requested);
      if (use === "provision") assert(!requested);
    },
    create,
  );
  return {
    ...binding,
    authorityPath,
    authority,
    open(this: void, fresh: boolean) {
      const port = authority.openCheckpoint(fresh);
      try {
        const signer = openWitnessStore(signerPath, port, scopeDigest, fresh);
        port.publish();
        return {
          port,
          signer,
          begin(this: void, now: number) {
            requested = true;
            port.admit();
            return signer.begin(request, now);
          },
          close() {
            signer.close();
            port.close();
          },
        };
      } catch (error) {
        port.close();
        throw error;
      }
    },
  };
}

function interrupt(dir: string, point: string) {
  const { authority, authorityPath, checkpointPath, signerPath, open } = fixture(dir);
  killAtCommit(point, (db) => {
    if (db.location() === authorityPath) {
      const row = db.prepare("SELECT phase,revision FROM provisioning").get();
      if (point === "confirm" && row?.["phase"] === "unused") return "before";
      if (row?.["revision"] === 0) {
        if (point === "shell") return "before";
        if (point === "claim") return "after";
      }
    }
    if (
      db.location() === checkpointPath &&
      point === "anchor" &&
      db.prepare("SELECT 1 FROM checkpoint WHERE revision=0").get()
    )
      return "after";
    if (db.location() === signerPath) {
      const row = db.prepare("SELECT revision FROM witness").get();
      if (row && point === ["installed", "begun", "granted"][Number(row["revision"])])
        return "after";
    }
    return undefined;
  });
  if (point === "confirm") authority.confirmEmpty();
  const { signer, port, begin } = open(true);
  begin(77);
  // Both rollback-journal databases are idle here, between transactions.
  if (point === "granted") {
    writeFileSync(join(dir, "prior-signer"), readFileSync(signerPath));
    writeFileSync(join(dir, "prior-checkpoint"), readFileSync(checkpointPath));
  }
  signer.grant(0, () => port.admit());
  assert.fail("escaped commit boundary");
}

function exercise(dir: string, point: (typeof points)[number]) {
  const { authority: initial, checkpointPath, signerPath } = fixture(dir, true);
  initial.createCheckpoint();
  if (point !== "confirm") initial.confirmEmpty();
  initial.close();
  const empty = readFileSync(checkpointPath);

  const child = spawnSync(process.execPath, [script, dir, point], {
    encoding: "utf8",
    timeout: 30000,
  });
  assert.ifError(child.error);
  assert.equal(child.signal, "SIGKILL", child.stderr);
  assert.equal(child.stdout, point);
  const { authority, open } = fixture(dir);
  try {
    const decision = authority.snapshot();
    if (point === "confirm") {
      // registrationTest: authentic empty storage alone is insufficient.
      assert.equal(decision.phase, "planned");
      assert.throws(() => open(true), refused);
      assert(!existsSync(signerPath));
      authority.confirmEmpty();
      assert.equal(authority.snapshot().phase, "unused");
      open(true).close();
      return;
    }
    const db = new DatabaseSync(signerPath); // SQLite rolls back any hot journal.
    const row = db.prepare("SELECT identity,revision FROM witness").get();
    db.close();
    if (point === "shell" || point === "claim" || point === "anchor") {
      assert.equal(row, undefined);
      assert.equal(decision.phase, point === "shell" ? "unused" : "claimed");
      assert.equal(decision.anchor?.revision, point === "shell" ? undefined : 0);
      const checkpointDb = new DatabaseSync(checkpointPath);
      const checkpoint = checkpointDb.prepare("SELECT identity FROM checkpoint").get();
      checkpointDb.close();
      assert.equal(checkpoint?.["identity"], point === "anchor" ? decision.anchor?.identity : null);
      // shellTest and splitTest: neither restart nor another explicit attempt
      // may overwrite the signer shell, even if the claim never committed.
      assert.throws(() => open(false), refused);
      assert.throws(() => open(true), refused);
      assert.deepEqual(authority.snapshot(), decision);
    } else {
      const revision = point === "installed" ? 0 : point === "begun" ? 1 : 2;
      assert.equal(row?.["revision"], revision);
      assert.equal(decision.anchor?.revision, revision);
      assert.equal(row?.["identity"], decision.anchor?.identity);
      const resumed = open(false);
      try {
        // A lost result from begin can be read again. An unanswered key
        // grant must not be handed out again, even on the original request.
        if (revision === 0) assert.equal(resumed.signer.snapshot(), null);
        else {
          const state = resumed.begin(88);
          assert.equal(state.signedAt, 77);
          assert.equal(state.pending, revision === 2);
          assert.throws(() => resumed.signer.begin("33".repeat(32), 77), /witness-signer-mismatch/);
          if (revision === 2)
            assert.throws(
              () => resumed.signer.grant(0, () => resumed.port.admit()),
              /witness-signer-unresolved/,
            );
        }
        assert.deepEqual(authority.snapshot(), decision);
      } finally {
        resumed.close();
      }
    }

    if (point === "granted") {
      // Even the matching pair from just before the grant would hide an
      // unanswered call. The authority must block this same-identity restore.
      writeFileSync(signerPath, readFileSync(join(dir, "prior-signer")));
      writeFileSync(checkpointPath, readFileSync(join(dir, "prior-checkpoint")));
      assert.throws(() => open(false), refused);
      assert.deepEqual(authority.snapshot(), decision);
    }

    // claimCrashTest and rollbackTest: restore the exact original custodian's
    // empty checkpoint in place, with no companion. Leave the outside decision.
    if (point !== "shell") {
      rmSync(signerPath);
      writeFileSync(checkpointPath, empty);
      // The new caller even believes there was no previous request.
      const restored = fixture(dir);
      try {
        assert.throws(() => restored.open(true), refused);
        assert(!existsSync(signerPath));
        assert.deepEqual(restored.authority.snapshot(), decision);
      } finally {
        restored.authority.close();
      }
    }
  } finally {
    authority.close();
  }
}

async function compete(dir: string) {
  const { authority, signerPath } = fixture(dir);
  const port = authority.openCheckpoint(true);
  assert(typeof process.send === "function");
  process.send("ready");
  await once(process, "message");
  try {
    const signer = openWitnessStore(signerPath, port, scopeDigest, true);
    port.publish();
    const anchor = port.snapshot();
    assert(anchor);
    process.send(anchor.identity);
    signer.close();
  } catch (error) {
    assert.match(String(error), /EEXIST|provisioning-mismatch|witness-signer-mismatch/);
    process.send("refused");
  } finally {
    port.close();
    authority.close();
    process.disconnect();
  }
}

async function race(dir: string) {
  const { authority, open } = fixture(dir, true);
  authority.createCheckpoint();
  authority.confirmEmpty();
  // exclusiveTest: both processes hold permission to attempt creation before
  // either starts. SQLite and exclusive creation must choose one identity.
  const children = [0, 1].map(() => fork(script, [dir, "race"], { timeout: 30000, execArgv: [] }));
  try {
    let ready = 0;
    const outcome = await Promise.all(
      children.map(async (child) => {
        const messages: unknown[] = [];
        child.on("message", (value) => {
          messages.push(value);
          if (value === "ready" && ++ready === children.length)
            for (const peer of children) peer.send("go");
        });
        await once(child, "close");
        assert.equal(child.exitCode, 0);
        assert.equal(messages.length, 2);
        assert.equal(messages[0], "ready");
        return messages[1];
      }),
    );
    const { anchor } = authority.snapshot();
    assert(anchor && anchor.revision === 0);
    assert.deepEqual(new Set(outcome), new Set([anchor.identity, "refused"]));
    const winner = open(false);
    try {
      assert.deepEqual(winner.port.snapshot(), anchor);
      assert.equal(winner.signer.snapshot(), null);
    } finally {
      winner.close();
    }
  } finally {
    for (const child of children) if (child.exitCode === null) child.kill();
    authority.close();
  }
}

const [, , folder, phase] = process.argv;
if (folder && phase) {
  if (phase === "race") await compete(folder);
  else interrupt(folder, phase);
} else {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "sv-provision-")));
  try {
    for (const point of points) exercise(mkdtempSync(join(root, point)), point);
    await race(mkdtempSync(join(root, "race")));
    console.log(
      "Signer provisioning: seven forced exits, restored empty checkpoints and two competing issuers.",
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}
