/* Cases: the voting key is opened, from its file or from behind a passkey. */
import assert from "node:assert/strict";
import type { ErrorCode } from "../../remote/client/logic/state.ts";
import type { Reply } from "../../remote/client/logic/ports.ts";
import type { Envelope, Receipt } from "../../remote/protocol.ts";
import { cedar, type Voter, type World } from "./fakes.ts";
import { asked, marking, opened, test, unlocking, type Case } from "./harness.ts";

/** The ballot of someone else, with the receipt the service made for it. */
async function other(world: World): Promise<readonly [Envelope, Receipt]> {
  const someone = world.voter();
  await world.admit(someone, [0, 0]);
  const [held] = world.held(someone.voter);
  assert.ok(held);
  return [held.envelope, held.receipt];
}

export const key: readonly Case[] = [
  test("the key is asked for as step 2, and a device without passkeys says nothing of them", async (t) => {
    const run = await asked(t);
    const unlock = run.on("unlock");
    assert.deepEqual(
      {
        step: unlock.step,
        purpose: unlock.purpose,
        passkey: unlock.passkey,
        notice: unlock.notice,
        election: unlock.election,
      },
      { step: 2, purpose: "vote", passkey: "none", notice: null, election: cedar.title },
    );
    // A device without passkeys is not asked whether it holds one.
    assert.deepEqual(run.world.called("vault.has"), []);
  }),

  test("what is missing of the key is reported at its field, and both at once in a list", async (t) => {
    const run = await asked(t);
    const voter = run.world.voter();
    const asked0 = run.world.calls.length;
    await run.send({ type: "key.open", file: null, passphrase: "" });
    const both = run.on("unlock");
    assert.deepEqual(both.problems, [
      { field: "key-file", reason: "key-file" },
      { field: "passphrase", reason: "short-pass" },
    ]);
    assert.deepEqual(both.attention.to, { part: "problems" });
    assert.equal(both.failure, null);
    // Changing one field withdraws its problem and leaves the other.
    await run.send({ type: "field.edit", field: "key-file" });
    assert.deepEqual(run.on("unlock").problems, [{ field: "passphrase", reason: "short-pass" }]);

    await run.send({ type: "key.open", file: voter.picked, passphrase: "" });
    const one = run.on("unlock");
    assert.deepEqual(one.problems, [{ field: "passphrase", reason: "short-pass" }]);
    assert.deepEqual(one.attention.to, { part: "field", field: "passphrase" });
    await run.send({ type: "key.open", file: null, passphrase: voter.passphrase });
    assert.deepEqual(run.on("unlock").problems, [{ field: "key-file", reason: "key-file" }]);
    // Nothing was read and nothing was asked of the service.
    assert.deepEqual(run.world.names(asked0), []);
    assert.equal(run.on("unlock").visit, both.visit);
  }),

  test("a file that is no key file is reported at the file, and a wrong passphrase at the passphrase", async (t) => {
    const run = await asked(t);
    const voter = run.world.voter();
    const notKeys = [
      run.world.file("notes.txt", "not json at all"),
      run.world.file("list.json", JSON.stringify(["sv-key-2", "x"])),
      run.world.file("receipt.json", JSON.stringify({ voter: voter.voter })),
      run.world.file("large.json", JSON.stringify(voter.file), 16385),
      run.world.file("gone.json", null),
    ];
    for (const file of notKeys) {
      await run.send({ type: "key.open", file, passphrase: voter.passphrase });
      const unlock = run.on("unlock");
      assert.deepEqual(unlock.problems, [{ field: "key-file", reason: "key-file" }], file.name);
      assert.deepEqual(unlock.attention.to, { part: "field", field: "key-file" });
    }
    await run.send({ type: "key.open", file: voter.picked, passphrase: "not the passphrase" });
    const wrong = run.on("unlock");
    assert.deepEqual(wrong.problems, [{ field: "passphrase", reason: "bad-key" }]);
    assert.deepEqual(wrong.attention.to, { part: "field", field: "passphrase" });
    // None of it reached the service.
    assert.deepEqual(run.world.called("service /status"), []);
  }),

  test("an opened key asks the service what it holds before the ballot is shown", async (t) => {
    const run = await asked(t);
    const voter = run.world.voter();
    const from = run.world.calls.length;
    await run.send(unlocking(voter));
    const mark = run.on("mark");
    assert.deepEqual(
      { step: mark.step, replaces: mark.replaces, notice: mark.notice, marks: mark.marks },
      { step: 3, replaces: false, notice: null, marks: [null, null] },
    );
    assert.deepEqual(run.world.names(from), [
      "files.text",
      "box.unlock",
      "box.statusRequest",
      "service /status",
      "saved.read",
      "history.push",
      "show mark",
    ]);
    // While the key is checked the progress line says so, and it is gone when the ballot is in view.
    assert.ok(run.states.some((state) => state.progress?.work === "checking-key" && state.busy));
    assert.equal(mark.progress, null);
  }),

  test("what the service answers about a key is believed only if the key signed it and the receipt holds", async (t) => {
    const refusedWith = async (
      arrange: (world: World, voter: Voter) => Promise<Reply | Error> | Reply | Error,
      code: ErrorCode,
      logs = 0,
    ): Promise<void> => {
      const run = await asked(t);
      const voter = run.world.voter();
      run.world.answer("/status", await arrange(run.world, voter));
      await run.send(unlocking(voter));
      const unlock = run.on("unlock");
      assert.deepEqual(unlock.failure, { intent: "key.open", code }, code);
      assert.deepEqual(unlock.attention.to, { part: "failure" });
      assert.deepEqual(unlock.problems, []);
      assert.equal(unlock.busy, false);
      // Neither a ballot nor a receipt was shown on such an answer.
      assert.equal(
        run.states.some((state) => state.screen === "mark" || state.screen === "receipt"),
        false,
      );
      assert.equal(run.logged().length, logs, code);
    };
    // The service refuses, in words the catalogue has.
    await refusedWith((world) => world.refusal(403, "unknown-key"), "unknown-key");
    await refusedWith((world) => world.refusal(403, "status-expired"), "status-expired");
    await refusedWith(
      (world) => world.refusal(403, "invalid-status-proof"),
      "invalid-status-proof",
    );
    await refusedWith((world) => world.refusal(503, "busy"), "busy");
    await refusedWith(() => Error("connection"), "connection");
    // An answer that is neither a ballot with its receipt nor nothing.
    await refusedWith((world) => world.reply(202, { state: "thinking" }), "invalid-status");
    await refusedWith((world) => world.reply(200, "yes"), "invalid-status");
    await refusedWith((world) => world.reply(200, [1, 2]), "invalid-status");
    // The ballot of another voter, with a receipt that is valid for it.
    await refusedWith(async (world) => world.reply(200, await other(world)), "invalid-status");
    // The voter's own key on a ballot it did not sign.
    await refusedWith(async (world, voter) => {
      const [[body, signature], receipt] = await other(world);
      return world.reply(200, [[[voter.voter, body[1], body[2]], signature], receipt]);
    }, "invalid-status");
    // The voter's own ballot with its true receipt, under a signature that is not the key's.
    await refusedWith(async (world, voter) => {
      const receipt = await world.admit(voter, [0, 0]);
      const [held] = world.held(voter.voter);
      assert.ok(held);
      const [body, signature] = held.envelope;
      return world.reply(200, [[body, signature + "0"], receipt]);
    }, "invalid-status");
    // A refusal the catalogue has no words for falls back to the words for a key that did not open.
    await refusedWith((world) => world.refusal(403, "unrecognized-status-error"), "bad-key", 1);
  }),

  test("a receipt that does not belong to the voter's ballot is not shown when the key is opened", async (t) => {
    for (const spoil of ["signature", "tracker", "time", "another"] as const) {
      const run = await asked(t);
      const voter = run.world.voter();
      await run.world.admit(voter, [0, 0]);
      const [held] = run.world.held(voter.voter);
      assert.ok(held);
      const [pin, slot, time, tracker, signature] = held.receipt;
      const receipt =
        spoil === "signature"
          ? [pin, slot, time, tracker, signature + "0"]
          : spoil === "tracker"
            ? [pin, slot, time, "0".repeat(64), signature]
            : spoil === "time"
              ? [pin, slot, String(cedar.stop + 5), tracker, signature]
              : // The true receipt of the ballot of someone else.
                (await other(run.world))[1];
      run.world.answer("/status", run.world.reply(200, [held.envelope, receipt]));
      const from = run.world.calls.length;
      await run.send(unlocking(voter));
      assert.deepEqual(
        run.on("unlock").failure,
        { intent: "key.open", code: "invalid-status" },
        spoil,
      );
      assert.equal(run.world.names(from).includes("show receipt"), false, spoil);
    }
  }),

  test("going back from the key returns to the election and takes the history back with it", async (t) => {
    const run = await asked(t);
    const before = run.world.position();
    await run.send({ type: "election.return" });
    run.on("open");
    assert.equal(run.world.position().at, before.at - 1);
    assert.equal(run.world.position().length, before.length);
    assert.deepEqual(run.world.called("history.go").at(-1)?.detail, -1);
    assert.equal(run.state().busy, false);
  }),

  test("a device with passkeys offers to keep the key once its file has opened, and says when it has", async (t) => {
    const run = await asked(t, { passkeys: true });
    assert.equal(run.on("unlock").passkey, "offered");
    const voter = run.world.voter();
    await run.send(unlocking(voter));
    const offer = run.on("passkey");
    assert.deepEqual(
      { step: offer.step, election: offer.election },
      { step: 2, election: cedar.title },
    );
    assert.equal(run.world.vaulted.size, 0);
    await run.send({ type: "passkey.save" });
    assert.equal(run.on("mark").notice, "passkey-saved");
    assert.deepEqual(run.world.vaulted.get(cedar.pin), {
      file: voter.file,
      passphrase: voter.passphrase,
    });
    assert.ok(run.states.some((state) => state.progress?.work === "waiting-passkey"));
  }),

  test("the offer to keep the key can be declined, and then nothing is kept", async (t) => {
    const run = await asked(t, { passkeys: true });
    await run.send(unlocking(run.world.voter()));
    run.on("passkey");
    await run.send({ type: "passkey.skip" });
    assert.equal(run.on("mark").notice, null);
    assert.equal(run.world.vaulted.size, 0);
    assert.deepEqual(run.world.called("vault.save"), []);
  }),

  test("a passkey that is not made is reported beside its button, and the voter can go on without", async (t) => {
    const run = await asked(t, { passkeys: true });
    await run.send(unlocking(run.world.voter()));
    run.world.vaultFails.save = Error("passkey-cancelled");
    await run.send({ type: "passkey.save" });
    const offer = run.on("passkey");
    assert.deepEqual(offer.failure, { intent: "passkey.save", code: "passkey-cancelled" });
    assert.deepEqual(offer.attention.to, { part: "failure" });
    await run.send({ type: "passkey.skip" });
    run.on("mark");
  }),

  test("a kept key opens with its passkey, and the voter is not offered to keep it again", async (t) => {
    const run = await opened(t, { passkeys: true });
    const voter = run.world.voter();
    run.world.vaulted.set(cedar.pin, { file: voter.file, passphrase: voter.passphrase });
    await run.send({ type: "election.confirm" });
    assert.equal(run.on("unlock").passkey, "saved");
    const from = run.world.calls.length;
    await run.send({ type: "passkey.use" });
    run.on("mark");
    assert.deepEqual(
      run.world.names(from).filter((name) => name.startsWith("vault") || name.startsWith("show")),
      ["vault.unlock", "show mark"],
    );
    // The status of the key was asked for as with a key file.
    assert.equal(run.world.names(from).includes("service /status"), true);
  }),

  test("with a kept key the key file still opens, and no second copy is offered", async (t) => {
    const run = await opened(t, { passkeys: true });
    const voter = run.world.voter();
    run.world.vaulted.set(cedar.pin, { file: voter.file, passphrase: voter.passphrase });
    await run.send({ type: "election.confirm" });
    await run.send(unlocking(voter));
    run.on("mark");
    assert.equal(
      run.states.some((state) => state.screen === "passkey"),
      false,
    );
  }),

  test("each way a passkey can fail has its words, and any other is written down", async (t) => {
    const codes: readonly ErrorCode[] = [
      "passkey-cancelled",
      "passkey-missing",
      "passkey-mismatch",
      "passkey-unsupported",
      "passkey-unavailable",
    ];
    for (const code of codes) {
      const run = await opened(t, { passkeys: true });
      const voter = run.world.voter();
      run.world.vaulted.set(cedar.pin, { file: voter.file, passphrase: voter.passphrase });
      await run.send({ type: "election.confirm" });
      run.world.vaultFails.unlock = Error(code);
      await run.send({ type: "passkey.use" });
      assert.deepEqual(run.on("unlock").failure, { intent: "passkey.use", code });
      assert.deepEqual(run.logged(), []);
      // The key file is still a way in.
      await run.send(unlocking(voter));
      run.on("mark");
    }
    const run = await opened(t, { passkeys: true });
    const voter = run.world.voter();
    run.world.vaulted.set(cedar.pin, { file: voter.file, passphrase: voter.passphrase });
    await run.send({ type: "election.confirm" });
    run.world.vaultFails.unlock = Error("the authenticator fell off the desk");
    await run.send({ type: "passkey.use" });
    assert.deepEqual(run.on("unlock").failure, {
      intent: "passkey.use",
      code: "passkey-unavailable",
    });
    assert.equal(run.logged()[0]?.kind, "defect");
  }),

  test("removing a kept key asks first, and nothing is removed or announced until the voter agrees", async (t) => {
    const run = await opened(t, { passkeys: true });
    const voter = run.world.voter();
    run.world.vaulted.set(cedar.pin, { file: voter.file, passphrase: voter.passphrase });
    await run.send({ type: "election.confirm" });
    await run.send({ type: "passkey.forget" });
    const asking = run.on("unlock");
    assert.deepEqual(
      { question: asking.question, busy: asking.busy, progress: asking.progress },
      { question: "remove-saved-key", busy: true, progress: null },
    );
    // While the question waits, nothing else is taken.
    assert.equal(await run.send(unlocking(voter)), asking);
    assert.equal(await run.send({ type: "task.choose", task: "verify" }), asking);
    await run.send({ type: "question.stay" });
    const stayed = run.on("unlock");
    assert.deepEqual(
      {
        question: stayed.question,
        busy: stayed.busy,
        passkey: stayed.passkey,
        visit: stayed.visit,
      },
      { question: null, busy: false, passkey: "saved", visit: asking.visit },
    );
    assert.deepEqual(run.world.called("vault.forget"), []);
    assert.equal(
      run.states.some((state) => state.progress?.work === "removing-saved-key"),
      false,
    );

    await run.send({ type: "passkey.forget" });
    await run.send({ type: "question.proceed" });
    const removed = run.on("unlock");
    assert.deepEqual(
      { notice: removed.notice, passkey: removed.passkey, question: removed.question },
      { notice: "saved-key-removed", passkey: "offered", question: null },
    );
    assert.equal(run.world.vaulted.size, 0);
    assert.ok(run.states.some((state) => state.progress?.work === "removing-saved-key"));
    // An answer with no question to answer changes nothing.
    assert.equal(await run.send({ type: "question.proceed" }), removed);
    assert.equal(await run.send({ type: "question.stay" }), removed);
  }),

  test("a kept key that cannot be removed is reported, and it stays", async (t) => {
    const run = await opened(t, { passkeys: true });
    const voter = run.world.voter();
    run.world.vaulted.set(cedar.pin, { file: voter.file, passphrase: voter.passphrase });
    await run.send({ type: "election.confirm" });
    run.world.vaultFails.forget = Error("database is locked");
    await run.send({ type: "passkey.forget" });
    await run.send({ type: "question.proceed" });
    const unlock = run.on("unlock");
    assert.deepEqual(unlock.failure, { intent: "passkey.forget", code: "passkey-unavailable" });
    assert.equal(unlock.passkey, "saved");
    assert.equal(run.logged()[0]?.kind, "defect");
  }),

  test("a device that cannot say whether it keeps a key says so, and the key file still opens", async (t) => {
    const run = await opened(t, { passkeys: true });
    run.world.vaultFails.has = Error("passkey-unavailable");
    await run.send({ type: "election.confirm" });
    const unlock = run.on("unlock");
    assert.deepEqual(
      { notice: unlock.notice, passkey: unlock.passkey },
      { notice: "saved-key-unchecked", passkey: "offered" },
    );
    assert.equal(run.logged()[0]?.kind, "refusal");
    // What only a kept key offers is not offered.
    assert.equal(await run.send({ type: "passkey.use" }), unlock);
    assert.equal(await run.send({ type: "passkey.forget" }), unlock);
    delete run.world.vaultFails.has;
    await run.send(unlocking(run.world.voter()));
    run.on("passkey");
  }),

  test("after the close the key fetches a receipt, and the offer to keep it stands outside the steps", async (t) => {
    const run = t.open({ linked: cedar.pin, passkeys: true });
    run.world.at("closed");
    await run.send({ type: "start" });
    await run.send({ type: "receipt.recover" });
    const unlock = run.on("unlock");
    // The screen that asks for the key says nothing of passkeys here.
    assert.deepEqual(
      { passkey: unlock.passkey, step: unlock.step, purpose: unlock.purpose },
      { passkey: "none", step: null, purpose: "receipt" },
    );
    await run.send(unlocking(run.world.voter()));
    assert.equal(run.on("passkey").step, null);
    await run.send({ type: "passkey.skip" });
    run.on("no-ballot");
  }),

  test("a key that has a ballot waiting to be sent is not offered a passkey first", async (t) => {
    const { run, voter } = await marking(t, { passkeys: false });
    await run.send({ type: "ballot.mark", contest: 0, choice: 0 });
    await run.send({ type: "ballot.mark", contest: 1, choice: 0 });
    await run.send({ type: "ballot.review" });
    run.world.reachable = false;
    await run.send({ type: "ballot.cast" });
    run.on("saved");
    // The page is loaded again on a device that has passkeys.
    run.world.reachable = true;
    run.world.passkeys = true;
    const next = await t.again(run);
    await next.send({ type: "election.confirm" });
    assert.equal(next.on("unlock").passkey, "offered");
    await next.send(unlocking(voter));
    assert.equal(next.on("saved").cause.code, "saved");
    assert.equal(
      next.states.some((state) => state.screen === "passkey"),
      false,
    );
  }),
];
