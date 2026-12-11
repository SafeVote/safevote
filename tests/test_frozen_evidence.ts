// Exercise the stopped comparison without a PostgreSQL cluster. The primary
// identity, manifest digest and login change stand in for the owner transaction.
// The five committed rows, custody journals, signatures and checkpoints are real.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  chmodSync,
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { closeStages, emptyClosePrimary } from "../remote/format2/close-custody.ts";
import { authorizeCount } from "../remote/format2/count-signer-adapter.ts";
import {
  openCountSignerCheckpoint,
  openCountSignerStore,
} from "../remote/format2/count-signer-store.ts";
import { makeTestCountSigner } from "../remote/format2/count-signer.ts";
import { frozenCountCustody } from "../remote/format2/frozen-count-custody.ts";
import {
  frozenEvidenceDigest,
  frozenPhase,
  verifyFrozenEvidence,
  verifyRetainedCount,
  type FrozenEvidence,
  type FrozenPhase,
  type FrozenScope,
} from "../remote/format2/frozen-evidence.ts";
import { frozenSigner } from "../remote/format2/frozen-signer.ts";
import { readRetainedSnapshot } from "../remote/format2/prefix.ts";
import { checkRecording, frame } from "../remote/format2/recording.ts";
import { openSqliteCustody } from "../remote/format2/sqlite-custody.ts";
import { openRecordingStore } from "../remote/format2/store.ts";
import { openTestCountKey } from "../remote/format2/test-count-key.ts";
import { prepareSignerRecorder, writer } from "./count-signer-recorder.ts";
import { printNote, readNote } from "./reference/log.ts";

function readRows(file: string) {
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    const rows = emptyClosePrimary();
    const read = db.prepare("SELECT request,response FROM journal WHERE stage=?");
    for (const stage of closeStages) {
      const row = read.get(stage);
      if (!row) continue;
      const request = row["request"],
        response = row["response"];
      assert(request instanceof Uint8Array && response instanceof Uint8Array);
      rows[stage] = { request: Buffer.from(request), response: Buffer.from(response) };
    }
    return rows;
  } finally {
    db.close();
  }
}

