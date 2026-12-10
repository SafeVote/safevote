/* What each screen takes, one intent of every kind, and a way to every screen. The cases that
   look at the session from outside, without a journey in mind, are built on these. */
import type { Intent, Screen, State } from "../../remote/client/logic/state.ts";
import type { Picked } from "../../ui/session.ts";
import { cedar, maple, type Voter, type World } from "./fakes.ts";
import {
  asked,
  mark,
  marking,
  opened,
  received,
  reviewing,
  unlocking,
  type Bench,
  type Run,
} from "./harness.ts";

type Kind = Intent["type"];

/**
 * The intents a screen takes, apart from the choice of a task, which every screen takes. This is
 * what the views send, written down once more from their side.
 */
export function offered(state: State): readonly Kind[] {
  switch (state.screen) {
    case "home":
      return state.offline ? [] : ["election.find", "code.import", "field.edit"];
    case "opening":
    case "sending":
      return [];
    case "open-failed":
      return state.reason === "mismatch" ? ["code.enter"] : ["election.reload", "code.enter"];
    case "early":
      return ["election.reload", "election.leave"];
    case "closed":
      return ["receipt.recover", "election.leave"];
    case "open":
      return ["election.confirm", "election.leave"];
    case "unlock":
      return state.passkey === "saved"
        ? ["key.open", "election.return", "field.edit", "passkey.use", "passkey.forget"]
        : ["key.open", "election.return", "field.edit"];
    case "passkey":
      return ["passkey.save", "passkey.skip"];
    case "mark":
      return ["ballot.mark", "ballot.review"];
    case "review":
      return ["ballot.edit", "ballot.cast", "draft.check"];
    case "draft-failed":
    case "no-ballot":
      return ["election.return"];
    case "saved":
      if (state.cause.code === "waiting") return ["receipt.fetch"];
      return state.cause.code === "revision-conflict"
        ? ["ballot.forget"]
        : ["ballot.resend", "ballot.forget"];
    case "pending":
      return ["receipt.fetch"];
    case "damaged":
      return ["ballot.forget"];
    case "receipt":
      return state.markNew
        ? ["receipt.save", "election.leave", "ballot.begin"]
        : ["receipt.save", "election.leave"];
    case "check":
      return state.selected
        ? ["result.check", "code.import", "field.edit", "receipt.deselect"]
        : ["result.check", "code.import", "field.edit"];
    case "result":
      return state.saveReceipt ? ["result.another", "receipt.save"] : ["result.another"];
    case "enroll":
      return ["key.create", "field.edit"];
    case "backup":
      return ["key.save"];
  }
  return state satisfies never;
}

/** One intent of every kind. A kind that is missing here does not compile. */
export type Examples = { readonly [Type in Kind]: Extract<Intent, { readonly type: Type }> };
/** One intent of every kind, each with something plausible to carry. */
export function examples(voter: Voter, file: Picked): Examples {
  return {
    start: { type: "start" },
    "history.moved": { type: "history.moved" },
    "task.choose": { type: "task.choose", task: "verify" },
    "question.stay": { type: "question.stay" },
    "question.proceed": { type: "question.proceed" },
    "field.edit": { type: "field.edit", field: "code" },
    "code.import": { type: "code.import", file },
    "election.find": { type: "election.find", code: cedar.pin },
    "election.reload": { type: "election.reload" },
    "code.enter": { type: "code.enter" },
    "election.confirm": { type: "election.confirm" },
    "election.return": { type: "election.return" },
    "election.leave": { type: "election.leave" },
    "receipt.recover": { type: "receipt.recover" },
    "key.open": { type: "key.open", file: voter.picked, passphrase: voter.passphrase },
    "passkey.use": { type: "passkey.use" },
    "passkey.forget": { type: "passkey.forget" },
    "passkey.save": { type: "passkey.save" },
    "passkey.skip": { type: "passkey.skip" },
    "ballot.mark": { type: "ballot.mark", contest: 0, choice: 0 },
    "ballot.review": { type: "ballot.review" },
    "ballot.edit": { type: "ballot.edit", contest: null },
    "draft.check": { type: "draft.check" },
    "ballot.cast": { type: "ballot.cast" },
    "ballot.resend": { type: "ballot.resend" },
    "ballot.forget": { type: "ballot.forget" },
    "ballot.begin": { type: "ballot.begin" },
    "receipt.fetch": { type: "receipt.fetch" },
    "receipt.save": { type: "receipt.save" },
    "result.cancel": { type: "result.cancel" },
    "result.check": { type: "result.check", code: cedar.pin, receipt: null, record: null },
    "receipt.deselect": { type: "receipt.deselect", code: cedar.pin },
    "result.another": { type: "result.another" },
    "key.create": {
      type: "key.create",
      passphrase: voter.passphrase,
      repeat: voter.passphrase,
    },
    "key.save": { type: "key.save", part: "key" },
  };
}

/** A ballot that was saved and sent, and that the service gave no receipt for. */
async function unanswered(bench: Bench, arrange: (world: World) => void): Promise<Run> {
  const { run } = await reviewing(bench);
  arrange(run.world);
  await run.send({ type: "ballot.cast" });
  run.on("saved");
  return run;
}
async function closedElection(bench: Bench): Promise<Run> {
  const run = bench.open({ linked: cedar.pin });
  run.world.at("closed");
  await run.send({ type: "start" });
  return run;
}
/** The election was voted in by one voter, and its record is published. */
async function published(bench: Bench): Promise<{ readonly run: Run; readonly receipt: Picked }> {
  const run = bench.open();
  const made = await run.world.admit(run.world.voter(), [0, 0]);
  run.world.at("closed");
  run.world.publish();
  run.world.disputes.set(made[3], "outside-close");
  await run.send({ type: "start" });
  await run.send({ type: "task.choose", task: "verify" });
  return { run, receipt: run.world.file("receipt.json", JSON.stringify(made)) };
}

