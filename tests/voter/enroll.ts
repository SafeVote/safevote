/* Cases: a new voting key is made and its two files are saved. */
import assert from "node:assert/strict";
import { secrets } from "./fakes.ts";
import { test, type Bench, type Case, type Run } from "./harness.ts";

/** A passphrase a voter might choose. It is planted, so that it is missed nowhere it should not be. */
const chosen = `${secrets.passphrase}-of-a-new-key`;

async function enrolling(bench: Bench, passkeys = false): Promise<Run> {
  const run = await bench.start({ passkeys });
  await run.send({ type: "task.choose", task: "enroll" });
  run.on("enroll");
  return run;
}
/** The new key exists, and its two files are still to be saved. */
async function made(bench: Bench, passkeys = false): Promise<Run> {
  const run = await enrolling(bench, passkeys);
  await run.send({ type: "key.create", passphrase: chosen, repeat: chosen });
  run.on("backup");
  return run;
}

export const enroll: readonly Case[] = [
  test("a passphrase that is too short or typed differently is reported at its field, and no key is made", async (t) => {
    const run = await enrolling(t);
    await run.send({ type: "key.create", passphrase: "short", repeat: "another" });
    const both = run.on("enroll");
    assert.deepEqual(both.problems, [
      { field: "new-passphrase", reason: "passphrase-too-short" },
      { field: "repeat-passphrase", reason: "different-passphrases" },
    ]);
    assert.deepEqual(both.attention.to, { part: "problems" });

    await run.send({ type: "key.create", passphrase: "elevenchars", repeat: "elevenchars" });
    const short = run.on("enroll");
    assert.deepEqual(short.problems, [{ field: "new-passphrase", reason: "passphrase-too-short" }]);
    assert.deepEqual(short.attention.to, { part: "field", field: "new-passphrase" });

    await run.send({ type: "key.create", passphrase: chosen, repeat: chosen + " " });
    const differ = run.on("enroll");
    assert.deepEqual(differ.problems, [
      { field: "repeat-passphrase", reason: "different-passphrases" },
    ]);
    assert.deepEqual(differ.attention.to, { part: "field", field: "repeat-passphrase" });
    await run.send({ type: "field.edit", field: "repeat-passphrase" });
    assert.deepEqual(run.on("enroll").problems, []);

    assert.deepEqual(run.world.called("box.register"), []);
    assert.equal(differ.visit, both.visit);
  }),

  test("a new key shows its public half, and leaving would lose it until both files are saved", async (t) => {
    const run = await made(t);
    const backup = run.on("backup");
    assert.deepEqual(
      {
        keySavedAs: backup.keySavedAs,
        publicKeySavedAs: backup.publicKeySavedAs,
        unsaved: backup.unsaved,
        passkeyLater: backup.passkeyLater,
        task: backup.task,
        busy: backup.busy,
      },
      {
        keySavedAs: null,
        publicKeySavedAs: null,
        unsaved: "files",
        passkeyLater: false,
        task: "enroll",
        busy: false,
      },
    );
    assert.match(backup.publicKey, /^voter-key-/);
    assert.ok(run.states.some((state) => state.progress?.work === "creating-key"));

    await run.send({ type: "key.save", part: "key" });
    const one = run.on("backup");
    assert.deepEqual(
      { keySavedAs: one.keySavedAs, publicKeySavedAs: one.publicKeySavedAs, unsaved: one.unsaved },
      { keySavedAs: "key-1.saved", publicKeySavedAs: null, unsaved: "files" },
    );
    await run.send({ type: "key.save", part: "public-key" });
    const two = run.on("backup");
    assert.deepEqual(
      { keySavedAs: two.keySavedAs, publicKeySavedAs: two.publicKeySavedAs, unsaved: two.unsaved },
      { keySavedAs: "key-1.saved", publicKeySavedAs: "public-key-2.saved", unsaved: null },
    );
    assert.equal(two.visit, backup.visit);
    // The key file goes to the voter whole. The other file is the public half alone.
    const [keyFile, publicFile] = run.world.handed;
    assert.equal(keyFile?.file.kind, "key");
    assert.ok(JSON.stringify(keyFile?.file.content).includes(secrets.key));
    assert.deepEqual(publicFile?.file, { kind: "public-key", content: backup.publicKey });
  }),

  test("a device with passkeys says that the new key can be kept behind one later", async (t) => {
    const run = await made(t, true);
    assert.equal(run.on("backup").passkeyLater, true);
  }),

  test("the files of a new key are asked about before the voter leaves, until both are saved", async (t) => {
    const run = await made(t);
    const shown = run.on("backup");
    await run.send({ type: "key.save", part: "key" });
    for (const leave of [
      () => run.send({ type: "task.choose", task: "vote" }),
      () => run.travel(-1),
    ]) {
      await leave();
      assert.equal(run.on("backup").question, "leave-files");
      await run.send({ type: "question.stay" });
      assert.deepEqual(
        { question: run.on("backup").question, visit: run.on("backup").visit },
        { question: null, visit: shown.visit },
      );
    }
    await run.send({ type: "key.save", part: "public-key" });
    await run.send({ type: "task.choose", task: "vote" });
    run.on("home");
  }),

  test("a new key that was left behind is gone: Back and Forward lead to the empty form", async (t) => {
    const run = await made(t);
    await run.travel(-1);
    await run.send({ type: "question.proceed" });
    run.on("enroll");
    await run.travel(1);
    // The entry that showed the key shows the form, since the key exists nowhere any more.
    run.on("enroll");
    assert.equal(run.state().unsaved, null);
  }),

  test("a key that cannot be made is reported, and the form stays", async (t) => {
    const run = await enrolling(t);
    run.world.boxFails.register = Error("no randomness to be had");
    await run.send({ type: "key.create", passphrase: chosen, repeat: chosen });
    assert.deepEqual(run.on("enroll").failure, { intent: "key.create", code: "fallback" });
    assert.equal(run.logged()[0]?.kind, "defect");
  }),
];
