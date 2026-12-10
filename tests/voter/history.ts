/* Cases: Back, Forward, a typed address and a reload. */
import assert from "node:assert/strict";
import { setImmediate } from "node:timers/promises";
import { cedar, maple } from "./fakes.ts";
import {
  asked,
  mark,
  marking,
  received,
  reviewing,
  test,
  unlocking,
  type Case,
} from "./harness.ts";

export const history: readonly Case[] = [
  test("history releases the passkey offer and pending receipt when the voter goes Back", async (t) => {
    for (const screen of ["passkey", "pending"] as const) {
      // Observe the freshly parsed file and the opened credential without keeping either alive.
      const observed: WeakRef<object>[] = [];
      const run = t.open({ linked: cedar.pin, passkeys: true }, (world) => ({
        ...world.ports,
        box: {
          ...world.ports.box,
          async unlock(file, phrase) {
            const access = await world.ports.box.unlock(file, phrase);
            assert(file !== null && typeof file === "object");
            observed.push(new WeakRef(file), new WeakRef(access));
            return access;
          },
        },
      }));
      const voter = run.world.voter();
      if (screen === "pending") {
        run.world.archiveSlow = true;
        await run.world.admit(voter, [0, 0]);
      }
      await run.send({ type: "start" });
      await run.send({ type: "election.confirm" });
      await run.send(unlocking(voter));
      run.on(screen);
      await run.travel(-1);
      const unlock = run.on("unlock");
      const before = run.world.position();
      assert.equal(observed.length, 2);
      // make ui-test exposes V8's collector. Weak references live at least until the next turn.
      if (globalThis.gc) {
        for (let turn = 0; turn < 5; turn++) {
          await setImmediate();
          globalThis.gc();
        }
        assert(
          observed.every((ref) => ref.deref() === undefined),
          screen,
        );
      }
      await run.travel(1);
      assert.equal(run.state(), unlock);
      assert.deepEqual(run.world.position(), before);
      // Old screen actions cannot sign a new status request or save the voter's key.
      const from = run.world.calls.length;
      await run.send({ type: "receipt.fetch" });
      await run.send({ type: "passkey.save" });
      assert.deepEqual(run.world.names(from), []);
      await run.send(unlocking(voter));
      run.on(screen);
      if (screen === "passkey") {
        await run.send({ type: "passkey.save" });
        run.on("mark");
      } else {
        await run.send({ type: "receipt.fetch" });
        assert.equal(run.on("pending").again, true);
        run.world.archiving.clear();
        await run.send({ type: "receipt.fetch" });
        run.on("receipt");
      }
    }
  }),

  test("every screen a voter can return to has its own entry, and its address names the election", async (t) => {
    const run = await t.start();
    assert.deepEqual(run.world.position(), { at: 0, length: 1, linked: null });
    await run.send({ type: "election.find", code: cedar.pin });
    assert.deepEqual(run.world.position(), { at: 1, length: 2, linked: cedar.pin });
    await run.send({ type: "election.confirm" });
    assert.deepEqual(run.world.position(), { at: 2, length: 3, linked: cedar.pin });
    await run.send({ type: "task.choose", task: "verify" });
    assert.deepEqual(run.world.position(), { at: 3, length: 4, linked: null });
    // A failure and a problem are not places: they add nothing.
    await run.send({ type: "result.check", code: "c0de", receipt: null, record: null });
    assert.equal(run.world.position().length, 4);
  }),

  test("Back and Forward move between the screens, and each is shown as it was reached", async (t) => {
    const run = await t.start();
    await run.send({ type: "election.find", code: cedar.pin });
    await run.send({ type: "election.confirm" });
    run.on("unlock");
    await run.travel(-1);
    const open = run.on("open");
    assert.deepEqual(
      { busy: open.busy, to: open.attention.to },
      { busy: false, to: { part: "heading" } },
    );
    await run.travel(-1);
    // The first screen comes back with the code that was used, so the form is open.
    const home = run.on("home");
    assert.deepEqual(
      { code: home.code, codeOpen: home.codeOpen },
      { code: cedar.pin, codeOpen: true },
    );
    await run.travel(1);
    run.on("open");
    await run.travel(1);
    run.on("unlock");
    // The election was fetched once. Coming back to it asks nothing of the service.
    assert.equal(run.world.called("service /election").length, 1);
    assert.equal(
      run.states.some((state) => state.question !== null),
      false,
    );
  }),

  test("Back from the review returns to the ballot with every mark, and asks nothing", async (t) => {
    const { run } = await reviewing(t, {}, [2, 0]);
    await run.travel(-1);
    const ballot = run.on("mark");
    assert.deepEqual(ballot.marks, [2, 0]);
    assert.equal(
      run.states.some((state) => state.question !== null),
      false,
    );
    // The draft was dropped on the way, so Forward does not return to its review.
    await run.travel(1);
    assert.equal(run.on("mark").visit, ballot.visit);
  }),

  test("Back from a marked ballot asks first: staying keeps the ballot, leaving ends it for good", async (t) => {
    const { run } = await marking(t);
    // An empty ballot is left without a question, and can be returned to.
    await run.travel(-1);
    run.on("unlock");
    assert.equal(
      run.states.some((state) => state.question !== null),
      false,
    );
    await run.travel(1);
    run.on("unlock");

    const again = await marking(t);
    await mark(again.run, [0, 1]);
    const ballot = again.run.on("mark");
    const place = again.run.world.position();
    await again.run.travel(-1);
    const asking = again.run.on("mark");
    assert.deepEqual(
      { question: asking.question, busy: asking.busy, visit: asking.visit },
      { question: "leave-ballot", busy: false, visit: ballot.visit },
    );
    // The tab has already moved. Staying moves it back.
    assert.equal(again.run.world.position().at, place.at - 1);
    await again.run.send({ type: "question.stay" });
    assert.deepEqual(again.run.world.position(), place);
    assert.deepEqual(again.run.on("mark").marks, [0, 1]);
    assert.equal(again.run.on("mark").question, null);

    await again.run.travel(-1);
    await again.run.send({ type: "question.proceed" });
    const unlock = again.run.on("unlock");
    assert.equal(unlock.unsaved, null);
    // The key was locked again on the way out, so the ballot cannot be returned to.
    await again.run.travel(1);
    assert.equal(again.run.on("unlock").visit, unlock.visit);
    assert.equal(again.run.world.position().at, place.at - 1);
  }),

  test("a ballot that was handed over for sending cannot be returned to with Back", async (t) => {
    const { run } = await received(t);
    await run.send({ type: "receipt.save" });
    await run.travel(-1);
    // The ballot and the key are gone. The nearest screen that still stands is the election.
    run.on("open");
    assert.equal(run.world.position().linked, cedar.pin);
    assert.equal(
      run.states.slice(-6).some((state) => state.screen === "mark" || state.screen === "unlock"),
      false,
    );
    // The election let go of the receipt, so Forward leads nowhere. The key brings it back.
    const open = run.on("open");
    await run.travel(3);
    assert.equal(run.state(), open);
    assert.equal(run.world.position().at, 0);
  }),

  test("a move made while something is under way is undone, and what was under way goes on", async (t) => {
    const run = await asked(t);
    const voter = run.world.voter();
    const place = run.world.position();
    const hold = run.world.hold("/status");
    const opening = run.session.send(unlocking(voter));
    await hold.reached;
    const busy = run.on("unlock");
    assert.equal(busy.busy, true);
    await run.travel(-1);
    assert.equal(run.state(), busy);
    assert.deepEqual(run.world.position(), place);
    hold.release();
    await run.rest(opening);
    run.on("mark");
    assert.equal(run.world.position().at, place.at + 1);
  }),

  test("a move made while a button's question waits is undone, and the question still waits", async (t) => {
    const { run } = await received(t);
    const place = run.world.position();
    await run.send({ type: "election.leave" });
    const asking = run.on("receipt");
    assert.equal(asking.question, "leave-receipt");
    await run.travel(-1);
    assert.equal(run.state(), asking);
    assert.deepEqual(run.world.position(), place);
    await run.send({ type: "question.stay" });
    assert.equal(run.on("receipt").question, null);
  }),

  test("moving on while being asked about leaving is looked at once the question is answered", async (t) => {
    const { run } = await marking(t);
    await mark(run);
    const place = run.world.position();
    await run.travel(-1);
    assert.equal(run.on("mark").question, "leave-ballot");
    // The voter presses Back once more before answering.
    await run.travel(-1);
    assert.equal(run.on("mark").question, "leave-ballot");
    assert.equal(run.world.position().at, place.at - 2);
    await run.send({ type: "question.stay" });
    assert.deepEqual(run.world.position(), place);
    assert.deepEqual(run.on("mark").marks, [1, 0]);

    // Answered the other way, the voter ends where the second move led.
    await run.travel(-1);
    await run.travel(-1);
    await run.send({ type: "question.proceed" });
    run.on("open");
    assert.equal(run.world.position().at, place.at - 2);
  }),

  test("an address typed with another election in it opens that election, after asking about what is unsaved", async (t) => {
    const run = await t.start();
    await run.visit(cedar.pin);
    run.on("open");
    assert.ok(run.states.some((state) => state.screen === "opening"));
    // Typed without an election, the address leads to the first screen.
    await run.visit(null);
    run.on("home");

    const there = await received(t);
    await there.run.visit(maple.pin);
    const asking = there.run.on("receipt");
    assert.deepEqual(
      { question: asking.question, busy: asking.busy },
      { question: "leave-receipt", busy: false },
    );
    await there.run.send({ type: "question.stay" });
    // The receipt and the address of its election stay together.
    const stayed = there.run.on("receipt");
    assert.deepEqual(
      { question: stayed.question, visit: stayed.visit },
      { question: null, visit: asking.visit },
    );
    assert.equal(there.run.world.position().linked, cedar.pin);
    assert.equal(there.run.world.position().at, there.run.world.position().length - 1);

    await there.run.visit(maple.pin);
    await there.run.send({ type: "question.proceed" });
    assert.equal(there.run.on("open-failed").reason, "mismatch");
  }),

  test("declining a typed address keeps the ballot’s election on reload", async (t) => {
    const { run } = await marking(t);
    await mark(run);
    for (const linked of [maple.pin, null]) {
      await run.visit(linked);
      assert.equal(run.on("mark").question, "leave-ballot");
      const before = run.world.position();
      await run.send({ type: "question.stay" });
      assert.deepEqual(run.on("mark").marks, [1, 0]);
      assert.deepEqual(run.world.position(), { ...before, linked: cedar.pin });
    }
    const next = await t.again(run);
    next.on("open");
    assert.equal(next.world.position().linked, cedar.pin);
  }),

  test("a tab that refuses history changes still takes the voter through, without Back", async (t) => {
    const run = t.open();
    run.world.historyUsable = false;
    await run.send({ type: "start" });
    const [line, ...more] = run.logged();
    assert.equal(line?.kind, "refusal");
    assert.deepEqual(more, []);
    await run.send({ type: "election.find", code: cedar.pin });
    await run.send({ type: "election.confirm" });
    run.on("unlock");
    // The way back that the page offers itself still works, with no entry to go back to.
    await run.send({ type: "election.return" });
    run.on("open");
    await run.send({ type: "election.confirm" });
    await run.send(unlocking(run.world.voter()));
    await mark(run);
    await run.send({ type: "ballot.review" });
    await run.send({ type: "ballot.edit", contest: 0 });
    assert.deepEqual(run.on("mark").marks, [1, 0]);
    await run.send({ type: "ballot.review" });
    await run.send({ type: "ballot.cast" });
    run.on("receipt");
    // The history was asked once, refused, and left alone from then on.
    assert.equal(run.world.calls.filter((call) => call.name.startsWith("history")).length, 1);
    assert.deepEqual(run.logged(), []);
  }),

  test("a page that hears of its own move late shows the same screens", async (t) => {
    const run = await asked(t);
    run.world.tellsLate = true;
    await run.send({ type: "election.return" });
    const open = run.on("open");
    await run.world.settled();
    assert.equal(run.state(), open);
    await run.send({ type: "election.confirm" });
    const voter = run.world.voter();
    await run.send(unlocking(voter));
    await mark(run);
    await run.send({ type: "ballot.review" });
    await run.send({ type: "draft.check" });
    const ballot = run.on("mark");
    assert.equal(ballot.notice, "draft-matched");
    await run.world.settled();
    assert.equal(run.state(), ballot);
  }),

  test("a page that is loaded again opens what its address names and has forgotten the rest", async (t) => {
    const { run, voter } = await marking(t);
    await mark(run);
    const next = await t.again(run);
    // The address still names the election. The key and the marks were only ever in the page.
    const open = next.on("open");
    assert.equal(open.unsaved, null);
    assert.equal(next.world.position().linked, cedar.pin);
    // The entries of the earlier page are not this page's: Back leads to what the address names.
    await next.travel(-1);
    next.on("open");
    await next.send({ type: "election.confirm" });
    await next.send(unlocking(voter));
    assert.deepEqual(next.on("mark").marks, [null, null]);
  }),

  test("a ballot the voter chose to stay with can still be changed from its review", async (t) => {
    const { run } = await reviewing(t);
    // An address is typed with another election in it, and the voter stays with the ballot.
    await run.visit(maple.pin);
    assert.equal(run.on("review").question, "leave-ballot");
    await run.send({ type: "question.stay" });
    assert.equal(run.on("review").question, null);
    await run.send({ type: "ballot.edit", contest: null });
    assert.deepEqual(run.on("mark").marks, [1, 0]);
    await run.send({ type: "ballot.review" });
    run.on("review");
  }),

  test("Back to a ballot that was sent, with no screen left behind it, is undone", async (t) => {
    const { run } = await marking(t);
    await mark(run);
    // The voter stayed with the ballot, so it is the first screen this page can return to.
    await run.visit(maple.pin);
    await run.send({ type: "question.stay" });
    await run.send({ type: "ballot.review" });
    await run.send({ type: "ballot.cast" });
    await run.send({ type: "receipt.save" });
    const receipt = run.on("receipt");
    const before = run.world.position();
    await run.travel(-1);
    assert.equal(run.state(), receipt);
    assert.deepEqual(run.world.position(), before);
  }),

  test("a marked ballot that was left for a result checked earlier is left for good", async (t) => {
    const run = t.open();
    await run.world.admit(run.world.voter(), [0, 0]);
    run.world.publish();
    // The record is a file the voter has, and voting is open.
    const record = run.world.file("record.ndjson", (run.world.record ?? []).join(""));
    run.world.record = null;
    await run.send({ type: "start" });
    await run.send({ type: "election.find", code: cedar.pin });
    await run.send({ type: "task.choose", task: "verify" });
    await run.send({ type: "result.check", code: cedar.pin, receipt: null, record });
    run.on("result");
    await run.send({ type: "task.choose", task: "vote" });
    await run.send({ type: "election.confirm" });
    await run.send(unlocking(run.world.voter()));
    await mark(run);
    assert.equal(run.on("mark").unsaved, "ballot");

    await run.travel(-3);
    assert.equal(run.on("mark").question, "leave-ballot");
    await run.send({ type: "question.proceed" });
    assert.equal(run.on("result").unsaved, null);
    // Nothing is asked when the voter goes on from the result, and Forward does not bring the ballot back.
    await run.travel(3);
    run.on("result");
    await run.send({ type: "task.choose", task: "enroll" });
    assert.equal(run.on("enroll").question, null);
  }),
];
