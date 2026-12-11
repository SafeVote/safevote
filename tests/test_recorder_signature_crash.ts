// Kill the only process with the voting key after signer retention but
// before ledger COMMIT. Later crashes cover the recorder WAL and separate
// acknowledgement. Every restart must use the original signed bytes.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  copyFileSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
  writeSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import { openCountSignerCheckpoint } from "../remote/format2/count-signer-checkpoint.ts";
import { openVotingSigner } from "../remote/format2/voting-signer.ts";
import { prepareCanvassClose, prepareVotingClose } from "../remote/format2/close.ts";
import { closeContext } from "../remote/format2/finalize.ts";
import { frame, verifyHead, type Pins } from "../remote/format2/recording.ts";
import { crash, killAtCommit, recorder, unexpected } from "./recorder-crash.ts";
import { scheduledElection } from "./recording-window.ts";

async function interrupt(path: string, pins: Pins, phase: string) {
  const { ledger, authority, prepare } = await recorder(path, pins);
  const head = authority.snapshot().head;
  const winner = ledger.snapshot().voting;
  assert(winner?.response && !winner.acknowledged);
  const retained = new Uint8Array(winner.response);
  killAtCommit(phase, (db) => {
    if (db.location() === path && (phase === "before" || phase === "after")) {
      const row = db.prepare("SELECT request,response FROM journal WHERE stage='voting'").get();
      if (!row) return undefined;
      assert.equal(db.prepare("PRAGMA journal_mode").get()?.["journal_mode"], "wal");
      assert.deepEqual(row["request"], new Uint8Array(winner.request));
      assert.deepEqual(row["response"], retained);
      assert.equal(ledger.snapshot().serial, 5);
      return phase;
    }
    if (db.location() === path + ".ledger" && phase === "ack") {
      const ack = db.prepare("SELECT 1 FROM close_custody WHERE serial=6 AND voting_ack=1").get();
      if (ack) return "after";
    }
    return undefined;
  });
  await prepare(head, ledger, "rehearsal", unexpected);
  assert.fail("unsigned canvass returned before the selected interruption");
}

async function interruptRetention(path: string) {
  const { pins, history, operators, votingKeyDigest: keyDigest } = await scheduledElection();
  const head = await verifyHead(pins, history);
  const frozen = { ...head, history };
  const statement = await prepareVotingClose(pins, history);
  const { authority, ledger, bind, prepare } = await recorder(path, pins, frozen);
  await bind(head, ledger);
  const checkpoint = openCountSignerCheckpoint(path + ".checkpoint", true);
  let calls = 0;
  const signer = await openVotingSigner(
    path + ".signer",
    checkpoint,
    { authority, ledger, pins, frozen, writer: "sv_first", mode: "rehearsal", keyDigest },
    async (message) => {
      assert.equal(++calls, 1);
      assert.equal(ledger.snapshot().serial, 4);
      assert.deepEqual(message, statement);
      // Both grant commits precede the callback. Save those copies to
      // distinguish an unresolved grant from a rollback of just one file.
      assert.equal(checkpoint.snapshot()?.revision, 1);
      copyFileSync(path + ".signer", path + ".pending");
      copyFileSync(path + ".checkpoint", path + ".grant");
      const signed = await operators.voting(message);
      // Independent public oracle only. No signing key leaves this process.
      writeFileSync(path + ".entry", signed.entry, { flag: "wx", flush: true });
      writeFileSync(path + ".body", signed.body, { flag: "wx", flush: true });
      return signed;
    },
    true,
  );
  killAtCommit("retained", (db) => {
    if (db.location() !== path + ".ledger") return undefined;
    const row = db
      .prepare("SELECT voting_response FROM close_custody WHERE serial=5 AND voting_ack=0")
      .get();
    if (!row) return undefined;
    assert.equal(calls, 1);
    assert.equal(checkpoint.snapshot()?.revision, 2);
    assert.deepEqual(row["voting_response"], new Uint8Array(oracle(path).response));
    writeSync(1, [pins.definition, pins.election, keyDigest, ""].join("\n"));
    return "before";
  });
  await prepare(head, ledger, "rehearsal", signer.sign);
  assert.fail("voting ledger committed before interruption");
}

function oracle(path: string) {
  const entry = readFileSync(path + ".entry");
  const body = readFileSync(path + ".body");
  return { entry, body, response: Buffer.concat([frame(entry), frame(body)]) };
}

function crashSigner(path: string) {
  const child = spawnSync(process.execPath, [fileURLToPath(import.meta.url), path, "sign"], {
    encoding: "utf8",
    timeout: 90000,
  });
  assert.ifError(child.error);
  assert.equal(child.signal, "SIGKILL", child.stderr);
  const [definition, election, keyDigest, phase] = child.stdout.split("\n");
  assert(definition && election && keyDigest);
  assert.equal(phase, "retained");
  return { pins: { definition, election }, keyDigest };
}