async function checkCommand(
  folder: string,
  scope: FrozenScope,
  opening: Buffer,
  confirmed: number,
  total: number,
  populated: boolean,
) {
  const dir = join(folder, "stopped");
  mkdirSync(dir);
  const { pins, head, historyDigest, reservationId, closeId, keyDigest } = scope.binding;
  const approved = [
    pins.definition,
    pins.election,
    head.size,
    head.root,
    historyDigest,
    reservationId,
    closeId,
    keyDigest,
    scope.source,
    scope.signerIdentity,
    "",
  ].join("\n");
  const put = (name: string, bytes: Buffer | string) =>
    writeFileSync(join(dir, name), bytes, { mode: 0o400 });
  put("scope", approved);
  put("opening", opening);
  put("wrong", approved.replace(scope.signerIdentity, "0".repeat(64)));
  put("extra", approved + "\n");
  const stores = ["prefix", "authority", "ledger", "signer", "signer-checkpoint"];
  for (const name of [...stores, "rival-checkpoint"]) {
    copyFileSync(join(folder, name), join(dir, name));
    chmodSync(join(dir, name), 0o400);
  }
  // A stopped backup can be checked with the original database absent.
  // Make all damaged variants before recording the immutable file inventory.
  const candidate = join(dir, "candidate");
  copyFileSync(join(folder, "backup"), candidate);
  chmodSync(candidate, 0o400);
  const rejected: string[] = [];
  async function alter(name: string, mutate: string | ((db: DatabaseSync) => Promise<void>)) {
    const path = join(dir, name);
    copyFileSync(candidate, path);
    chmodSync(path, 0o600);
    const db = new DatabaseSync(path);
    try {
      if (typeof mutate === "string") db.exec(mutate);
      else await mutate(db);
    } finally {
      db.close();
    }
    chmodSync(path, 0o400);
    rejected.push(name);
  }
  if (populated) {
    await alter(
      "slot",
      "UPDATE slots SET payload=x'00' WHERE position=(SELECT min(position) FROM slots)",
    );
    await alter("reissue", "UPDATE slots SET credential=x'00' WHERE length(credential)>0");
    // A valid alternative note at an intermediate position preserves the
    // signed tip and every root. Only an exact retained-chain comparison notices.
    await alter("renewed", async (db) => {
      const row = db
        .prepare("SELECT position,payload,note FROM slots ORDER BY position LIMIT 1")
        .get();
      assert(
        row &&
          typeof row["position"] === "number" &&
          row["payload"] instanceof Uint8Array &&
          row["note"] instanceof Uint8Array,
      );
      const parsed = readNote(row["note"]);
      const note = Buffer.from(printNote({ text: parsed.text, lines: parsed.lines.toReversed() }));
      assert(!note.equals(row["note"]));
      const next = await checkRecording(pins, opening, Buffer.from(row["payload"]), note);
      db.prepare("UPDATE slots SET note=? WHERE position=?").run(note, row["position"]);
      assert.equal(
        db
          .prepare("UPDATE history SET history=? WHERE size=? AND root=?")
          .run(next.history, row["position"] + 1, next.root).changes,
        1,
      );
    });
  } else {
    await alter("pending", "INSERT INTO slots SELECT size,x'01',x'',NULL FROM frozen");
    await alter("unfrozen", "PRAGMA foreign_keys=OFF; DELETE FROM frozen");
    await alter("wrong-clock", "UPDATE election SET high=1");
    await alter("wrong-ledger", "UPDATE close_binding SET ledger_id=lower(hex(zeroblob(32)))");
    await alter("short", "DELETE FROM journal WHERE stage='guardians'");
    await alter("wrong-request", "UPDATE journal SET request=x'01' WHERE stage='voting'");
    await alter("wrong-reply", "UPDATE journal SET response=x'01' WHERE stage='canvass'");
    await alter("extra-stage", "INSERT INTO journal VALUES(1,'counts',x'01',x'01')");
  }
  const files = () =>
    readdirSync(dir)
      .toSorted()
      .map((name) => {
        const file = join(dir, name);
        return {
          name,
          bytes: readFileSync(file),
          changed: statSync(file, { bigint: true }).ctimeNs,
        };
      });
  const before = files();
  function run(args: string[]) {
    return spawnSync(
      process.execPath,
      [
        "--disable-warning=ExperimentalWarning",
        "scripts/check-retained-count.ts",
        ...args.map((name) => (name === "--candidate" ? name : join(dir, name))),
      ],
      { encoding: "utf8" },
    );
  }
  const args = ["scope", "opening", ...stores];
  const matched = run([...args, "--candidate", "candidate"]);
  assert.equal(matched.status, 0, matched.stderr);
  assert.equal(
    matched.stdout,
    JSON.stringify({ confirmed, total, authority: "unknown", candidate: "matched" }) + "\n",
  );
  assert.equal(matched.stderr, "");
  function refuse(inputs: string[]) {
    const bad = run(inputs);
    assert.equal(bad.status, 1);
    assert.equal(bad.stdout, "");
    assert.equal(
      bad.stderr,
      "Retained count could not be confirmed. Keep the count paused. Authority unknown.\n",
    );
  }
  for (const name of rejected) refuse([...args, "--candidate", name]);
  if (!populated) {
    const ok = run(args);
    assert.equal(ok.status, 0, ok.stderr);
    assert.equal(ok.stdout, JSON.stringify({ confirmed, total, authority: "unknown" }) + "\n");
    assert.equal(ok.stderr, "");
    refuse(args.with(0, "wrong"));
    refuse(args.with(0, "extra"));
    refuse(args.with(args.length - 1, "missing"));
    refuse(args.with(args.length - 1, "rival-checkpoint"));
    refuse([...args, "candidate"]);
    refuse([...args, "--candidate"]);
    refuse([...args, "--candidate", "missing"]);
    refuse([...args.with(args.length - 1, "rival-checkpoint"), "--candidate", "candidate"]);
    put("candidate-wal", "unfinished");
    refuse([...args, "--candidate", "candidate"]);
    rmSync(join(dir, "candidate-wal"));
    put("signer-journal", "unfinished");
    refuse(args);
    rmSync(join(dir, "signer-journal"));
  }
  assert.deepEqual(files(), before);
}

