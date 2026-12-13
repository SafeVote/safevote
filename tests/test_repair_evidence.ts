import assert from "node:assert/strict";
import { hash } from "node:crypto";
import { copyFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { openPrefix } from "../remote/format2/prefix.ts";
import { inspectRepair } from "../remote/format2/repair-evidence.ts";
import { repairPoll } from "./repair-poll.ts";

function change(path: string, sql: string) {
  const db = new DatabaseSync(path);
  try {
    db.exec(sql);
  } finally {
    db.close();
  }
}

const folder = mkdtempSync(join(tmpdir(), "sv-repair-evidence-"));
try {
  const poll = await repairPoll(folder);
  const { pins, opening, primaryPath, retainedPath } = poll;
  const source = { pins, opening, primaryPath, retainedPath };
  const copy = {
    pins,
    opening,
    primaryPath: join(folder, "primary-copy.sqlite"),
    retainedPath: join(folder, "retained-copy.sqlite"),
  };
  function restoreCopy() {
    copyFileSync(primaryPath, copy.primaryPath);
    copyFileSync(retainedPath, copy.retainedPath);
  }
  try {
    poll.advance(150);
    const service = await poll.open();
    const one = await service.voter.cast(await service.voter.head(), poll.first);
    await poll.stop();
    const first = await inspectRepair(source);
    assert.equal(first.history, hash("sha256", one.history));
    assert.deepEqual([first.high, first.opens, first.closes, first.frozen], [150, 100, 200, false]);
    poll.advance(151);
    const again = await poll.open();
    const two = await again.voter.cast(await again.voter.head(), poll.second);
    await poll.stop();
    const evidence = await inspectRepair(source);
    assert.equal(evidence.history, hash("sha256", two.history));
    assert.equal(evidence.size, two.position + 1);
    assert.equal(evidence.root, two.root);
    assert.equal(evidence.high, 151);
    for (const field of ["history", "ballots", "checkpoints"] as const) {
      assert.match(evidence[field], /^[0-9a-f]{64}$/);
      assert.notEqual(first[field], evidence[field]);
    }
    restoreCopy();
    assert.deepEqual(await inspectRepair(copy), evidence);
    const middle = "size=(SELECT min(size)+1 FROM history)";
    for (const [path, sql, reason] of [
      [
        copy.primaryPath,
        "UPDATE history SET history=zeroblob(length(history)) WHERE " + middle,
        /repair-checkpoint/,
      ],
      [
        copy.primaryPath,
        "UPDATE slots SET payload=X'00' WHERE position=(SELECT min(position) FROM slots)",
        /invalid-wire/,
      ],
      [
        copy.primaryPath,
        "UPDATE slots SET note=X'00' WHERE position=(SELECT max(position) FROM slots)",
        /log\.checkpoint/,
      ],
      [
        copy.primaryPath,
        "INSERT INTO slots SELECT max(size),X'00',X'',NULL FROM history",
        /repair-unfinished/,
      ],
      [copy.retainedPath, "UPDATE clock SET high=high+1", /repair-discrepancy/],
      [
        copy.primaryPath,
        "UPDATE election SET custody_id=lower(hex(zeroblob(32)))",
        /repair-unsupported-store/,
      ],
      [
        copy.primaryPath,
        "UPDATE close_binding SET root=lower(hex(zeroblob(32)))",
        /repair-unsupported-store/,
      ],
      [
        copy.retainedPath,
        "UPDATE prefix SET history=X'00' WHERE size=(SELECT min(size)+1 FROM prefix)",
        /invalid-prefix/,
      ],
    ] as const) {
      restoreCopy();
      change(path, sql);
      await assert.rejects(inspectRepair(copy), reason);
    }
    // A fixed cutoff is observable even before the closing journal is started.
    restoreCopy();
    change(
      copy.primaryPath,
      "UPDATE election SET high=200; INSERT INTO frozen SELECT 1,size,root FROM history ORDER BY size DESC LIMIT 1",
    );
    change(copy.retainedPath, "UPDATE clock SET high=200");
    await assert.rejects(inspectRepair(copy), /repair-discrepancy/);
    const retained = await openPrefix(copy.retainedPath, pins);
    try {
      await retained.freeze(await retained.read());
    } finally {
      retained.close();
    }
    assert.deepEqual(await inspectRepair(copy), { ...evidence, high: 200, frozen: true });
    assert.equal(poll.signed(), 2);
    poll.advance(200);
    const closing = await poll.open();
    await poll.finish(closing);
    await poll.stop();
    const afterClose = poll.signed();
    await assert.rejects(inspectRepair(source), /repair-unfinished/);
    assert.equal(poll.signed(), afterClose);
  } finally {
    await poll.stop();
  }
} finally {
  rmSync(folder, { recursive: true, force: true });
}
console.log("Stopped repair evidence binds both signed slots and every witnessed checkpoint.");
