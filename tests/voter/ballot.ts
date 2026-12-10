/* Cases: the ballot is marked, sealed, checked, saved and sent. */
import assert from "node:assert/strict";
import type { CastBody } from "../../remote/protocol.ts";
import type { SavedCause } from "../../remote/client/logic/state.ts";
import { cedar, secrets, type Voter, type World } from "./fakes.ts";
import {
  asked,
  mark,
  marking,
  reviewing,
  test,
  unlocking,
  type Bench,
  type Case,
  type Run,
} from "./harness.ts";

/** Every ballot that went to the service in this world, as the text that was sent. */
const sent = (world: World): unknown[] => world.called("service /cast").map((call) => call.detail);
/** The ballot as it was saved on the device before it was sent. */
const saved = (world: World): unknown => world.called("saved.write").at(-1)?.detail;
const holding = (world: World, voter: Voter): string | undefined =>
  world.kept.get(`${cedar.pin}.${voter.voter}`);

/** A ballot that was saved and sent, and for which the service gave no receipt. */
async function unanswered(
  bench: Bench,
  arrange: (world: World) => void,
): Promise<{ readonly run: Run; readonly voter: Voter }> {
  const there = await reviewing(bench);
  arrange(there.run.world);
  await there.run.send({ type: "ballot.cast" });
  there.run.on("saved");
  return there;
}

/** What a voter can do about a saved ballot. */
type Remedy = "ballot.resend" | "receipt.fetch" | "ballot.forget";
const remedies: readonly Remedy[] = ["ballot.resend", "receipt.fetch", "ballot.forget"];
/** Where one cause of a saved ballot comes from, and what it leads to. */
interface Lead {
  /** Brings a voter to the saved ballot for this cause. */
  readonly reach: (bench: Bench) => Promise<{ readonly run: Run; readonly voter: Voter }>;
  readonly cause: SavedCause;
  readonly step: 4 | 5;
  readonly offers: readonly Remedy[];
  /** How many lines the cause leaves in the log. */
  readonly logs: number;
  /** Makes the service answer as it should, where that is possible. */
  readonly mend: ((world: World) => void) | null;
}
/** Every cause a saved ballot can have. One that is missing here does not compile. */
const leads: Readonly<Record<SavedCause["code"], Lead>> = {
  saved: {
    // The page was closed while the ballot was on its way, and the key is opened again.
    async reach(bench) {
      const { run, voter } = await unanswered(bench, (world) => {
        world.reachable = false;
      });
      run.world.reachable = true;
      const next = await bench.again(run);
      await next.send({ type: "election.confirm" });
      await next.send(unlocking(voter));
      return { run: next, voter };
    },
    cause: { code: "saved" },
    step: 4,
    offers: ["ballot.resend", "ballot.forget"],
    logs: 0,
    mend: () => undefined,
  },
  retry: {
    reach: (bench) =>
      unanswered(bench, (world) => {
        world.reachable = false;
      }),
    cause: { code: "retry" },
    step: 4,
    offers: ["ballot.resend", "ballot.forget"],
    logs: 0,
    mend(world) {
      world.reachable = true;
    },
  },
  "invalid-receipt": {
    reach: (bench) =>
      unanswered(bench, (world) => {
        world.receipts = "unsigned";
      }),
    cause: { code: "invalid-receipt" },
    step: 4,
    offers: ["ballot.resend", "ballot.forget"],
    logs: 0,
    mend(world) {
      world.receipts = "true";
    },
  },
  "wrong-receipt": {
    reach: (bench) =>
      unanswered(bench, (world) => {
        world.receipts = "other";
      }),
    cause: { code: "wrong-receipt" },
    step: 4,
    offers: ["ballot.resend", "ballot.forget"],
    logs: 0,
    mend(world) {
      world.receipts = "true";
    },
  },
  "outside-window": {
    // The service turns the ballot away while this device still takes voting to be open.
    reach: (bench) =>
      unanswered(bench, (world) => world.answer("/cast", world.refusal(410, "outside-window"))),
    cause: { code: "outside-window" },
    step: 4,
    offers: ["ballot.resend", "ballot.forget"],
    logs: 0,
    mend: () => undefined,
  },
  closed: {
    reach: (bench) => unanswered(bench, (world) => world.at("closed")),
    cause: { code: "closed", closes: cedar.stop },
    step: 4,
    offers: ["ballot.resend", "ballot.forget"],
    logs: 0,
    mend: null,
  },
  "revision-conflict": {
    reach: (bench) =>
      unanswered(bench, (world) => world.answer("/cast", world.refusal(409, "revision-conflict"))),
    cause: { code: "revision-conflict" },
    step: 4,
    // Another ballot holds this place, so this one can never be accepted.
    offers: ["ballot.forget"],
    logs: 0,
    mend: null,
  },
  busy: {
    reach: (bench) =>
      unanswered(bench, (world) => world.answer("/cast", world.refusal(503, "busy"))),
    cause: { code: "busy" },
    step: 4,
    offers: ["ballot.resend", "ballot.forget"],
    logs: 0,
    mend: () => undefined,
  },
  other: {
    reach: (bench) =>
      unanswered(bench, (world) => world.answer("/cast", world.refusal(500, "exploded"))),
    cause: { code: "other" },
    step: 4,
    offers: ["ballot.resend", "ballot.forget"],
    logs: 1,
    mend: () => undefined,
  },
  waiting: {
    reach: (bench) =>
      unanswered(bench, (world) => {
        world.archiveSlow = true;
      }),
    cause: { code: "waiting", again: false },
    step: 5,
    offers: ["receipt.fetch"],
    logs: 0,
    mend(world) {
      world.archiveSlow = false;
      world.archiving.clear();
    },
  },
};

