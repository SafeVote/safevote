/* Cases: the record is checked, with a receipt or without, from the service or from disk. */
import assert from "node:assert/strict";
import type { Tally } from "../../remote/client/logic/state.ts";
import type { Receipt } from "../../remote/protocol.ts";
import type { Picked } from "../../ui/session.ts";
import { cedar, maple, type World } from "./fakes.ts";
import { received, test, type Bench, type Case, type Run } from "./harness.ts";

/** Three voters. The first of them sent a second ballot, which replaced the first. */
async function voted(world: World): Promise<readonly [Receipt, Receipt, Receipt, Receipt]> {
  const [first, second, third] = [world.voter(), world.voter(), world.voter()];
  return [
    await world.admit(first, [0, 0]),
    await world.admit(second, [1, 0]),
    await world.admit(third, [2, 1]),
    await world.admit(first, [1, 1]),
  ];
}
/** What those ballots add up to. */
const totals: readonly Tally[] = [
  {
    name: "Representative",
    choices: ["River Chen", "Alex Taylor", "Morgan Reed", "Leave blank"],
    votes: [0, 2, 1, 0],
  },
  { name: "Library improvement measure", choices: ["Yes", "No", "Leave blank"], votes: [1, 2, 0] },
];
function close(world: World): void {
  world.at("closed");
  world.publish();
}
/** The form that checks the count, with the election voted in and its record published. */
async function checking(bench: Bench): Promise<{
  readonly run: Run;
  readonly receipts: readonly [Receipt, Receipt, Receipt, Receipt];
}> {
  const run = bench.open();
  const receipts = await voted(run.world);
  close(run.world);
  await run.send({ type: "start" });
  await run.send({ type: "task.choose", task: "verify" });
  run.on("check");
  return { run, receipts };
}
const check = (
  run: Run,
  files: { readonly receipt?: Picked; readonly record?: Picked } = {},
  code: string = cedar.pin,
): Promise<unknown> =>
  run.send({
    type: "result.check",
    code,
    receipt: files.receipt ?? null,
    record: files.record ?? null,
  });
const receiptFile = (world: World, receipt: Receipt): Picked =>
  world.file("receipt.json", JSON.stringify(receipt));

