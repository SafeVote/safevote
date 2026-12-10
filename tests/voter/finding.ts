/* Cases: the page opens, and the voter finds the election. */
import assert from "node:assert/strict";
import { cedar, maple } from "./fakes.ts";
import { opened, test, type Case } from "./harness.ts";

/** A code as a notice prints it: in groups of four, in capitals. */
const printed = (code: string): string => (code.match(/.{4}/g) ?? []).join(" ").toUpperCase();

export const finding: readonly Case[] = [
  test("before the page has opened the first screen is locked, and nothing is asked of it", async (t) => {
    const run = t.open();
    const first = run.on("home");
    assert.equal(first.visit, 0);
    assert.equal(first.busy, true);
    assert.equal(await run.send({ type: "election.find", code: cedar.pin }), first);
    assert.equal(await run.send({ type: "task.choose", task: "verify" }), first);
    assert.equal(await run.send({ type: "history.moved" }), first);
    assert.deepEqual(run.world.calls, []);
    assert.deepEqual(run.states, []);
  }),

  test("the page opens on the first screen, with the heading in attention and nothing locked", async (t) => {
    const run = await t.start();
    const home = run.on("home");
    assert.deepEqual(
      { visit: home.visit, busy: home.busy, code: home.code, codeOpen: home.codeOpen },
      { visit: 1, busy: false, code: "", codeOpen: false },
    );
    assert.deepEqual(home.attention, { turn: 1, to: { part: "heading" } });
    assert.equal(home.offline, false);
    // The page opens once.
    assert.equal(await run.send({ type: "start" }), home);
  }),

  test("the organizer is shown only when the service names a site a voter can safely be sent to", async (t) => {
    const named = async (organizer: unknown): Promise<unknown> => {
      const run = t.open();
      run.world.organizer = organizer;
      await run.send({ type: "start" });
      return run.state().organizer;
    };
    assert.deepEqual(await named("https://organizer.example/elections"), {
      site: "https://organizer.example/elections",
      registration: "https://organizer.example/register",
    });
    assert.deepEqual(await named("http://127.0.0.1:8080/"), {
      site: "http://127.0.0.1:8080/",
      registration: "http://127.0.0.1:8080/register",
    });
    assert.notEqual(await named("http://localhost:8080"), null);
    assert.notEqual(await named("http://[::1]:8080"), null);
    // A plain address elsewhere, a name with a password in it, a script and no address at all.
    assert.equal(await named("http://organizer.example/"), null);
    assert.equal(await named("https://someone:secret@organizer.example/"), null);
    assert.equal(await named("javascript:alert(1)"), null);
    assert.equal(await named("organizer"), null);
    assert.equal(await named(7), null);
    assert.equal(await named(undefined), null);
  }),

  test("a service that cannot be reached for its organizer leaves the first screen as it is", async (t) => {
    const run = t.open();
    run.world.reachable = false;
    await run.send({ type: "start" });
    assert.equal(run.on("home").organizer, null);
    assert.equal(run.state().failure, null);
  }),

  test("a link opens its election once the election has been checked against the code", async (t) => {
    const run = t.open({ linked: cedar.pin });
    const first = run.on("opening");
    assert.deepEqual(first.progress, { work: "checking-link" });
    await run.send({ type: "start" });
    const open = run.on("open");
    assert.deepEqual(
      { election: open.election, code: open.code, closes: open.closes, step: open.step },
      { election: cedar.title, code: cedar.pin, closes: cedar.stop, step: 1 },
    );
    assert.equal(open.busy, false);
    // The election is asked for, held against the code, and only then shown.
    const order = run.world.names().filter((name) => name !== "service /directory");
    assert.deepEqual(order, [
      "history.replace",
      "show opening",
      "service /election",
      "box.election",
      "show open",
    ]);
    assert.deepEqual(run.world.called("box.election")[0]?.detail, cedar.pin);
  }),

  test("a link written in capitals opens the same election", async (t) => {
    const run = await t.start({ linked: cedar.pin.toUpperCase() });
    assert.equal(run.on("open").code, cedar.pin);
  }),

  test("a link that is no code opens the first screen", async (t) => {
    const run = await t.start({ linked: "c0de" });
    run.on("home");
    assert.deepEqual(run.world.called("service /election"), []);
  }),

  test("a link for another election says so and offers no second try", async (t) => {
    const run = await t.start({ linked: maple.pin });
    const failed = run.on("open-failed");
    assert.equal(failed.reason, "mismatch");
    assert.equal(failed.busy, false);
    // The same link gives the same answer, so asking again is not offered.
    const asked = run.world.calls.length;
    assert.equal(await run.send({ type: "election.reload" }), failed);
    assert.equal(run.world.calls.length, asked);
    // The code can be typed instead, and the form opens with the code of the link in it.
    await run.send({ type: "code.enter" });
    const home = run.on("home");
    assert.deepEqual(
      { code: home.code, codeOpen: home.codeOpen },
      { code: maple.pin, codeOpen: true },
    );
  }),

  test("a service that sends another election under the code of the link is not believed", async (t) => {
    const run = t.open({ linked: cedar.pin });
    run.world.election = maple;
    // The service names the code that was asked for and sends an election that does not fit it.
    run.world.answer("/election", (): ReturnType<typeof run.world.reply> =>
      run.world.reply(200, [cedar.pin, ["fake-config", maple.pin, maple.title, [], 1, 2]]),
    );
    await run.send({ type: "start" });
    assert.equal(run.on("open-failed").reason, "mismatch");
    assert.equal(
      run.states.some((state) => state.screen === "open"),
      false,
    );
  }),

  test("a link that finds no service offers to try again, and the second try opens the election", async (t) => {
    const run = t.open({ linked: cedar.pin });
    run.world.reachable = false;
    await run.send({ type: "start" });
    assert.equal(run.on("open-failed").reason, "connection");
    run.world.reachable = true;
    const tried = run.send({ type: "election.reload" });
    await tried;
    run.on("open");
    // While it tries, the screen that says so is in view.
    const during = run.states.findLast((state) => state.screen === "opening");
    assert.deepEqual(during?.progress, { work: "checking-link" });
  }),

  test("a link that fails for a cause nobody expected says so and writes the cause down", async (t) => {
    const run = t.open({ linked: cedar.pin });
    run.world.answer("/election", run.world.refusal(500, "exploded"));
    await run.send({ type: "start" });
    assert.equal(run.on("open-failed").reason, "other");
    const [line] = run.logged();
    assert.equal(line?.kind, "defect");
    await run.send({ type: "election.reload" });
    run.on("open");
  }),

  test("a code that is not a code is reported at its field before anything is asked", async (t) => {
    const run = await t.start();
    const asked = run.world.calls.length;
    await run.send({ type: "election.find", code: "not a code" });
    const home = run.on("home");
    assert.deepEqual(home.problems, [{ field: "code", reason: "bad-code" }]);
    assert.deepEqual(home.attention.to, { part: "field", field: "code" });
    assert.equal(home.failure, null);
    assert.deepEqual(run.world.names(asked), []);
    // The problem is withdrawn when the voter changes the field, and by nothing else.
    await run.send({ type: "field.edit", field: "passphrase" });
    assert.equal(run.on("home").problems.length, 1);
    await run.send({ type: "field.edit", field: "code" });
    assert.deepEqual(run.on("home").problems, []);
  }),

  test("a code is taken as it is printed, typed or pasted with its link", async (t) => {
    for (const written of [
      printed(cedar.pin),
      `  ${cedar.pin}\n`,
      `https://vote.example/#pin=${cedar.pin}`,
    ]) {
      const run = await t.start();
      await run.send({ type: "election.find", code: written });
      assert.equal(run.on("open").code, cedar.pin);
    }
  }),

  test("a code for another election is reported at its field, with the code kept in the form", async (t) => {
    const run = await t.start();
    await run.send({ type: "election.find", code: printed(maple.pin) });
    const home = run.on("home");
    assert.deepEqual(home.problems, [{ field: "code", reason: "election-pin-mismatch" }]);
    assert.deepEqual(home.attention.to, { part: "field", field: "code" });
    assert.deepEqual(
      { code: home.code, codeOpen: home.codeOpen },
      { code: maple.pin, codeOpen: true },
    );
    assert.equal(home.visit, 1);
  }),

  test("a service that cannot be reached is reported beside the button that asked", async (t) => {
    const run = await t.start();
    run.world.reachable = false;
    await run.send({ type: "election.find", code: cedar.pin });
    const home = run.on("home");
    assert.deepEqual(home.failure, { intent: "election.find", code: "connection" });
    assert.deepEqual(home.attention.to, { part: "failure" });
    assert.deepEqual(home.problems, []);
    // The next try withdraws the failure.
    run.world.reachable = true;
    await run.send({ type: "election.find", code: cedar.pin });
    assert.equal(run.on("open").failure, null);
  }),

  test("an answer nobody expected is reported as a code that does not fit, and written down", async (t) => {
    const run = await t.start();
    run.world.answer("/election", run.world.refusal(500, "exploded"));
    await run.send({ type: "election.find", code: cedar.pin });
    assert.deepEqual(run.on("home").failure, {
      intent: "election.find",
      code: "election-pin-mismatch",
    });
    assert.equal(run.logged()[0]?.kind, "defect");
  }),

  test("a code file fills the form, and a file that holds no code is reported at the field", async (t) => {
    const run = await t.start();
    const good = run.world.file("code.txt", printed(cedar.pin) + "\n");
    await run.send({ type: "code.import", file: good });
    const filled = run.on("home");
    assert.deepEqual(
      { code: filled.code, codeOpen: filled.codeOpen, problems: filled.problems },
      { code: cedar.pin, codeOpen: true, problems: [] },
    );
    // The form is filled, and the voter still presses the button.
    assert.deepEqual(run.world.called("service /election"), []);

    for (const bad of [
      run.world.file("notes.txt", "see you on Friday"),
      run.world.file("long.txt", cedar.pin, 513),
    ]) {
      await run.send({ type: "code.import", file: bad });
      const home = run.on("home");
      assert.deepEqual(home.problems, [{ field: "code", reason: "bad-code" }]);
      assert.deepEqual(home.attention.to, { part: "field", field: "code" });
    }
    // A file that is too long is not read at all.
    assert.equal(run.world.called("files.text").length, 2);
  }),

  test("a code file that can no longer be read is reported as a failure and written down", async (t) => {
    const run = await t.start();
    await run.send({ type: "code.import", file: run.world.file("gone.txt", null) });
    assert.deepEqual(run.on("home").failure, { intent: "code.import", code: "bad-code" });
    assert.equal(run.logged()[0]?.kind, "defect");
  }),

  test("before voting opens the election says when it will, and asking again says it is still early", async (t) => {
    const run = t.open({ linked: cedar.pin });
    run.world.at("early");
    await run.send({ type: "start" });
    const early = run.on("early");
    assert.deepEqual(
      { opens: early.opens, closes: early.closes, notice: early.notice, step: early.step },
      { opens: cedar.start, closes: cedar.stop, notice: null, step: null },
    );
    // Nothing of voting is offered yet.
    assert.equal(await run.send({ type: "election.confirm" }), early);
    await run.send({ type: "election.reload" });
    assert.equal(run.on("early").notice, "still-early");
    assert.equal(run.on("early").visit, early.visit + 1);
    run.world.at("open");
    await run.send({ type: "election.reload" });
    assert.equal(run.on("open").notice, null);
  }),

  test("the clock of the service decides whether voting is open, not the clock of the device", async (t) => {
    const run = t.open({ linked: cedar.pin });
    // The device believes that voting closed long ago. The service knows that it is open.
    run.world.at("closed");
    run.world.ahead = (cedar.start + 60) * 1000 - run.world.now;
    await run.send({ type: "start" });
    run.on("open");

    const late = t.open({ linked: cedar.pin });
    late.world.at("open");
    late.world.ahead = (cedar.stop + 60) * 1000 - late.world.now;
    await late.send({ type: "start" });
    assert.equal(late.on("closed").closes, cedar.stop);

    // A service that does not say what time it is leaves the device's clock to decide.
    const undated = t.open({ linked: cedar.pin });
    undated.world.at("early");
    undated.world.dated = false;
    await undated.send({ type: "start" });
    undated.on("early");
  }),

  test("after the close the election offers the result and the receipt, and no ballot", async (t) => {
    const run = t.open({ linked: cedar.pin });
    run.world.at("closed");
    await run.send({ type: "start" });
    const closed = run.on("closed");
    assert.deepEqual(
      { closes: closed.closes, notice: closed.notice, step: closed.step },
      { closes: cedar.stop, notice: null, step: null },
    );
    assert.equal(await run.send({ type: "election.confirm" }), closed);
    await run.send({ type: "receipt.recover" });
    const unlock = run.on("unlock");
    assert.deepEqual(
      { purpose: unlock.purpose, step: unlock.step, passkey: unlock.passkey },
      { purpose: "receipt", step: null, passkey: "none" },
    );
  }),

  test("leaving an election forgets it, so the next visit starts with an empty form", async (t) => {
    const run = await opened(t);
    await run.send({ type: "election.leave" });
    const home = run.on("home");
    assert.deepEqual({ code: home.code, codeOpen: home.codeOpen }, { code: "", codeOpen: false });
    await run.send({ type: "task.choose", task: "verify" });
    assert.equal(run.on("check").code, "");
    await run.send({ type: "task.choose", task: "vote" });
    run.on("home");
  }),

  test("while an election is in hand, choosing to vote returns to it without asking the service again", async (t) => {
    const run = await opened(t);
    await run.send({ type: "task.choose", task: "enroll" });
    run.on("enroll");
    const asked = run.world.called("service /election").length;
    await run.send({ type: "task.choose", task: "vote" });
    run.on("open");
    assert.equal(run.world.called("service /election").length, asked);
    // The check starts with the code of that election.
    await run.send({ type: "task.choose", task: "verify" });
    assert.equal(run.on("check").code, cedar.pin);
  }),
];