async function rehearsal(fixture: number | "districts", stopAfter: number) {
  const populated = fixture === "districts";
  const contests = populated ? 2 : fixture;
  const dir = mkdtempSync(join(tmpdir(), "sv-frozen-evidence-"));
  const path = (name: string) => join(dir, name);
  const resources = new Set<{ close(): void }>();
  function keep<T extends { close(): void }>(resource: T) {
    resources.add(resource);
    return resource;
  }
  try {
    let opening: Buffer | undefined;
    const { session, pins, keyDigest } = await prepareSignerRecorder(
      dir,
      (scope, initial, binding) => {
        if (initial) opening = Buffer.from(initial);
        return openRecordingStore(path("primary"), scope, initial, undefined, binding);
      },
      populated ? "rehearsal" : "external",
      fixture,
    );
    const recorder = keep(await session(true));
    const { binding, ledger } = recorder;
    const authority = keep(openSqliteCustody(path("authority"), pins));
    const pin = authority.closeBinding();
    assert(pin?.acknowledged);
    function provision(name: string) {
      const checkpoint = keep(openCountSignerCheckpoint(path(name + "-checkpoint"), true));
      const store = keep(openCountSignerStore(path(name), checkpoint, binding, writer));
      const anchor = checkpoint.snapshot();
      assert(anchor);
      const key = openTestCountKey(path("count-key"));
      const signer = makeTestCountSigner(store, key, authorizeCount(authority, ledger));
      return {
        identity: anchor.identity,
        checkpoint,
        admin: frozenSigner(store, anchor.identity),
        sign: signer.writer(writer, 0),
        observe: signer.observer(writer, 0),
      };
    }
    const original = provision("signer");
    // An independent signer instance with the same key can retain a different
    // genuine signature over the same first statement.
    const rival = provision("rival");
    let alternate: Buffer | undefined;
    // The row has already been retained at the key and appended by the recorder.
    // Save the real checkpoints on either side of the signer's observation.
    const samples: {
      ledger: FrozenEvidence["ledger"];
      before: FrozenEvidence["signer"];
      signer: FrozenEvidence["signer"];
    }[] = [];
    await assert.rejects(
      recorder.tally({
        keyDigest,
        async observe(observation) {
          assert.equal(observation.compacted, false);
          assert.equal(observation.pairs.length, samples.length);
          const before = original.admin.snapshot();
          await original.observe(observation);
          samples.push({ ledger: ledger.snapshot(), before, signer: original.admin.snapshot() });
          if (observation.pairs.length === stopAfter) throw Error("paused");
        },
        async sign(command) {
          assert(command.index < stopAfter);
          if (command.index === 0) {
            const row = await rival.sign(command);
            alternate = Buffer.concat([frame(row.entry), frame(row.body)]);
          }
          return original.sign(command);
        },
      }),
      { message: "paused" },
    );
    for (const item of [recorder, authority]) {
      item.close();
      resources.delete(item);
    }

    const destination = "sv_next";
    const primaryIdentity = "ab".repeat(32);
    const scope = {
      binding,
      source: writer,
      destination,
      primaryIdentity,
      signerIdentity: original.identity,
    };
    const admin = frozenCountCustody(
      path("authority"),
      path("ledger"),
      pin.binding,
      writer,
      destination,
    );
    const retained = await readRetainedSnapshot(path("prefix"), pins);
    let primary = {
      ...pin.binding,
      source: writer,
      destination,
      identity: primaryIdentity,
      digest: "cd".repeat(32),
      writer,
      slots: populated ? 4 : 0,
      history: Buffer.from(retained.history),
      high: null,
      rows: readRows(path("primary")),
    };
    const mismatch = { message: "custody-mismatch" };
    const wrongProgress = { message: "count-signer-mismatch" };
    const custody = openSqliteCustody(path("authority"), pins);
    const reservation = custody.snapshot();
    custody.close();
    assert.equal(samples.length, stopAfter + 1);
    const approvals = new Set<string>();
    for (const [k, sample] of samples.entries()) {
      const input = {
        custody: reservation,
        primary,
        retained,
        ledger: sample.ledger,
        signer: sample.signer,
      };
      assert.equal(input.ledger.serial, 16);
      assert.equal(input.ledger.countPrefix.length, k);
      assert.equal(input.signer.state.slots.length, k);
      if (k === 0 || k === contests) {
        // Even perfect agreement between all copies cannot authorize either endpoint.
        assert.throws(() => frozenEvidenceDigest(scope, input), mismatch);
        continue;
      }
      assert.equal(frozenPhase(scope, input), "active");
      const approvedDigest = await verifyFrozenEvidence(scope, input);
      assert.equal(frozenEvidenceDigest(scope, input), approvedDigest);
      assert(!approvals.has(approvedDigest));
      approvals.add(approvedDigest);
      assert.throws(
        () => frozenEvidenceDigest(scope, { ...input, signer: sample.before }),
        wrongProgress,
      );
      const prior = samples[k - 1];
      assert(prior);
      assert.throws(
        () => frozenEvidenceDigest(scope, { ...input, signer: prior.signer }),
        wrongProgress,
      );
      if (k > 1)
        assert.throws(
          () => frozenEvidenceDigest(scope, { ...input, ledger: prior.ledger }),
          wrongProgress,
        );
    }
    assert.equal(approvals.size, Math.min(stopAfter, contests - 1));
    if (stopAfter === contests) {
      assert.throws(() => admin.snapshot(scope), mismatch);
      return;
    }
    const start = {
      ...admin.snapshot(scope),
      signer: original.admin.snapshot(),
      primary,
      retained,
    };
    const digest = frozenEvidenceDigest(scope, start);
    assert(approvals.has(digest));
    const refuse = (patch: Partial<FrozenEvidence>, message = "custody-mismatch") =>
      assert.throws(() => frozenEvidenceDigest(scope, { ...start, ...patch }), { message });
    const { winner } = start.custody;
    if (populated) {
      assert(winner);
      assert.equal(winner.historyDigest, binding.historyDigest);
      refuse({ custody: { ...start.custody, winner: null } });
      const changed = (patch: Partial<typeof winner>) => ({
        ...start.custody,
        winner: { ...winner, ...patch },
      });
      // Same head and serial, but not the history retained by the authority.
      const wrong = changed({ historyDigest: winner.beforeDigest });
      refuse({ custody: wrong });
      await assert.rejects(verifyFrozenEvidence(scope, { ...start, custody: wrong }), mismatch);
      // A handoff approval also commits to the predecessor and exact witness bytes.
      const note = Buffer.from(winner.note);
      note.writeUInt8(note.readUInt8() ^ 1);
      for (const altered of [changed({ beforeDigest: winner.historyDigest }), changed({ note })])
        assert.notEqual(frozenEvidenceDigest(scope, { ...start, custody: altered }), digest);
    } else assert.equal(winner, null);
    refuse({ retained: { ...retained, high: 1 } });
    // Agreement on a spurious clock still contradicts this signed manual election.
    await assert.rejects(
      verifyFrozenEvidence(scope, {
        ...start,
        retained: { ...retained, high: 1 },
        primary: { ...primary, high: 1 },
      }),
      mismatch,
    );
    refuse({ primary: { ...primary, identity: "00".repeat(32) } });
    refuse({ primary: { ...primary, slots: 1 } });
    refuse({ primary: { ...primary, source: "sv_wrong" } });
    refuse({ primary: { ...primary, destination: "sv_wrong" } });
    refuse({ primary: { ...primary, rows: { ...primary.rows, guardians: null } } });
    refuse({ primary: { ...primary, writer: destination } });
    refuse({ custody: { ...start.custody, fenced: true } });
    refuse({ signer: rival.admin.snapshot() });
    const { anchor } = start.signer;
    refuse(
      { signer: { ...start.signer, anchor: { ...anchor, revision: anchor.revision - 1 } } },
      "count-signer-mismatch",
    );
    const { countPrefix } = start.ledger;
    const [first] = countPrefix;
    assert(first && alternate && !first.equals(alternate));
    refuse({ ledger: { ...start.ledger, serial: 17 } }, "invalid-custody");
    refuse(
      { ledger: { ...start.ledger, countPrefix: countPrefix.with(0, alternate) } },
      "count-signer-mismatch",
    );
    if (countPrefix.length > 1)
      refuse(
        { ledger: { ...start.ledger, countPrefix: countPrefix.toReversed() } },
        "count-signer-mismatch",
      );
    assert.notEqual(
      frozenEvidenceDigest(scope, { ...start, primary: { ...primary, digest: "ef".repeat(32) } }),
      digest,
    );

    const check = (phase: FrozenPhase) => {
      const input = {
        ...admin.snapshot(scope),
        primary,
        retained,
        signer: original.admin.snapshot(),
      };
      assert.equal(frozenPhase(scope, input), phase);
      assert.equal(frozenEvidenceDigest(scope, input), digest);
      return input;
    };
    const approved = () => assert.equal(frozenEvidenceDigest(scope, start), digest);
    original.admin.fence(check("active").signer);
    original.admin.acknowledgeFence(check("draining").signer);
    const fenced = check("fenced");
    admin.change(fenced, "fence", approved, scope);

    // The stopped primary is unavailable. Only independently kept material
    // can be used. Even a successful check cannot return a transfer digest.
    assert(opening);
    if (fixture === 2 || populated) copyFileSync(path("primary"), path("backup"));
    renameSync(path("primary"), path("offline"));
    const copies = {
      ...admin.snapshot(scope),
      signer: original.admin.snapshot(),
      retained: await readRetainedSnapshot(path("prefix"), pins),
      opening,
    };
    if (fixture === 2 || populated)
      await checkCommand(dir, scope, opening, stopAfter, contests, populated);
    const anchorNow = original.checkpoint.snapshot();
    assert(anchorNow);
    assert.deepEqual(await verifyRetainedCount(scope, anchorNow, copies), {
      confirmed: stopAfter,
      total: contests,
      authority: "unknown",
    });
    await assert.rejects(verifyRetainedCount(scope, null, copies), mismatch);
    await assert.rejects(verifyRetainedCount(scope, anchor, copies), mismatch);
    await assert.rejects(
      verifyRetainedCount(scope, anchorNow, { ...copies, custody: fenced.custody }),
      mismatch,
    );
    await assert.rejects(
      verifyRetainedCount(scope, anchor, { ...copies, signer: start.signer }),
      mismatch,
    );
    await assert.rejects(
      verifyRetainedCount(scope, anchorNow, {
        ...copies,
        ledger: { ...copies.ledger, countPrefix: countPrefix.with(0, alternate) },
      }),
      wrongProgress,
    );
    if (populated) {
      // A genuine signed tip cannot stand in for the opening of four admissions.
      await assert.rejects(
        verifyRetainedCount(scope, anchorNow, { ...copies, opening: retained.history }),
        mismatch,
      );
    }
    assert.deepEqual(admin.snapshot(scope), { custody: copies.custody, ledger: copies.ledger });
    assert.deepEqual(original.admin.snapshot(), copies.signer);
    assert.deepEqual(original.checkpoint.snapshot(), anchorNow);
    renameSync(path("offline"), path("primary"));

    admin.change(check("paused"), "rebind", approved, scope);
    check("rebound");
    primary = { ...primary, writer: destination };
    original.admin.promote(check("moved").signer, destination, approved);
    admin.change(check("promoted"), "activate", approved, scope);
    assert.equal(await verifyFrozenEvidence(scope, check("activated")), digest);
    assert.deepEqual(check("activated").ledger.countPrefix, countPrefix);
  } finally {
    for (const item of [...resources].toReversed()) item.close();
    rmSync(dir, { recursive: true, force: true });
  }
}

await rehearsal(2, 1);
await rehearsal(3, 2);
await rehearsal(4, 4);
await rehearsal("districts", 1);
console.log("Frozen handoff verified every partial prefix of two, three and four signed counts.");