export const ballot: readonly Case[] = [
  test("the ballot shows every contest with the blank choice last, and nothing is marked", async (t) => {
    const { run } = await marking(t);
    const paper = run.on("mark");
    assert.deepEqual(paper.contests, [
      {
        name: "Representative",
        choices: ["River Chen", "Alex Taylor", "Morgan Reed", "Leave blank"],
      },
      { name: "Library improvement measure", choices: ["Yes", "No", "Leave blank"] },
    ]);
    assert.deepEqual(
      {
        marks: paper.marks,
        unsaved: paper.unsaved,
        closes: paper.closes,
        election: paper.election,
      },
      { marks: [null, null], unsaved: null, closes: cedar.stop, election: cedar.title },
    );
  }),

  test("a mark is kept on the same screen, and from then on leaving would lose the ballot", async (t) => {
    const { run } = await marking(t);
    const before = run.on("mark");
    await run.send({ type: "ballot.mark", contest: 0, choice: 2 });
    const marked = run.on("mark");
    assert.deepEqual(
      { marks: marked.marks, unsaved: marked.unsaved, visit: marked.visit, busy: marked.busy },
      { marks: [2, null], unsaved: "ballot", visit: before.visit, busy: false },
    );
    // A mark can be changed, and the blank choice is a mark like any other.
    await run.send({ type: "ballot.mark", contest: 0, choice: 3 });
    await run.send({ type: "ballot.mark", contest: 1, choice: 1 });
    assert.deepEqual(run.on("mark").marks, [3, 1]);
    // A choice that is not on the ballot is not taken.
    const now = run.state();
    for (const [contest, choice] of [
      [2, 0],
      [-1, 0],
      [0, 4],
      [0, -1],
      [0, 0.5],
      [Number.NaN, 0],
    ] as const)
      assert.equal(await run.send({ type: "ballot.mark", contest, choice }), now);
  }),

  test("a contest without a mark is reported at the contest, and marking it withdraws the report", async (t) => {
    const { run } = await marking(t);
    await run.send({ type: "ballot.review" });
    const skipped = run.on("mark");
    assert.deepEqual(skipped.problems, [
      { field: "contest", contest: 0, reason: "missing-choice" },
      { field: "contest", contest: 1, reason: "missing-choice" },
    ]);
    assert.deepEqual(skipped.attention.to, { part: "problems" });
    await run.send({ type: "ballot.mark", contest: 0, choice: 0 });
    assert.deepEqual(run.on("mark").problems, [
      { field: "contest", contest: 1, reason: "missing-choice" },
    ]);
    await run.send({ type: "ballot.review" });
    const one = run.on("mark");
    assert.deepEqual(one.problems, [{ field: "contest", contest: 1, reason: "missing-choice" }]);
    assert.deepEqual(one.attention.to, { part: "contest", contest: 1 });
    // Nothing was sealed while a contest was skipped.
    assert.deepEqual(run.world.called("box.prepare"), []);
    assert.equal(one.visit, skipped.visit);
  }),

  test("the ballot is sealed and the seal is checked before the review is shown", async (t) => {
    const { run, voter } = await marking(t);
    await mark(run, [1, 0]);
    const from = run.world.calls.length;
    await run.send({ type: "ballot.review" });
    const review = run.on("review");
    assert.deepEqual(run.world.names(from), [
      "box.prepare",
      "box.checkBody",
      "history.push",
      "show review",
    ]);
    assert.deepEqual(run.world.called("box.prepare")[0]?.detail, {
      voter: voter.voter,
      revision: 1,
      marks: [1, 0],
    });
    assert.deepEqual(
      {
        marks: review.marks,
        replaces: review.replaces,
        step: review.step,
        unsaved: review.unsaved,
      },
      { marks: [1, 0], replaces: false, step: 4, unsaved: "ballot" },
    );
    assert.ok(run.states.some((state) => state.progress?.work === "sealing"));
    // Nothing has left the device, and nothing was saved on it.
    assert.deepEqual(sent(run.world), []);
    assert.equal(run.world.kept.size, 0);
  }),

  test("the voter signs the same nested ballot that passed inspection", async (t) => {
    const { run } = await marking(t);
    await mark(run);
    const box = run.world.ports.box;
    const { prepare, checkBody, authorize } = box;
    let editable: CastBody | undefined;
    let inspected: unknown;
    box.prepare = async (...args) => {
      const created = await prepare(...args);
      editable = created.body;
      return created;
    };
    box.checkBody = async (e, body) => {
      assert(editable);
      assert.notEqual(body, editable);
      inspected = body;
      editable[1] = "9";
      editable[2].reverse();
      return checkBody(e, body);
    };
    box.authorize = async (e, key, body) => {
      assert.equal(body, inspected);
      assert.equal(body[1], "1");
      assert(Object.isFrozen(body));
      assert(Object.isFrozen(body[2]));
      const contest = body[2][0];
      assert(contest);
      assert.throws(() => {
        contest[1][0] = "changed";
      }, TypeError);
      return authorize(e, key, body);
    };
    await run.send({ type: "ballot.review" });
    run.on("review");
    await run.send({ type: "ballot.cast" });
    run.on("receipt");
    assert.equal(sent(run.world).length, 1);
  }),

  test("a draft for a different voter or revision cannot reach signing", async (t) => {
    for (const index of [0, 1]) {
      const { run } = await marking(t);
      await mark(run);
      const box = run.world.ports.box;
      const prepare = box.prepare;
      let rows: bigint[][] = [];
      box.prepare = async (...args) => {
        const created = await prepare(...args);
        if (index === 0) created.body[0] = "different";
        else created.body[1] = "2";
        rows = created.openings.slice();
        return created;
      };
      await run.send({ type: "ballot.review" });
      run.on("mark");
      assert(rows.length && rows.every((row) => row.every((nonce) => nonce === 0n)));
      assert.equal(run.world.called("box.authorize").length, 0);
      assert.equal(run.logged()[0]?.kind, "defect");
      assert.deepEqual(sent(run.world), []);
    }
  }),

  test("a sealed ballot that fails its own check is not shown for review", async (t) => {
    const { run } = await marking(t);
    await mark(run);
    const box = run.world.ports.box;
    const prepare = box.prepare;
    let rows: bigint[][] = [];
    box.prepare = async (...args) => {
      const draft = await prepare(...args);
      rows = draft.openings.slice();
      return draft;
    };
    run.world.boxFails.checkBody = Error("invalid-record");
    await run.send({ type: "ballot.review" });
    const still = run.on("mark");
    assert.ok(rows.length && rows.every((row) => row.every((nonce) => nonce === 0n)));
    assert.deepEqual(still.failure, { intent: "ballot.review", code: "fallback" });
    assert.deepEqual(still.marks, [1, 0]);
    assert.equal(run.logged()[0]?.kind, "defect");
  }),

  test("changing the choices returns to the ballot with every mark kept and the draft dropped", async (t) => {
    const { run } = await reviewing(t, {}, [2, 1]);
    const place = run.world.position();
    await run.send({ type: "ballot.edit", contest: null });
    const again = run.on("mark");
    assert.deepEqual(
      { marks: again.marks, to: again.attention.to, notice: again.notice, unsaved: again.unsaved },
      { marks: [2, 1], to: { part: "heading" }, notice: null, unsaved: "ballot" },
    );
    // The history went back to the ballot instead of growing.
    assert.deepEqual(run.world.position(), { ...place, at: place.at - 1 });
    // Forward does not bring the old draft back: the ballot stays in view.
    await run.travel(1);
    assert.equal(run.on("mark").visit, again.visit);
    assert.equal(run.world.position().at, place.at - 1);
    // The next review seals a new draft.
    await run.send({ type: "ballot.review" });
    run.on("review");
    assert.equal(run.world.called("box.prepare").length, 2);
  }),

  test("changing one contest returns to the ballot with attention on that contest", async (t) => {
    const { run } = await reviewing(t);
    await run.send({ type: "ballot.edit", contest: 1 });
    const again = run.on("mark");
    assert.deepEqual(again.attention.to, { part: "contest", contest: 1 });
    assert.deepEqual(again.marks, [1, 0]);
    // A contest that is not on the ballot is not gone to.
    await run.send({ type: "ballot.review" });
    const review = run.on("review");
    await run.send({ type: "ballot.edit", contest: 7 });
    assert.equal(run.on("review").visit, review.visit);
  }),

  test("a draft that opens to the voter's choices says so, is dropped and is never sent", async (t) => {
    const { run } = await reviewing(t, {}, [0, 2]);
    const from = run.world.calls.length;
    await run.send({ type: "draft.check" });
    const again = run.on("mark");
    assert.deepEqual(
      { notice: again.notice, marks: again.marks, busy: again.busy },
      { notice: "draft-matched", marks: [0, 2], busy: false },
    );
    assert.deepEqual(run.world.names(from), ["box.challengeDraft", "history.go", "show mark"]);
    assert.ok(run.states.some((state) => state.progress?.work === "checking-draft"));
    // The draft that was opened cannot be sent: the review of it is gone, and a new one is sealed.
    await run.travel(1);
    run.on("mark");
    await run.send({ type: "ballot.review" });
    run.on("review");
    assert.equal(run.world.called("box.prepare").length, 2);
    assert.deepEqual(sent(run.world), []);
    // The notice belongs to that return only.
    await run.send({ type: "ballot.edit", contest: null });
    assert.equal(run.on("mark").notice, null);
  }),

  test("an interrupted challenge cannot be cast or retried, even through history", async (t) => {
    const { run } = await reviewing(t);
    const box = run.world.ports.box;
    const check = box.challengeDraft;
    const gate = Promise.withResolvers<void>();
    box.challengeDraft = async (...args) => {
      await gate.promise;
      await check(...args);
    };
    const pending = run.session.send({ type: "draft.check" });
    const busy = run.on("review");
    assert.equal(busy.progress?.work, "checking-draft");
    await run.travel(-1);
    for (const type of ["ballot.cast", "draft.check", "ballot.resend", "ballot.review"] as const)
      assert.equal(await run.session.send({ type }), busy);
    gate.resolve();
    await run.rest(pending);
    run.on("mark");
    const checks = run.world.called("box.challengeDraft");
    assert.equal(checks.length, 1);
    assert.deepEqual(checks[0]?.detail, []);
    await run.travel(1);
    await run.send({ type: "ballot.cast" });
    await run.send({ type: "ballot.resend" });
    run.on("mark");
    assert.equal(run.world.called("box.authorize").length, 0);
    assert.equal(run.world.kept.size, 0);
    assert.deepEqual(sent(run.world), []);
  }),

  test("a draft that does not open to the voter's choices ends the ballot, and nothing is sent", async (t) => {
    const { run } = await marking(t);
    run.world.sealWrong = true;
    await mark(run);
    await run.send({ type: "ballot.review" });
    await run.send({ type: "draft.check" });
    const failed = run.on("draft-failed");
    assert.deepEqual(run.world.called("box.challengeDraft")[0]?.detail, []);
    assert.deepEqual(
      { step: failed.step, unsaved: failed.unsaved, election: failed.election },
      { step: null, unsaved: null, election: cedar.title },
    );
    assert.equal(run.logged()[0]?.kind, "defect");
    assert.deepEqual(sent(run.world), []);
    assert.equal(run.world.kept.size, 0);
    // The ballot is gone: neither Back nor Forward leads into it again.
    await run.travel(-1);
    assert.equal(
      run.states.some((state) => state.visit > failed.visit && state.screen === "mark"),
      false,
    );
    await run.send({ type: "election.return" });
    run.on("open");
    await run.travel(1);
    run.on("open");
  }),

  test("the ballot is saved on the device before it is sent, exactly as it is sent", async (t) => {
    const { run, voter } = await reviewing(t);
    const hold = run.world.hold("/cast");
    const from = run.world.calls.length;
    const cast = run.session.send({ type: "ballot.cast" });
    await hold.reached;
    // The ballot is on its way. It is on the device, and the screen says that it is being sent.
    const sending = run.on("sending");
    assert.deepEqual(
      {
        busy: sending.busy,
        progress: sending.progress,
        step: sending.step,
        unsaved: sending.unsaved,
      },
      { busy: true, progress: { work: "sending" }, step: 4, unsaved: null },
    );
    assert.deepEqual(run.world.names(from), [
      "box.authorize",
      "saved.write",
      "history.replace",
      "show sending",
      "service /cast",
    ]);
    assert.equal(typeof saved(run.world), "string");
    assert.deepEqual(sent(run.world), [saved(run.world)]);
    assert.equal(holding(run.world, voter), saved(run.world));
    // Nothing can be asked for while it is on its way.
    assert.equal(await run.session.send({ type: "ballot.cast" }), sending);
    assert.equal(await run.session.send({ type: "task.choose", task: "verify" }), sending);
    hold.release();
    await run.rest(cast);
    run.on("receipt");
  }),

  test("the receipt is checked against the ballot before it is shown and before the saved copy is removed", async (t) => {
    const { run, voter } = await reviewing(t);
    const from = run.world.calls.length;
    await run.send({ type: "ballot.cast" });
    const receipt = run.on("receipt");
    assert.deepEqual(run.world.names(from).slice(5), [
      "box.receipt",
      "saved.remove",
      "history.replace",
      "show receipt",
    ]);
    const [held] = run.world.held(voter.voter);
    assert.ok(held);
    // The receipt is held against the ballot that was sent, not against whatever it names.
    assert.equal(run.world.called("box.receipt")[0]?.detail, held.receipt[3]);
    assert.deepEqual(
      {
        step: receipt.step,
        origin: receipt.origin,
        received: receipt.received,
        tracker: receipt.tracker,
        savedAs: receipt.savedAs,
        markNew: receipt.markNew,
        copyKept: receipt.copyKept,
        unsaved: receipt.unsaved,
        busy: receipt.busy,
      },
      {
        step: 5,
        origin: "sent",
        received: Number(held.receipt[2]),
        tracker: held.receipt[3],
        savedAs: null,
        markNew: false,
        copyKept: false,
        unsaved: "receipt",
        busy: false,
      },
    );
    assert.equal(holding(run.world, voter), undefined);
  }),

  test("a device that cannot save the ballot does not send it", async (t) => {
    const { run } = await reviewing(t);
    run.world.storage.write = false;
    await run.send({ type: "ballot.cast" });
    const review = run.on("review");
    assert.deepEqual(review.failure, { intent: "ballot.cast", code: "local-storage" });
    assert.deepEqual(review.attention.to, { part: "failure" });
    assert.deepEqual(sent(run.world), []);
    assert.equal(
      run.states.some((state) => state.screen === "sending"),
      false,
    );
    // The marks are still there, and the ballot goes out once the device can save it.
    assert.deepEqual(review.marks, [1, 0]);
    run.world.storage.write = true;
    await run.send({ type: "ballot.cast" });
    run.on("receipt");
  }),

  test("a ballot that cannot be signed is neither saved nor sent", async (t) => {
    const { run } = await reviewing(t);
    run.world.boxFails.authorize = Error("the key would not sign");
    await run.send({ type: "ballot.cast" });
    assert.deepEqual(run.on("review").failure, { intent: "ballot.cast", code: "retry" });
    assert.equal(run.logged()[0]?.kind, "defect");
    assert.deepEqual(sent(run.world), []);
    assert.equal(run.world.kept.size, 0);
  }),

  test("every cause of a saved ballot without a receipt leads to its own words and its own remedies", async (t) => {
    for (const [code, lead] of Object.entries(leads)) {
      const { run, voter } = await lead.reach(t);
      const shown = run.on("saved");
      assert.deepEqual(shown.cause, lead.cause, code);
      assert.deepEqual(
        { step: shown.step, busy: shown.busy, failure: shown.failure, unsaved: shown.unsaved },
        { step: lead.step, busy: false, failure: null, unsaved: null },
        code,
      );
      assert.equal(run.logged().length, lead.logs, code);
      // The ballot stays on the device for as long as it has no receipt.
      assert.equal(holding(run.world, voter), saved(run.world), code);
      assert.equal(typeof saved(run.world), "string", code);
      // What does not help with this cause is not offered.
      for (const remedy of remedies)
        if (!lead.offers.includes(remedy))
          assert.equal(await run.send({ type: remedy }), shown, `${code}: ${remedy}`);
      const again = lead.offers.find((remedy) => remedy !== "ballot.forget");
      if (again === undefined) continue;
      lead.mend?.(run.world);
      await run.send({ type: again });
      // Whatever is sent again is the ballot that was saved, to the letter.
      for (const packet of sent(run.world)) assert.equal(packet, saved(run.world), code);
      assert.equal(run.world.called("saved.write").length, 1, code);
      assert.equal(run.world.called("box.authorize").length, 1, code);
      if (lead.mend === null) {
        assert.deepEqual(run.on("saved").cause, lead.cause, code);
        assert.equal(holding(run.world, voter), saved(run.world), code);
      } else {
        assert.equal(run.on("receipt").origin, "sent", code);
        assert.equal(holding(run.world, voter), undefined, code);
      }
    }
  }),

  test("an answer to a ballot that is no receipt at all is treated as no receipt", async (t) => {
    for (const answer of ["ok", null, { receipt: true }, ["a", "b", "c", "d"], [1, 2, 3, 4, 5]]) {
      const { run, voter } = await unanswered(t, (world) =>
        world.answer("/cast", world.reply(200, answer)),
      );
      assert.equal(run.on("saved").cause.code, "other", JSON.stringify(answer));
      assert.equal(holding(run.world, voter), saved(run.world));
      assert.equal(
        run.states.some((state) => state.screen === "receipt"),
        false,
      );
      assert.equal(run.logged()[0]?.kind, "defect");
    }
  }),

  test("a ballot can be sent again as often as it takes, and it is the same ballot each time", async (t) => {
    const { run, voter } = await unanswered(t, (world) => {
      world.reachable = false;
    });
    await run.send({ type: "ballot.resend" });
    assert.equal(run.on("saved").cause.code, "retry");
    run.world.reachable = true;
    run.world.answer("/cast", run.world.refusal(503, "busy"));
    await run.send({ type: "ballot.resend" });
    assert.equal(run.on("saved").cause.code, "busy");
    // While it is sent again, the screen says so.
    const hold = run.world.hold("/cast");
    const again = run.session.send({ type: "ballot.resend" });
    await hold.reached;
    assert.deepEqual(run.on("sending").progress, { work: "sending" });
    hold.release();
    await run.rest(again);
    run.on("receipt");
    const packets = sent(run.world);
    assert.equal(packets.length, 4);
    assert.equal(run.world.called("box.authorize").length, 1);
    for (const packet of packets) assert.equal(packet, saved(run.world));
    // The service holds one ballot of this voter, however often it arrived.
    assert.equal(run.world.held(voter.voter).length, 1);
    assert.equal(run.world.called("box.prepare").length, 1);
  }),

  test("while the archive confirms a ballot the voter can ask for the receipt, quietly and with the same ballot", async (t) => {
    const { run, voter } = await leads.waiting.reach(t);
    const first = run.on("saved");
    const from = run.world.calls.length;
    await run.send({ type: "receipt.fetch" });
    const second = run.on("saved");
    assert.deepEqual(second.cause, { code: "waiting", again: true });
    assert.equal(second.step, 5);
    assert.equal(second.visit, first.visit + 1);
    // Asking is not sending: the screen that says "sending" is not shown.
    assert.deepEqual(run.world.names(from), ["service /cast", "show saved"]);
    assert.ok(run.states.some((state) => state.progress?.work === "fetching-receipt"));
    run.world.archiveSlow = false;
    run.world.archiving.clear();
    await run.send({ type: "receipt.fetch" });
    assert.equal(run.on("receipt").step, 5);
    for (const packet of sent(run.world)) assert.equal(packet, saved(run.world));
    assert.equal(holding(run.world, voter), undefined);
  }),

  test("a receipt that came while the copy could not be removed is shown, and says that the copy stays", async (t) => {
    const { run, voter } = await reviewing(t);
    run.world.storage.remove = false;
    await run.send({ type: "ballot.cast" });
    const receipt = run.on("receipt");
    assert.deepEqual(
      { copyKept: receipt.copyKept, step: receipt.step },
      { copyKept: true, step: 5 },
    );
    assert.equal(holding(run.world, voter), saved(run.world));
  }),

  test("deleting a saved ballot asks first, and deletes only when the voter agrees", async (t) => {
    const { run, voter } = await leads.retry.reach(t);
    const shown = run.on("saved");
    await run.send({ type: "ballot.forget" });
    const asking = run.on("saved");
    assert.deepEqual(
      { question: asking.question, busy: asking.busy },
      { question: "delete-saved-ballot", busy: true },
    );
    await run.send({ type: "question.stay" });
    const stayed = run.on("saved");
    assert.deepEqual(
      { question: stayed.question, busy: stayed.busy, visit: stayed.visit },
      { question: null, busy: false, visit: shown.visit },
    );
    assert.equal(holding(run.world, voter), saved(run.world));
    assert.deepEqual(run.world.called("saved.remove"), []);

    await run.send({ type: "ballot.forget" });
    await run.send({ type: "question.proceed" });
    // The election is shown again, and it says that the ballot was deleted.
    const open = run.on("open");
    assert.deepEqual(
      { notice: open.notice, step: open.step },
      { notice: "saved-ballot-deleted", step: 1 },
    );
    assert.equal(holding(run.world, voter), undefined);
    // The voter can start over with the same key.
    run.world.reachable = true;
    await run.send({ type: "election.confirm" });
    await run.send(unlocking(voter));
    assert.deepEqual(run.on("mark").marks, [null, null]);
  }),

  test("a saved ballot deleted after the close leads to the closed election, with the same notice", async (t) => {
    const { run } = await leads.closed.reach(t);
    await run.send({ type: "ballot.forget" });
    await run.send({ type: "question.proceed" });
    assert.equal(run.on("closed").notice, "saved-ballot-deleted");
    assert.equal(run.world.kept.size, 0);
  }),

  test("a saved ballot that cannot be deleted is reported, and it stays", async (t) => {
    const { run, voter } = await leads.retry.reach(t);
    run.world.storage.remove = false;
    await run.send({ type: "ballot.forget" });
    await run.send({ type: "question.proceed" });
    const still = run.on("saved");
    assert.deepEqual(still.failure, { intent: "ballot.forget", code: "local-storage" });
    assert.equal(holding(run.world, voter), saved(run.world));
  }),

  test("a ballot found on the device is checked against the key before it is offered for sending", async (t) => {
    const { run, voter } = await leads.retry.reach(t);
    run.world.reachable = true;
    const next = await t.again(run);
    await next.send({ type: "election.confirm" });
    const from = next.world.calls.length;
    await next.send(unlocking(voter));
    assert.deepEqual(next.on("saved").cause, { code: "saved" });
    const order = next.world.names(from);
    assert.ok(order.indexOf("saved.read") < order.indexOf("verifier.signed"));
    assert.ok(order.indexOf("verifier.signed") < order.indexOf("show saved"));
    // No ballot is marked while one waits to be sent.
    assert.equal(
      next.states.some((state) => state.screen === "mark"),
      false,
    );
    await next.send({ type: "ballot.resend" });
    next.on("receipt");
    for (const packet of sent(next.world)) assert.equal(packet, saved(next.world));
  }),

  test("a saved copy that cannot be read is never sent, and deleting it leads on to a new ballot", async (t) => {
    const damaged = async (content: (world: World, voter: Voter) => Promise<string> | string) => {
      const run = await asked(t);
      const voter = run.world.voter();
      const key = `${cedar.pin}.${voter.voter}`;
      run.world.kept.set(key, await content(run.world, voter));
      await run.send(unlocking(voter));
      const shown = run.on("damaged");
      assert.deepEqual({ step: shown.step, busy: shown.busy }, { step: null, busy: false });
      // What was wrong is written down without a word of the copy.
      const [line, ...more] = run.logged();
      assert.equal(line?.kind, "refusal");
      assert.deepEqual(more, []);
      assert.deepEqual(sent(run.world), []);

      await run.send({ type: "ballot.forget" });
      assert.equal(run.on("damaged").question, "delete-saved-ballot");
      await run.send({ type: "question.stay" });
      assert.equal(run.world.kept.has(key), true);
      assert.equal(run.on("damaged").visit, shown.visit);
      await run.send({ type: "ballot.forget" });
      await run.send({ type: "question.proceed" });
      assert.equal(run.world.kept.has(key), false);
      assert.deepEqual(run.on("mark").marks, [null, null]);
    };
    // No JSON at all. A text this short is quoted whole by the failure to read it.
    await damaged(() => `${secrets.draft}-x`);
    await damaged(() => JSON.stringify(["a ballot", "of another shape"]));
    // The ballot of another voter, and the voter's own with a signature that is not theirs.
    await damaged(async (world) => {
      const someone = world.voter();
      await world.admit(someone, [0, 0]);
      return JSON.stringify(world.held(someone.voter)[0]?.envelope);
    });
    await damaged(async (world, voter) => {
      const someone = world.voter();
      await world.admit(someone, [0, 0]);
      const theirs = world.held(someone.voter)[0]?.envelope;
      assert.ok(theirs);
      return JSON.stringify([[voter.voter, theirs[0][1], theirs[0][2]], theirs[1]]);
    });
  }),

  test("a device that cannot read its saved ballots says so when the key is opened", async (t) => {
    const run = await asked(t);
    run.world.storage.read = false;
    await run.send(unlocking(run.world.voter()));
    assert.deepEqual(run.on("unlock").failure, { intent: "key.open", code: "local-storage" });
    assert.deepEqual(run.logged(), []);
  }),

  test("a ballot the archive still confirms, sent from another device, waits for its receipt", async (t) => {
    const run = await asked(t);
    const voter = run.world.voter();
    run.world.archiveSlow = true;
    await run.world.admit(voter, [0, 0]);
    await run.send(unlocking(voter));
    const pending = run.on("pending");
    assert.deepEqual({ step: pending.step, again: pending.again }, { step: 5, again: false });
    // No ballot is marked while one is on its way.
    assert.equal(await run.send({ type: "ballot.review" }), pending);
    await run.send({ type: "receipt.fetch" });
    const second = run.on("pending");
    assert.deepEqual(
      { again: second.again, visit: second.visit },
      { again: true, visit: pending.visit + 1 },
    );

    run.world.archiveSlow = false;
    run.world.archiving.clear();
    const from = run.world.calls.length;
    await run.send({ type: "receipt.fetch" });
    const receipt = run.on("receipt");
    assert.deepEqual({ step: receipt.step, origin: receipt.origin }, { step: 5, origin: "sent" });
    // The receipt is held against the ballot the key signed before it is shown.
    const order = run.world.names(from);
    assert.ok(order.indexOf("verifier.signed") < order.indexOf("box.receipt"));
    assert.ok(order.indexOf("box.receipt") < order.indexOf("show receipt"));
  }),

  test("a service that forgets a ballot it said it had is not taken at its word", async (t) => {
    const run = await asked(t);
    const voter = run.world.voter();
    run.world.archiveSlow = true;
    await run.world.admit(voter, [0, 0]);
    await run.send(unlocking(voter));
    run.on("pending");
    run.world.answer("/status", run.world.reply(200, null));
    await run.send({ type: "receipt.fetch" });
    const pending = run.on("pending");
    assert.deepEqual(pending.failure, { intent: "receipt.fetch", code: "invalid-status" });
  }),

  test("a ballot the archive still confirms is found again on the device that sent it", async (t) => {
    const { run, voter } = await leads.waiting.reach(t);
    const next = await t.again(run);
    await next.send({ type: "election.confirm" });
    await next.send(unlocking(voter));
    const shown = next.on("saved");
    assert.deepEqual(shown.cause, { code: "waiting", again: false });
    assert.equal(shown.step, 5);
  }),

  test("a key that has voted shows its receipt first, and a new ballot replaces the one it names", async (t) => {
    const run = await asked(t);
    const voter = run.world.voter();
    const earlier = await run.world.admit(voter, [0, 0]);
    const from = run.world.calls.length;
    await run.send(unlocking(voter));
    const receipt = run.on("receipt");
    assert.deepEqual(
      {
        origin: receipt.origin,
        step: receipt.step,
        markNew: receipt.markNew,
        unsaved: receipt.unsaved,
        tracker: receipt.tracker,
        received: receipt.received,
      },
      {
        origin: "returning",
        step: null,
        markNew: true,
        unsaved: null,
        tracker: earlier[3],
        received: Number(earlier[2]),
      },
    );
    // What the service holds was checked before it was shown: the signature, then the receipt.
    const order = run.world.names(from);
    assert.ok(order.indexOf("verifier.signed") < order.indexOf("box.receipt"));
    assert.ok(order.indexOf("box.receipt") < order.indexOf("show receipt"));

    await run.send({ type: "ballot.begin" });
    assert.equal(run.on("mark").replaces, true);
    await mark(run, [2, 1]);
    await run.send({ type: "ballot.review" });
    assert.equal(run.on("review").replaces, true);
    // The new ballot is the second of this key.
    assert.deepEqual(run.world.called("box.prepare").at(-1)?.detail, {
      voter: voter.voter,
      revision: 2,
      marks: [2, 1],
    });
    await run.send({ type: "ballot.cast" });
    const second = run.on("receipt");
    assert.deepEqual({ origin: second.origin, step: second.step }, { origin: "sent", step: 5 });
    assert.notEqual(second.tracker, earlier[3]);
    assert.equal(run.world.held(voter.voter).length, 2);
  }),

  test("a key that has voted cannot mark a new ballot once voting has closed", async (t) => {
    const run = await asked(t);
    const voter = run.world.voter();
    await run.world.admit(voter, [0, 0]);
    run.world.at("closed");
    await run.send(unlocking(voter));
    const receipt = run.on("receipt");
    assert.deepEqual(
      { origin: receipt.origin, markNew: receipt.markNew },
      { origin: "returning", markNew: false },
    );
    assert.equal(await run.send({ type: "ballot.begin" }), receipt);
  }),

  test("after the close the key fetches the receipt again, or says that there is no ballot", async (t) => {
    const run = t.open({ linked: cedar.pin });
    const voter = run.world.voter();
    const earlier = await run.world.admit(voter, [1, 1]);
    run.world.at("closed");
    await run.send({ type: "start" });
    await run.send({ type: "receipt.recover" });
    await run.send(unlocking(voter));
    const receipt = run.on("receipt");
    assert.deepEqual(
      {
        origin: receipt.origin,
        step: receipt.step,
        markNew: receipt.markNew,
        tracker: receipt.tracker,
        unsaved: receipt.unsaved,
      },
      { origin: "recovered", step: null, markNew: false, tracker: earlier[3], unsaved: "receipt" },
    );

    const none = t.open({ linked: cedar.pin });
    none.world.at("closed");
    await none.send({ type: "start" });
    await none.send({ type: "receipt.recover" });
    await none.send(unlocking(none.world.voter()));
    const empty = none.on("no-ballot");
    assert.equal(empty.step, null);
    await none.send({ type: "election.return" });
    none.on("closed");
  }),
];