/** A way to every screen. A screen that is missing here does not compile. */
export const reaches: Readonly<Record<Screen, (bench: Bench) => Promise<Run>>> = {
  home: (bench) => bench.start(),
  async opening(bench) {
    const run = bench.open({ linked: cedar.pin });
    const hold = run.world.hold("/election");
    // The election is never answered, so the page stays on the screen that waits for it.
    void run.session.send({ type: "start" });
    await hold.reached;
    return run;
  },
  "open-failed": (bench) => bench.start({ linked: maple.pin }),
  async early(bench) {
    const run = bench.open({ linked: cedar.pin });
    run.world.at("early");
    await run.send({ type: "start" });
    return run;
  },
  closed: closedElection,
  open: (bench) => opened(bench),
  unlock: (bench) => asked(bench),
  async passkey(bench) {
    const run = await asked(bench, { passkeys: true });
    await run.send(unlocking(run.world.voter()));
    return run;
  },
  mark: async (bench) => (await marking(bench)).run,
  review: async (bench) => (await reviewing(bench)).run,
  async "draft-failed"(bench) {
    const { run } = await marking(bench);
    run.world.sealWrong = true;
    await mark(run);
    await run.send({ type: "ballot.review" });
    await run.send({ type: "draft.check" });
    run.logged();
    return run;
  },
  async sending(bench) {
    const { run } = await reviewing(bench);
    const hold = run.world.hold("/cast");
    // The ballot is never answered, so the page stays on the screen that says it is on its way.
    void run.session.send({ type: "ballot.cast" });
    await hold.reached;
    return run;
  },
  saved: (bench) =>
    unanswered(bench, (world) => {
      world.reachable = false;
    }),
  async pending(bench) {
    const run = await asked(bench);
    const voter = run.world.voter();
    run.world.archiveSlow = true;
    await run.world.admit(voter, [0, 0]);
    await run.send(unlocking(voter));
    return run;
  },
  async damaged(bench) {
    const run = await asked(bench);
    const voter = run.world.voter();
    run.world.kept.set(`${cedar.pin}.${voter.voter}`, "no ballot at all");
    await run.send(unlocking(voter));
    run.logged();
    return run;
  },
  receipt: async (bench) => (await received(bench)).run,
  async "no-ballot"(bench) {
    const run = await closedElection(bench);
    await run.send({ type: "receipt.recover" });
    await run.send(unlocking(run.world.voter()));
    return run;
  },
  async check(bench) {
    const run = await bench.start();
    await run.send({ type: "task.choose", task: "verify" });
    return run;
  },
  async result(bench) {
    const { run } = await published(bench);
    await run.send({ type: "result.check", code: cedar.pin, receipt: null, record: null });
    return run;
  },
  async enroll(bench) {
    const run = await bench.start();
    await run.send({ type: "task.choose", task: "enroll" });
    return run;
  },
  async backup(bench) {
    const run = await bench.start();
    await run.send({ type: "task.choose", task: "enroll" });
    await run.send({
      type: "key.create",
      passphrase: "a passphrase long enough",
      repeat: "a passphrase long enough",
    });
    return run;
  },
};

/** The same screens in the states that take other intents than the plain ones. */
export const variants: readonly (readonly [name: string, reach: (bench: Bench) => Promise<Run>])[] =
  [
    [
      "the first screen of a copy opened from disk",
      async (bench) => {
        const run = await bench.start({ offline: true });
        await run.send({ type: "task.choose", task: "vote" });
        return run;
      },
    ],
    [
      "a link that found no service",
      async (bench) => {
        const run = bench.open({ linked: cedar.pin });
        run.world.reachable = false;
        await run.send({ type: "start" });
        return run;
      },
    ],
    [
      "the key with a passkey kept",
      async (bench) => {
        const run = await opened(bench, { passkeys: true });
        const voter = run.world.voter();
        run.world.vaulted.set(cedar.pin, { file: voter.file, passphrase: voter.passphrase });
        await run.send({ type: "election.confirm" });
        return run;
      },
    ],
    [
      "the key after the close",
      async (bench) => {
        const run = await closedElection(bench);
        await run.send({ type: "receipt.recover" });
        return run;
      },
    ],
    [
      "a saved ballot that the archive confirms",
      (bench) =>
        unanswered(bench, (world) => {
          world.archiveSlow = true;
        }),
    ],
    [
      "a saved ballot that can never be accepted",
      (bench) =>
        unanswered(bench, (world) =>
          world.answer("/cast", world.refusal(409, "revision-conflict")),
        ),
    ],
    [
      "the receipt of a returning voter",
      async (bench) => {
        const run = await asked(bench);
        const voter = run.world.voter();
        await run.world.admit(voter, [0, 0]);
        await run.send(unlocking(voter));
        return run;
      },
    ],
    [
      "the check with a receipt selected",
      async (bench) => {
        const { run } = await received(bench);
        await run.send({ type: "receipt.save" });
        await run.send({ type: "task.choose", task: "verify" });
        return run;
      },
    ],
    [
      "a result that disputes its receipt",
      async (bench) => {
        const { run, receipt } = await published(bench);
        await run.send({ type: "result.check", code: cedar.pin, receipt, record: null });
        return run;
      },
    ],
  ];