export const count: readonly Case[] = [
  test("the form that checks the count starts empty and belongs to no step of voting", async (t) => {
    const run = await t.start();
    await run.send({ type: "task.choose", task: "verify" });
    const form = run.on("check");
    assert.deepEqual(
      {
        offline: form.offline,
        code: form.code,
        selected: form.selected,
        step: form.step,
        task: form.task,
      },
      { offline: false, code: "", selected: false, step: null, task: "verify" },
    );
  }),

  test("what the form to check the count lacks is reported at its field before the record is fetched", async (t) => {
    const { run, receipts } = await checking(t);
    const from = run.world.calls.length;
    await check(run, {}, "c0de");
    const form = run.on("check");
    assert.deepEqual(form.problems, [{ field: "code", reason: "bad-code" }]);
    assert.deepEqual(form.attention.to, { part: "field", field: "code" });
    // What was typed stays in the form.
    assert.equal(form.code, "c0de");

    for (const file of [
      run.world.file("notes.txt", "my receipt"),
      run.world.file("four.json", JSON.stringify(receipts[0].slice(0, 4))),
      run.world.file("large.json", JSON.stringify(receipts[0]), 16385),
      run.world.file("gone.json", null),
    ]) {
      await check(run, { receipt: file });
      const shown = run.on("check");
      assert.deepEqual(
        shown.problems,
        [{ field: "receipt-file", reason: "receipt-file" }],
        file.name,
      );
      assert.deepEqual(shown.attention.to, { part: "field", field: "receipt-file" });
    }
    assert.deepEqual(
      run.world.names(from).filter((name) => name.startsWith("service")),
      [],
    );
    await run.send({ type: "field.edit", field: "receipt-file" });
    assert.deepEqual(run.on("check").problems, []);
  }),

  test("a record that is not published says when voting closes, or that it has closed", async (t) => {
    const before = await t.start();
    await before.send({ type: "task.choose", task: "verify" });
    await check(before);
    const waiting = before.on("check");
    assert.deepEqual(waiting.failure, {
      intent: "result.check",
      code: "result-before-close",
      closes: cedar.stop,
    });
    assert.deepEqual(waiting.attention.to, { part: "failure" });
    // To say so, the election was fetched and held against the code.
    assert.deepEqual(before.world.names().slice(-3), [
      "service /record",
      "service /election",
      "box.election",
    ]);

    const after = t.open();
    after.world.at("closed");
    await after.send({ type: "start" });
    await after.send({ type: "task.choose", task: "verify" });
    await check(after);
    assert.deepEqual(after.on("check").failure, {
      intent: "result.check",
      code: "result-after-close",
      closes: cedar.stop,
    });
  }),

  test("without a record, a code for another election is reported at the code", async (t) => {
    const run = await t.start();
    await run.send({ type: "task.choose", task: "verify" });
    await check(run, {}, maple.pin);
    const form = run.on("check");
    assert.deepEqual(form.problems, [{ field: "code", reason: "election-pin-mismatch" }]);
    assert.equal(form.failure, null);
  }),

  test("a record that cannot be fetched, and an election that cannot be asked about, are told apart", async (t) => {
    const run = await t.start();
    await run.send({ type: "task.choose", task: "verify" });
    run.world.reachable = false;
    await check(run);
    assert.deepEqual(run.on("check").failure, { intent: "result.check", code: "connection" });
    // The service answers that it has no record, and then nothing more.
    run.world.reachable = true;
    run.world.answer("/election", Error("connection"));
    await check(run);
    assert.deepEqual(run.on("check").failure, { intent: "result.check", code: "unavailable" });
  }),

  test("the whole record is counted, and the election in it checked, before a total is shown", async (t) => {
    const { run } = await checking(t);
    const from = run.world.calls.length;
    await check(run);
    const result = run.on("result");
    assert.deepEqual(run.world.names(from), [
      "service /record",
      "count.recount",
      "count.recount done",
      "box.election",
      "history.push",
      "show result",
    ]);
    assert.deepEqual(
      {
        outcome: result.outcome,
        saveReceipt: result.saveReceipt,
        election: result.election,
        voters: result.voters,
        ballots: result.ballots,
        contests: result.contests,
        record: result.record,
        step: result.step,
        busy: result.busy,
      },
      {
        outcome: "not-requested",
        saveReceipt: false,
        election: cedar.title,
        voters: 3,
        ballots: 4,
        contests: totals,
        record: "/record",
        step: null,
        busy: false,
      },
    );
    assert.match(result.closing, /^[0-9a-f]{64}$/);
    assert.ok(run.states.some((state) => state.progress?.work === "checking-record"));
  }),

  test("a receipt is traced through the record: counted, or replaced by a later ballot", async (t) => {
    const { run, receipts } = await checking(t);
    await check(run, { receipt: receiptFile(run.world, receipts[1]) });
    assert.equal(run.on("result").outcome, "counted");
    await run.send({ type: "result.another" });
    await check(run, { receipt: receiptFile(run.world, receipts[0]) });
    const replaced = run.on("result");
    assert.deepEqual(
      { outcome: replaced.outcome, saveReceipt: replaced.saveReceipt },
      { outcome: "superseded", saveReceipt: false },
    );
    await run.send({ type: "result.another" });
    await check(run, { receipt: receiptFile(run.world, receipts[3]) });
    assert.equal(run.on("result").outcome, "counted");
    // The totals do not depend on the receipt.
    assert.deepEqual(run.on("result").contests, totals);
  }),

  test("the receipt of a ballot sent on this page is checked without picking a file, until it is set aside", async (t) => {
    const { run } = await received(t);
    await run.send({ type: "receipt.save" });
    close(run.world);
    await run.send({ type: "task.choose", task: "verify" });
    assert.equal(run.on("check").selected, true);
    await check(run);
    assert.equal(run.on("result").outcome, "counted");

    // Back at the form the receipt is still the one to check. Setting it aside keeps the code.
    await run.travel(-1);
    assert.equal(run.on("check").selected, true);
    await run.send({ type: "receipt.deselect", code: cedar.pin.toUpperCase() });
    const form = run.on("check");
    assert.deepEqual(
      { selected: form.selected, code: form.code },
      { selected: false, code: cedar.pin },
    );
    assert.equal(await run.send({ type: "receipt.deselect", code: "" }), form);
    await check(run);
    assert.equal(run.on("result").outcome, "not-requested");
  }),

  test("checking another receipt starts from an empty selection and keeps the code", async (t) => {
    const { run, receipts } = await checking(t);
    await check(run, { receipt: receiptFile(run.world, receipts[1]) });
    await run.send({ type: "result.another" });
    const form = run.on("check");
    assert.deepEqual(
      { selected: form.selected, code: form.code },
      { selected: false, code: cedar.pin },
    );
  }),

  test("a record that does not add up shows no total at all", async (t) => {
    const spoiled: readonly ((rows: string[]) => void)[] = [
      // A ballot that its voter did not sign.
      (rows) => {
        rows[1] = (rows[1] ?? "").replace("signed:", "forged:");
      },
      // A ballot that was taken out.
      (rows) => {
        rows.splice(2, 1);
      },
      // Totals that are not the sum of the ballots.
      (rows) => {
        rows[rows.length - 1] = JSON.stringify(["tally", [9, 9, 9, 9, 9, 9, 9]]) + "\n";
      },
      // Lines that are no record.
      (rows) => {
        rows.splice(0, rows.length, "not a record\n");
      },
    ];
    for (const spoil of spoiled) {
      const { run } = await checking(t);
      assert.ok(run.world.record);
      spoil(run.world.record);
      await check(run);
      const form = run.on("check");
      assert.deepEqual(form.failure, { intent: "result.check", code: "record" });
      assert.equal(
        run.states.some((state) => state.screen === "result"),
        false,
      );
      assert.equal(run.logged()[0]?.kind, "defect");
    }
  }),

  test("the record of another election is not counted under this code", async (t) => {
    const run = t.open();
    run.world.election = maple;
    run.world.publish();
    await run.send({ type: "start" });
    await run.send({ type: "task.choose", task: "verify" });
    await check(run);
    assert.deepEqual(run.on("check").failure, {
      intent: "result.check",
      code: "election-pin-mismatch",
    });
    assert.equal(
      run.states.some((state) => state.screen === "result"),
      false,
    );
  }),

  test("stopping a recount releases a blocked service read and keeps a later result", async (t) => {
    const { run, receipts } = await checking(t);
    const pending = run.world.hold("/record");
    const checkingFirst = check(run, { receipt: receiptFile(run.world, receipts[0]) });
    await pending.reached;
    const visit = run.on("check").visit;
    assert.equal(run.state().busy, true);
    await run.send({ type: "result.cancel" });
    await checkingFirst;
    const form = run.on("check");
    assert.equal(form.visit, visit);
    assert.equal(form.busy, false);
    assert.equal(form.progress, null);
    assert.equal(form.failure, null);
    assert.equal(form.code, cedar.pin);
    await check(run, { receipt: receiptFile(run.world, receipts[1]) });
    const result = run.on("result");
    assert.equal(result.outcome, "counted");
    pending.release();
    await new Promise<void>((resolve) => setImmediate(resolve));
    assert.equal(run.state(), result);
    assert.equal(run.world.names(0).filter((name) => name === "count.recount").length, 1);
  }),

  test("a stopped recount cannot publish a late verdict or failure", async (t) => {
    for (const fail of [false, true]) {
      const waiting = Promise.withResolvers<AbortSignal>();
      const release = Promise.withResolvers<void>();
      let first = true;
      const run = t.open({}, (world) => ({
        ...world.ports,
        count: {
          ...world.ports.count,
          async recount(pin, rows, ticket, signal) {
            const verdict = await world.ports.count.recount(pin, rows, ticket);
            if (first) {
              first = false;
              assert(signal);
              waiting.resolve(signal);
              await release.promise;
              if (fail) throw Error("late failure");
            }
            return verdict;
          },
        },
      }));
      const receipts = await voted(run.world);
      close(run.world);
      await run.send({ type: "start" });
      await run.send({ type: "task.choose", task: "verify" });
      const old = check(run, { receipt: receiptFile(run.world, receipts[0]) });
      const signal = await waiting.promise;
      await run.send({ type: "result.cancel" });
      await old;
      assert(signal.aborted);
      assert.equal(run.on("check").selected, false);
      await check(run);
      const result = run.on("result");
      assert.equal(result.outcome, "not-requested");
      const turns = run.states.length;
      release.resolve();
      await new Promise<void>((resolve) => setImmediate(resolve));
      assert.equal(run.states.length, turns);
      assert.equal(run.state(), result);
      await run.travel(-1);
      assert.equal(run.on("check").selected, false);
    }
  }),

  test("while a long record is counted, the progress line says how many ballots it has read", async (t) => {
    const run = t.open();
    for (let ballot = 0; ballot < 60; ballot++)
      await run.world.admit(run.world.voter(), [ballot % 4, ballot % 3]);
    close(run.world);
    await run.send({ type: "start" });
    await run.send({ type: "task.choose", task: "verify" });
    await check(run);
    assert.equal(run.on("result").ballots, 60);
    const read = run.states.flatMap((state) =>
      state.progress?.work === "checking-ballots" ? [state.progress.checked] : [],
    );
    assert.deepEqual([...new Set(read)], [25, 50]);
    assert.equal(run.on("result").progress, null);
  }),

  test("a record picked from disk is counted in place of the published one, and offers no download of itself", async (t) => {
    const { run, receipts } = await checking(t);
    assert.ok(run.world.record);
    const record = run.world.file("record.ndjson", run.world.record.join(""));
    const from = run.world.calls.length;
    await check(run, { record, receipt: receiptFile(run.world, receipts[2]) });
    const result = run.on("result");
    assert.deepEqual(
      { record: result.record, outcome: result.outcome, contests: result.contests },
      { record: null, outcome: "counted", contests: totals },
    );
    assert.deepEqual(
      run.world.names(from).filter((name) => name.startsWith("service")),
      [],
    );
  }),

  test("a copy of the page opened from disk checks a record from disk and asks nothing of any service", async (t) => {
    const run = t.open({ offline: true, passkeys: true });
    const receipts = await voted(run.world);
    close(run.world);
    assert.ok(run.world.record);
    const record = run.world.file("record.ndjson", run.world.record.join(""));
    const from = run.world.calls.length;
    await run.send({ type: "start" });
    // It opens on the check, since that is what it can do.
    const form = run.on("check");
    assert.deepEqual(
      {
        offline: form.offline,
        code: form.code,
        selected: form.selected,
        organizer: form.organizer,
      },
      { offline: true, code: "", selected: false, organizer: null },
    );
    // The record has to come from a file.
    await check(run);
    const lacking = run.on("check");
    assert.deepEqual(lacking.problems, [{ field: "record-file", reason: "record-file" }]);
    assert.deepEqual(lacking.attention.to, { part: "field", field: "record-file" });
    await check(run, { record, receipt: receiptFile(run.world, receipts[0]) });
    const result = run.on("result");
    assert.deepEqual(
      {
        outcome: result.outcome,
        record: result.record,
        contests: result.contests,
        voters: result.voters,
      },
      { outcome: "superseded", record: null, contests: totals, voters: 3 },
    );

    // Voting is not offered: the first screen says so and takes no code.
    await run.send({ type: "task.choose", task: "vote" });
    const home = run.on("home");
    assert.equal(home.offline, true);
    assert.equal(await run.send({ type: "election.find", code: cedar.pin }), home);
    assert.equal(await run.send({ type: "code.import", file: record }), home);
    // A key can be made, and it is not offered a passkey it could not use here.
    await run.send({ type: "task.choose", task: "enroll" });
    await run.send({
      type: "key.create",
      passphrase: "a passphrase long enough",
      repeat: "a passphrase long enough",
    });
    assert.equal(run.on("backup").passkeyLater, false);

    const asked = run.world.names(from);
    assert.deepEqual(
      asked.filter((name) => name.startsWith("service") || name.startsWith("vault")),
      [],
    );
  }),

  test("a result that disputes a receipt keeps that receipt, also after it was set aside", async (t) => {
    for (const outcome of ["outside-close", "slot-conflict"] as const) {
      const { run, receipts } = await checking(t);
      run.world.disputes.set(receipts[1][3], outcome);
      await check(run, { receipt: receiptFile(run.world, receipts[1]) });
      const disputed = run.on("result");
      assert.equal(disputed.savedAs, null);
      assert.deepEqual(
        { outcome: disputed.outcome, saveReceipt: disputed.saveReceipt },
        { outcome, saveReceipt: true },
      );
      // The voter goes on to check another receipt, which drops the selection, and comes back.
      await run.send({ type: "result.another" });
      assert.equal(run.on("check").selected, false);
      await run.travel(-1);
      const again = run.on("result");
      assert.deepEqual(
        { outcome: again.outcome, saveReceipt: again.saveReceipt, visit: again.visit },
        { outcome, saveReceipt: true, visit: disputed.visit + 2 },
      );
      assert.equal(again.savedAs, null);
      await run.send({ type: "receipt.save" });
      assert.equal(run.on("result").savedAs, "receipt-1.saved");
      assert.equal(run.on("result").visit, again.visit);
      await run.send({ type: "receipt.save" });
      assert.equal(run.on("result").savedAs, "receipt-2.saved");
      assert.deepEqual(run.world.handed.at(-1)?.file, {
        kind: "receipt",
        election: cedar.title,
        received: Number(receipts[1][2]),
        content: receipts[1],
      });
    }
  }),

  test("a result that disputes a receipt saves that receipt, not one that was checked after it", async (t) => {
    const { run, receipts } = await checking(t);
    run.world.disputes.set(receipts[1][3], "outside-close");
    await check(run, { receipt: receiptFile(run.world, receipts[1]) });
    assert.equal(run.on("result").saveReceipt, true);
    await run.send({ type: "result.another" });
    await check(run, { receipt: receiptFile(run.world, receipts[2]) });
    const counted = run.on("result");
    assert.deepEqual(
      { outcome: counted.outcome, saveReceipt: counted.saveReceipt },
      { outcome: "counted", saveReceipt: false },
    );
    // A receipt that the record does not dispute is not offered for saving here.
    const handed = run.world.handed.length;
    assert.equal(await run.send({ type: "receipt.save" }), counted);
    assert.equal(run.world.handed.length, handed);

    // Back to the form, where the later receipt is the selected one, and back to the first result.
    await run.travel(-1);
    assert.equal(run.on("check").selected, true);
    await run.travel(-1);
    const first = run.on("result");
    assert.deepEqual(
      { outcome: first.outcome, saveReceipt: first.saveReceipt },
      { outcome: "outside-close", saveReceipt: true },
    );
    await run.send({ type: "receipt.save" });
    assert.deepEqual(run.world.handed.at(-1)?.file.content, receipts[1]);
    assert.equal(run.world.handed.length, handed + 1);
  }),
];
