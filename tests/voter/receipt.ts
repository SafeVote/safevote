/* Cases: the receipt is saved, and what is not saved is guarded. */
import assert from "node:assert/strict";
import { cedar } from "./fakes.ts";
import { asked, received, test, unlocking, type Case } from "./harness.ts";

export const receipt: readonly Case[] = [
  test("saving the receipt hands over the receipt itself, and the screen says under which name", async (t) => {
    const { run, voter } = await received(t);
    const before = run.on("receipt");
    await run.send({ type: "receipt.save" });
    const after = run.on("receipt");
    assert.deepEqual(
      { savedAs: after.savedAs, unsaved: after.unsaved, visit: after.visit, busy: after.busy },
      { savedAs: "receipt-1.saved", unsaved: null, visit: before.visit, busy: false },
    );
    // The file is named after the election and the day the ballot was received, so the host is told both.
    const [held] = run.world.held(voter.voter);
    assert.deepEqual(run.world.handed, [
      {
        file: {
          kind: "receipt",
          election: cedar.title,
          received: before.received,
          content: held?.receipt,
        },
        name: "receipt-1.saved",
      },
    ]);
    // It can be saved again, and the screen names the latest file.
    await run.send({ type: "receipt.save" });
    assert.equal(run.on("receipt").savedAs, "receipt-2.saved");
  }),

  test("a receipt that is not saved is asked about before the voter leaves, whichever way they leave", async (t) => {
    const { run } = await received(t);
    const shown = run.on("receipt");
    const place = run.world.position();
    // The button that finishes, the tabs at the top, and Back.
    for (const leave of [
      () => run.send({ type: "election.leave" }),
      () => run.send({ type: "task.choose", task: "verify" }),
      () => run.send({ type: "task.choose", task: "enroll" }),
      () => run.travel(-1),
    ]) {
      await leave();
      assert.equal(run.on("receipt").question, "leave-receipt");
      await run.send({ type: "question.stay" });
      const stayed = run.on("receipt");
      assert.deepEqual(
        {
          question: stayed.question,
          busy: stayed.busy,
          visit: stayed.visit,
          unsaved: stayed.unsaved,
        },
        { question: null, busy: false, visit: shown.visit, unsaved: "receipt" },
      );
      // Staying also puts the history back where it was.
      assert.deepEqual(run.world.position(), place);
    }
    await run.send({ type: "election.leave" });
    await run.send({ type: "question.proceed" });
    assert.deepEqual(run.on("home").code, "");
  }),

  test("a question that a button raised locks the page, and one that Back raised does not", async (t) => {
    const { run } = await received(t);
    await run.send({ type: "election.leave" });
    assert.deepEqual(
      { question: run.state().question, busy: run.state().busy },
      { question: "leave-receipt", busy: true },
    );
    await run.send({ type: "question.stay" });
    await run.travel(-1);
    assert.deepEqual(
      { question: run.state().question, busy: run.state().busy },
      { question: "leave-receipt", busy: false },
    );
    // Either way nothing but the answer is taken.
    const asking = run.state();
    assert.equal(await run.send({ type: "receipt.save" }), asking);
    assert.equal(await run.send({ type: "election.leave" }), asking);
    await run.send({ type: "question.stay" });
  }),

  test("a saved receipt lets the voter leave without a question", async (t) => {
    const { run } = await received(t);
    await run.send({ type: "receipt.save" });
    await run.send({ type: "election.leave" });
    run.on("home");
    assert.equal(
      run.states.some((state) => state.question !== null),
      false,
    );
  }),

  test("checking later takes the receipt along, and coming back to it does not ask about it again once saved", async (t) => {
    const { run } = await received(t);
    await run.send({ type: "receipt.save" });
    await run.send({ type: "task.choose", task: "verify" });
    const check = run.on("check");
    assert.deepEqual(
      { selected: check.selected, code: check.code },
      { selected: true, code: cedar.pin },
    );
    await run.travel(-1);
    const again = run.on("receipt");
    // The name of the file belonged to the earlier visit. That it was saved is remembered.
    assert.deepEqual(
      { origin: again.origin, step: again.step, savedAs: again.savedAs, unsaved: again.unsaved },
      { origin: "sent", step: 5, savedAs: null, unsaved: null },
    );
  }),

  test("the receipt a returning voter is shown is not asked about, since they may have it already", async (t) => {
    const run = await asked(t);
    const voter = run.world.voter();
    await run.world.admit(voter, [0, 0]);
    await run.send(unlocking(voter));
    assert.equal(run.on("receipt").unsaved, null);
    await run.send({ type: "election.leave" });
    run.on("home");
    assert.equal(
      run.states.some((state) => state.question !== null),
      false,
    );
  }),

  test("a receipt fetched after the close is asked about until it is saved", async (t) => {
    const run = t.open({ linked: cedar.pin });
    const voter = run.world.voter();
    await run.world.admit(voter, [0, 0]);
    run.world.at("closed");
    await run.send({ type: "start" });
    await run.send({ type: "receipt.recover" });
    await run.send(unlocking(voter));
    assert.equal(run.on("receipt").unsaved, "receipt");
    await run.send({ type: "task.choose", task: "verify" });
    assert.equal(run.on("receipt").question, "leave-receipt");
    await run.send({ type: "question.proceed" });
    assert.equal(run.on("check").selected, true);
  }),
];