async function exercise(path: string) {
  const { pins, keyDigest } = crashSigner(path);
  const first = await recorder(path, pins);
  const { authority, ledger } = first;
  const frozen = await first.prefix.read();
  const { history } = frozen;
  const head = await verifyHead(pins, history);
  const statement = await prepareVotingClose(pins, history);
  const signed = oracle(path);
  const { response } = signed;
  const expected = await prepareCanvassClose(pins, history, signed);
  const scope = {
    authority,
    ledger,
    pins,
    frozen,
    writer: "sv_first",
    mode: "rehearsal" as const,
    keyDigest,
  };
  const checkpoint = openCountSignerCheckpoint(path + ".checkpoint");
  const grant = openCountSignerCheckpoint(path + ".grant");
  let calls = 0;
  function disabled(): never {
    calls++;
    throw Error("unexpected key operation after restart");
  }
  try {
    const prior = ledger.snapshot();
    assert.equal(prior.serial, 4);
    assert.equal(prior.voting?.response, null);
    const db = new DatabaseSync(path, { readOnly: true });
    try {
      assert.deepEqual(
        db
          .prepare("SELECT stage FROM journal")
          .all()
          .map((r) => r["stage"]),
        ["freeze"],
      );
    } finally {
      db.close();
    }
    const retained = checkpoint.snapshot();
    assert.equal(retained?.revision, 2);
    await assert.rejects(openVotingSigner(path + ".pending", checkpoint, scope, disabled), {
      message: "voting-signer-mismatch",
    });
    const pending = await openVotingSigner(path + ".pending", grant, scope, disabled);
    try {
      await assert.rejects(pending.sign(statement), { message: "voting-signer-unresolved" });
      assert.equal(grant.snapshot()?.revision, 1);
      assert.deepEqual(ledger.snapshot(), prior);
    } finally {
      pending.close();
    }
    const signer = await openVotingSigner(path + ".signer", checkpoint, scope, disabled);
    try {
      await assert.rejects(
        first.prepare(
          head,
          {
            ...ledger,
            change(state, action) {
              const saved = ledger.change(state, action);
              if (action.stage === "voting" && action.kind === "retain")
                throw Error("lost-retain-reply");
              return saved;
            },
          },
          "rehearsal",
          signer.sign,
        ),
        /lost-retain-reply/,
      );
      assert.equal(ledger.snapshot().serial, 5);
      assert.deepEqual(ledger.snapshot().voting?.response, response);
      assert.deepEqual(checkpoint.snapshot(), retained);
    } finally {
      signer.close();
    }
  } finally {
    checkpoint.close();
    grant.close();
    first.close();
  }
  const context = closeContext(pins, head, "rehearsal");
  const pair = {
    request: Buffer.concat([context, frame(Buffer.from("voting")), frame(statement)]),
    response,
  };
  const freeze = {
    request: Buffer.concat([context, frame(Buffer.from("freeze")), frame(history)]),
    response: Buffer.of(1),
  };

  for (const phase of ["before", "after", "ack"]) {
    crash(import.meta.url, path, pins, phase);
    const resumed = await recorder(path, pins);
    const db = new DatabaseSync(path, { readOnly: true });
    try {
      const saved = resumed.ledger.snapshot();
      assert.equal(saved.serial, phase === "ack" ? 6 : 5);
      assert.deepEqual(saved.freeze, { ...freeze, acknowledged: true });
      assert.deepEqual(saved.voting, { ...pair, acknowledged: phase === "ack" });
      assert.deepEqual(await resumed.prefix.state(), { ...head, history, frozen: true });
      const rows = db.prepare("SELECT stage,request,response FROM journal ORDER BY stage").all();
      assert.equal(rows.length, phase === "before" ? 1 : 2);
      for (const [index, row] of rows.entries()) {
        const wanted = index === 0 ? freeze : pair;
        assert.equal(row["stage"], index === 0 ? "freeze" : "voting");
        assert.deepEqual(row["request"], new Uint8Array(wanted.request));
        assert.deepEqual(row["response"], new Uint8Array(wanted.response));
      }
      if (phase === "ack") {
        assert.deepEqual(
          await resumed.prepare(head, resumed.ledger, "rehearsal", unexpected),
          expected,
        );
        assert.deepEqual(resumed.ledger.snapshot(), saved);
      }
    } finally {
      db.close();
      resumed.close();
    }
  }
  assert.equal(calls, 0);
}

const [, , path, definition, election, phase] = process.argv;
if (path && definition === "sign") {
  await interruptRetention(path);
} else if (path && definition && election && phase) {
  await interrupt(path, { definition, election }, phase);
} else {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "sv-recorder-signature-crash-")));
  try {
    await exercise(join(dir, "recorder.sqlite"));
    console.log(
      "One voting signature survived key-side retention, ledger and recorder interruptions and a lost acknowledgement.",
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
