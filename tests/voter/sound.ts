/* Cases: what holds whatever the voter does, and whatever the device and the service do. */
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import * as samples from "../../remote/client/fixtures.ts";
import type { Ports } from "../../remote/client/logic/ports.ts";
import { faults, shapes } from "../../remote/client/logic/shape.ts";
import type { ErrorCode, Intent, Problem, Screen, State } from "../../remote/client/logic/state.ts";
import { cedar, maple, secrets, type World } from "./fakes.ts";
import {
  asked,
  everything,
  leaks,
  mark,
  marking,
  opened,
  reviewing,
  test,
  unlocking,
  type Bench,
  type Case,
  type Run,
} from "./harness.ts";
import { examples, offered, reaches, variants } from "./intents.ts";

/** A state that the type allows and that is wrong all the same, with a word of the fault it has. */
const illFormed: readonly (readonly [State, RegExp])[] = [
  [{ ...samples.home, task: "verify" }, /belongs to vote/],
  [{ ...samples.home, step: 2 }, /never step 2/],
  [{ ...samples.home, progress: { work: "sending" } }, /shows work and is not busy/],
  [
    { ...samples.home, problems: [{ field: "passphrase", reason: "bad-key" }] },
    /field passphrase, which it has not/,
  ],
  [
    { ...samples.homeCodeWrong, failure: { intent: null, code: "connection" } },
    /a failure and problems at once/,
  ],
  [{ ...samples.home, question: "leave-ballot" }, /never asks leave-ballot/],
  [{ ...samples.home, unsaved: "ballot" }, /never loses/],
  [
    { ...samples.home, attention: { turn: 0, to: { part: "heading" } } },
    /attention was not called/,
  ],
  [
    { ...samples.home, attention: { turn: 9, to: { part: "field", field: "passphrase" } } },
    /attention is called to field passphrase/,
  ],
  [{ ...samples.opening, busy: false, progress: null }, /no work under way/],
  [
    { ...samples.unlockPasskeyOffered, question: "remove-saved-key" },
    /a saved key that is not there/,
  ],
  [{ ...samples.unlockWrongPassphrase, step: null }, /step does not fit its purpose/],
  [{ ...samples.markMarked, unsaved: null }, /does not fit its marks/],
  [{ ...samples.markMarked, marks: [9, 0] }, /mark 0 is no choice/],
  [{ ...samples.markMarked, marks: [0] }, /not one mark for each contest/],
  [{ ...samples.markLeaving, unsaved: null }, /with nothing to lose/],
  [{ ...samples.review, unsaved: null }, /would lose nothing/],
  [{ ...samples.savedWaiting, step: 4 }, /step does not fit its cause/],
  [{ ...samples.receipt, savedAs: "receipt.json" }, /a receipt that is saved/],
  [{ ...samples.receipt, markNew: true }, /only a returning voter/],
  [{ ...samples.resultCounted, saveReceipt: true }, /does not dispute/],
  [{ ...samples.resultCounted, savedAs: "receipt.json" }, /unavailable receipt/],
  [{ ...samples.backup, unsaved: "files" }, /does not fit the files/],
  [Object.assign({}, samples.home, { extra: 1 }), /extra is no field/],
];

/** Where a failure of one code is shown. */
type Where =
  /** Beside the control that sent the intent. */
  | { readonly as: "failure"; readonly screen: Screen; readonly intent: Intent["type"] }
  /** At a field, or at a contest of the ballot. */
  | { readonly as: "problem"; readonly screen: Screen; readonly field: Problem["field"] }
  /** As the cause of a saved ballot that has no receipt. */
  | { readonly as: "saved" }
  /** On a screen of its own. */
  | { readonly as: "screen"; readonly screen: Screen };
interface Arises {
  readonly where: Where;
  /** Brings the failure about. */
  readonly bring: (bench: Bench) => Promise<Run>;
}
const statusAnswers =
  (answer: (world: World) => ReturnType<World["reply"]>) =>
  async (bench: Bench): Promise<Run> => {
    const run = await asked(bench);
    run.world.answer("/status", answer(run.world));
    await run.send(unlocking(run.world.voter()));
    return run;
  };
const castWhen =
  (arrange: (world: World) => void) =>
  async (bench: Bench): Promise<Run> => {
    const { run } = await reviewing(bench);
    arrange(run.world);
    await run.send({ type: "ballot.cast" });
    return run;
  };
const keptKey =
  (part: "unlock" | "forget", cause: string) =>
  async (bench: Bench): Promise<Run> => {
    const run = await opened(bench, { passkeys: true });
    const voter = run.world.voter();
    run.world.vaulted.set(cedar.pin, { file: voter.file, passphrase: voter.passphrase });
    await run.send({ type: "election.confirm" });
    run.world.vaultFails[part] = Error(cause);
    await run.send({ type: part === "unlock" ? "passkey.use" : "passkey.forget" });
    if (part === "forget") await run.send({ type: "question.proceed" });
    return run;
  };
const keyOpened =
  (file: "right" | "none", passphrase: "right" | "wrong" | "none") =>
  async (bench: Bench): Promise<Run> => {
    const run = await asked(bench);
    const voter = run.world.voter();
    await run.send({
      type: "key.open",
      file: file === "none" ? null : voter.picked,
      passphrase: passphrase === "none" ? "" : passphrase === "right" ? voter.passphrase : "wrong",
    });
    return run;
  };
const found =
  (code: string, arrange: (world: World) => void = () => undefined) =>
  async (bench: Bench): Promise<Run> => {
    const run = await bench.start();
    arrange(run.world);
    await run.send({ type: "election.find", code });
    return run;
  };
const keyMade =
  (passphrase: string, repeat: string, arrange: (world: World) => void = () => undefined) =>
  async (bench: Bench): Promise<Run> => {
    const run = await bench.start();
    await run.send({ type: "task.choose", task: "enroll" });
    arrange(run.world);
    await run.send({ type: "key.create", passphrase, repeat });
    return run;
  };
/**
 * Where every failure the catalogue has words for comes from, and where it leads. A code that is
 * missing here does not compile.
 */
const arises: Readonly<Record<ErrorCode, Arises>> = {
  "election-pin-mismatch": {
    where: { as: "problem", screen: "home", field: "code" },
    bring: found(maple.pin),
  },
  "unknown-key": {
    where: { as: "failure", screen: "unlock", intent: "key.open" },
    async bring(bench) {
      const run = await asked(bench);
      await run.send(unlocking(run.world.voter(false)));
      return run;
    },
  },
  "outside-window": {
    where: { as: "saved" },
    bring: castWhen((world) => world.answer("/cast", world.refusal(410, "outside-window"))),
  },
  "revision-conflict": {
    where: { as: "saved" },
    bring: castWhen((world) => world.answer("/cast", world.refusal(409, "revision-conflict"))),
  },
  unavailable: {
    where: { as: "failure", screen: "check", intent: "result.check" },
    async bring(bench) {
      const run = await bench.start();
      await run.send({ type: "task.choose", task: "verify" });
      run.world.answer("/election", Error("connection"));
      await run.send({ type: "result.check", code: cedar.pin, receipt: null, record: null });
      return run;
    },
  },
  "passphrase-too-short": {
    where: { as: "problem", screen: "enroll", field: "new-passphrase" },
    bring: keyMade("too short", "too short"),
  },
  "passkey-unsupported": {
    where: { as: "failure", screen: "unlock", intent: "passkey.use" },
    bring: keptKey("unlock", "passkey-unsupported"),
  },
  "passkey-cancelled": {
    where: { as: "failure", screen: "passkey", intent: "passkey.save" },
    async bring(bench) {
      const run = await asked(bench, { passkeys: true });
      await run.send(unlocking(run.world.voter()));
      run.world.vaultFails.save = Error("passkey-cancelled");
      await run.send({ type: "passkey.save" });
      return run;
    },
  },
  "passkey-missing": {
    where: { as: "failure", screen: "unlock", intent: "passkey.use" },
    bring: keptKey("unlock", "passkey-missing"),
  },
  "passkey-unavailable": {
    where: { as: "failure", screen: "unlock", intent: "passkey.forget" },
    bring: keptKey("forget", "the store of the device is locked"),
  },
  "passkey-mismatch": {
    where: { as: "failure", screen: "unlock", intent: "passkey.use" },
    bring: keptKey("unlock", "passkey-mismatch"),
  },
  "invalid-receipt": {
    where: { as: "saved" },
    bring: castWhen((world) => {
      world.receipts = "unsigned";
    }),
  },
  "wrong-receipt": {
    where: { as: "saved" },
    bring: castWhen((world) => {
      world.receipts = "other";
    }),
  },
  "bad-key": {
    where: { as: "problem", screen: "unlock", field: "passphrase" },
    bring: keyOpened("right", "wrong"),
  },
  "bad-code": {
    where: { as: "problem", screen: "home", field: "code" },
    bring: found("no code"),
  },
  "invalid-randomness": {
    where: { as: "failure", screen: "mark", intent: "ballot.review" },
    async bring(bench) {
      const { run } = await marking(bench);
      await mark(run);
      run.world.boxFails.prepare = Error("invalid-randomness");
      await run.send({ type: "ballot.review" });
      return run;
    },
  },
  "invalid-draft": {
    where: { as: "screen", screen: "draft-failed" },
    bring: reaches["draft-failed"],
  },
  connection: {
    where: { as: "failure", screen: "home", intent: "election.find" },
    bring: found(cedar.pin, (world) => {
      world.reachable = false;
    }),
  },
  retry: {
    where: { as: "saved" },
    bring: castWhen((world) => {
      world.reachable = false;
    }),
  },
  "local-storage": {
    where: { as: "failure", screen: "review", intent: "ballot.cast" },
    bring: castWhen((world) => {
      world.storage.write = false;
    }),
  },
  record: {
    where: { as: "failure", screen: "check", intent: "result.check" },
    async bring(bench) {
      const run = bench.open();
      await run.world.admit(run.world.voter(), [0, 0]);
      run.world.at("closed");
      run.world.publish();
      run.world.record?.splice(1, 1);
      await run.send({ type: "start" });
      await run.send({ type: "task.choose", task: "verify" });
      await run.send({ type: "result.check", code: cedar.pin, receipt: null, record: null });
      return run;
    },
  },
  "invalid-status-proof": {
    where: { as: "failure", screen: "unlock", intent: "key.open" },
    bring: statusAnswers((world) => world.refusal(403, "invalid-status-proof")),
  },
  "status-expired": {
    where: { as: "failure", screen: "unlock", intent: "key.open" },
    bring: statusAnswers((world) => world.refusal(403, "status-expired")),
  },
  "invalid-status": {
    where: { as: "failure", screen: "unlock", intent: "key.open" },
    bring: statusAnswers((world) => world.reply(200, "yes")),
  },
  "key-file": {
    where: { as: "problem", screen: "unlock", field: "key-file" },
    bring: keyOpened("none", "right"),
  },
  "receipt-file": {
    where: { as: "problem", screen: "check", field: "receipt-file" },
    async bring(bench) {
      const run = await bench.start();
      await run.send({ type: "task.choose", task: "verify" });
      await run.send({
        type: "result.check",
        code: cedar.pin,
        receipt: run.world.file("notes.txt", "no receipt"),
        record: null,
      });
      return run;
    },
  },
  "record-file": {
    where: { as: "problem", screen: "check", field: "record-file" },
    async bring(bench) {
      const run = await bench.start({ offline: true });
      await run.send({ type: "result.check", code: cedar.pin, receipt: null, record: null });
      return run;
    },
  },
  "different-passphrases": {
    where: { as: "problem", screen: "enroll", field: "repeat-passphrase" },
    bring: keyMade("a passphrase long enough", "another passphrase"),
  },
  "short-pass": {
    where: { as: "problem", screen: "unlock", field: "passphrase" },
    bring: keyOpened("right", "none"),
  },
  "missing-choice": {
    where: { as: "problem", screen: "mark", field: "contest" },
    async bring(bench) {
      const run = await reaches.mark(bench);
      await run.send({ type: "ballot.review" });
      return run;
    },
  },
  "corrupt-pending": { where: { as: "screen", screen: "damaged" }, bring: reaches.damaged },
  busy: {
    where: { as: "failure", screen: "unlock", intent: "key.open" },
    bring: statusAnswers((world) => world.refusal(503, "busy")),
  },
  fallback: {
    where: { as: "failure", screen: "enroll", intent: "key.create" },
    bring: keyMade("a passphrase long enough", "a passphrase long enough", (world) => {
      world.boxFails.register = Error("no randomness to be had");
    }),
  },
};

/** Ports that fail on every call once `broken` says so: each one throws where it stands. */
function failing(ports: Ports, broken: () => boolean): Ports {
  const wrap = <Port extends object>(port: Port): Port =>
    new Proxy(port, {
      get(target, name, receiver): unknown {
        const part: unknown = Reflect.get(target, name, receiver);
        if (typeof part !== "function") return part;
        return (...given: unknown[]): unknown => {
          if (broken()) throw Error("the device fell over");
          return Reflect.apply(part, target, given);
        };
      },
    });
  return {
    service: wrap(ports.service),
    saved: wrap(ports.saved),
    clock: wrap(ports.clock),
    box: wrap(ports.box),
    verifier: wrap(ports.verifier),
    count: wrap(ports.count),
    vault: wrap(ports.vault),
    files: wrap(ports.files),
    history: wrap(ports.history),
    log: wrap(ports.log),
  };
}

/** Every way to a screen, by name. The second part is the screen it must end on, where it is one. */
type Place = readonly [name: string, reach: (bench: Bench) => Promise<Run>, named: boolean];
const places: readonly Place[] = [
  ...Object.entries(reaches).map(([screen, reach]): Place => [screen, reach, true]),
  ...variants.map(([name, reach]): Place => [name, reach, false]),
];

export const sound: readonly Case[] = [
  test("every sample state is well-formed, survives JSON and holds nothing planted", async () => {
    const all = Object.entries(samples);
    assert.ok(all.length >= 72);
    for (const [name, state] of all) {
      assert.deepEqual(faults(state), [], name);
      assert.deepEqual(JSON.parse(JSON.stringify(state)), state, name);
      assert.deepEqual(leaks(state), [], name);
    }
  }),

  test("every screen has a sample state, and every sample state has a story", async () => {
    const sampled = new Set<string>(Object.values(samples).map((state) => state.screen));
    for (const screen of Object.keys(shapes))
      assert.ok(sampled.has(screen), `${screen} has no sample`);
    const folder = join(import.meta.dirname, "../../ui/storybook/stories/voter");
    const drawn = new Set<string>();
    for (const file of readdirSync(folder)) {
      if (!file.endsWith(".stories.tsx")) continue;
      for (const [, name] of readFileSync(join(folder, file), "utf8").matchAll(
        /\bsample\((\w+)\)/g,
      ))
        if (name !== undefined) drawn.add(name);
    }
    for (const name of Object.keys(samples)) assert.ok(drawn.has(name), `${name} has no story`);
  }),

  test("a state that the type allows and the table forbids is found at fault", async () => {
    for (const [state, fault] of illFormed) {
      const lines = faults(state);
      assert.ok(
        lines.some((line) => fault.test(line)),
        `${String(fault)} is not among ${JSON.stringify(lines)}`,
      );
      // Each line names the screen it is about.
      for (const line of lines) assert.ok(line.startsWith(`${state.screen}: `), line);
    }
  }),

  test("a planted value is found wherever it hides in a state or in a line of the log", async () => {
    assert.deepEqual(leaks({ a: [{ b: `x${secrets.key}y` }] }), ["key"]);
    assert.deepEqual(leaks(new Map([["kept", new Set([secrets.passphrase])]])), ["passphrase"]);
    // The words of a failure, and whatever it was caused by, however deep.
    assert.deepEqual(leaks(Error(`"${secrets.draft}-1-0" is not valid JSON`)), ["draft"]);
    assert.deepEqual(
      leaks(Error("failed", { cause: { deep: [BigInt(secrets.opening + "007")] } })),
      ["opening"],
    );
    assert.deepEqual(leaks({ fine: "nothing here", count: 12n, when: 1796659200 }), []);
    const loop: { self?: unknown } = {};
    loop.self = loop;
    assert.deepEqual(leaks(loop), []);
    assert.ok(everything({ a: 1n }).includes("1"));
  }),

  test("the key, the passphrase, the sealed ballot and its randomness reach no state and no line of the log", async (t) => {
    const run = await asked(t, { passkeys: true });
    const voter = run.world.voter();
    // Whatever fails on the way is reported and written down, and that too holds none of them.
    await run.send({
      type: "key.open",
      file: voter.picked,
      passphrase: `${voter.passphrase}-mistyped`,
    });
    // A file this short is quoted whole by the failure to read it.
    await run.send({
      type: "key.open",
      file: run.world.file("scribbled.json", `x${secrets.key}`),
      passphrase: voter.passphrase,
    });
    await run.send(unlocking(voter));
    await run.send({ type: "passkey.save" });
    await mark(run);
    await run.send({ type: "ballot.review" });
    // The session drops nonce references after the check. Observe the
    // synthetic marker at the port boundary, before those rows are cleared.
    const box = run.world.ports.box;
    const check = box.challengeDraft;
    let openingAtCheck = "";
    box.challengeDraft = (...args) => {
      openingAtCheck = everything(args[1].openings);
      return check(...args);
    };
    await run.send({ type: "draft.check" });
    await run.send({ type: "ballot.review" });
    run.world.answer("/cast", run.world.refusal(500, "exploded"));
    await run.send({ type: "ballot.cast" });
    run.on("saved");

    // The page is loaded again, and the copy on the device is no ballot any more. A text this
    // short is quoted whole by the failure to read it.
    const kept = [...run.world.kept.entries()][0];
    assert.ok(kept);
    run.world.kept.set(kept[0], `${secrets.draft}-x`);
    const next = await t.again(run);
    await next.send({ type: "election.confirm" });
    await next.send({ type: "passkey.use" });
    next.on("damaged");
    // Loaded once more, with the copy as it was: the ballot goes out and its receipt comes.
    run.world.kept.set(kept[0], kept[1]);
    const last = await t.again(next);
    await last.send({ type: "election.confirm" });
    await last.send({ type: "passkey.use" });
    await last.send({ type: "ballot.resend" });
    await last.send({ type: "receipt.save" });
    last.on("receipt");

    // A new key, with a passphrase the voter chose.
    await last.send({ type: "task.choose", task: "enroll" });
    const chosen = `${secrets.passphrase}-of-a-new-key`;
    await last.send({ type: "key.create", passphrase: chosen, repeat: `${chosen}-mistyped` });
    await last.send({ type: "key.create", passphrase: chosen, repeat: chosen });
    await last.send({ type: "key.save", part: "key" });
    await last.send({ type: "key.save", part: "public-key" });
    last.on("backup");

    // Each of the four was in play: the ports were handed them.
    const handled = everything([
      openingAtCheck,
      run.world.calls,
      [...run.world.vaulted.values()],
      run.world.handed,
    ]);
    for (const [name, planted] of Object.entries(secrets))
      assert.ok(handled.includes(planted), `the planted ${name} was never in play`);
    // The answer nobody expected and the copy that could not be read were written down.
    const lines = run.world.logged();
    assert.deepEqual(
      lines.map((line) => line.kind),
      ["defect", "refusal"],
    );
    for (const line of lines) assert.deepEqual(leaks(line.cause), []);
    const states = [...run.states, ...next.states, ...last.states];
    assert.ok(states.length > 60);
    for (const state of states) assert.deepEqual(leaks(state), [], state.screen);
  }),

  test("every failure the catalogue has words for leads to its field, its button, its cause or its screen", async (t) => {
    for (const [code, lead] of Object.entries(arises)) {
      const run = await lead.bring(t);
      run.logged();
      const state = run.state();
      assert.deepEqual(
        { busy: state.busy, question: state.question },
        { busy: false, question: null },
        code,
      );
      const where = lead.where;
      if (where.as === "saved") {
        assert.equal(run.on("saved").cause.code, code);
        continue;
      }
      assert.equal(state.screen, where.screen, code);
      if (where.as === "failure") {
        assert.deepEqual(state.failure, { intent: where.intent, code }, code);
        assert.deepEqual(state.attention.to, { part: "failure" }, code);
        assert.deepEqual(state.problems, [], code);
      }
      if (where.as === "problem") {
        assert.ok(
          state.problems.some((one) => one.field === where.field && one.reason === code),
          code,
        );
        assert.equal(state.failure, null, code);
      }
    }
  }),

  test("every screen is reached by the session, and an intent it does not offer changes nothing", async (t) => {
    for (const [name, reach, named] of places) {
      const run = await reach(t);
      const state = run.state();
      if (named) assert.equal(state.screen, name);
      const all = examples(run.world.voter(), run.world.file("code.txt", cedar.pin));
      const takes = new Set<string>([...offered(state), "task.choose"]);
      const calls = run.world.calls.length,
        emitted = run.states.length;
      for (const [kind, intent] of Object.entries(all)) {
        if (takes.has(kind)) continue;
        assert.equal(await run.session.send(intent), state, `${name}: ${kind}`);
      }
      assert.equal(run.world.calls.length, calls, name);
      assert.equal(run.states.length, emitted, name);
      assert.equal(run.state(), state, name);
    }
  }),

  test("when everything the session reaches fails at once, every intent still resolves with a sound state", async (t) => {
    let broken = false;
    const open: Bench["open"] = (options) =>
      t.open(options, (world) => failing(world.ports, () => broken));
    const bench: Bench = {
      open,
      async start(options) {
        const run = open(options);
        await run.send({ type: "start" });
        return run;
      },
      again: (earlier) => t.again(earlier),
    };
    for (const [name, reach] of places) {
      // On these two the page waits for an answer that this case never gives.
      if (name === "opening" || name === "sending") continue;
      broken = false;
      const run = await reach(bench);
      const all = examples(run.world.voter(), run.world.file("code.txt", cedar.pin));
      run.logged();
      broken = true;
      for (const intent of [...Object.values(all), ...Object.values(all)]) {
        const state = await run.session.send(intent);
        assert.equal(state.busy && state.question === null, false, `${name}: ${intent.type}`);
        assert.deepEqual(run.violations, [], `${name}: ${intent.type}`);
      }
      await run.travel(-1);
      await run.visit(maple.pin);
      assert.equal(run.state().busy && run.state().question === null, false, name);
    }
  }),

  test("a start that fails outright is written down, opens nothing and can be asked for again", async (t) => {
    let broken = false;
    // The log is spared, so that what is written down can be read.
    const run = t.open({}, (world) => ({
      ...failing(world.ports, () => broken),
      log: world.ports.log,
    }));
    const locked = run.state();
    broken = true;
    assert.equal(await run.session.send({ type: "start" }), locked);
    assert.deepEqual(
      run.logged().map((line) => line.kind),
      ["defect"],
    );
    assert.deepEqual(run.states, []);
    broken = false;
    await run.send({ type: "start" });
    assert.equal(run.on("home").busy, false);
  }),

  test("a second intent sent while the first is under way is not taken", async (t) => {
    const run = await t.start();
    const first = run.session.send({ type: "election.find", code: cedar.pin });
    const second = run.session.send({ type: "election.find", code: maple.pin });
    const third = run.session.send({ type: "task.choose", task: "enroll" });
    // The later ones resolve at once, with the state as it is while the first one works.
    const during = await second;
    assert.deepEqual(
      { screen: during.screen, busy: during.busy, progress: during.progress },
      { screen: "home", busy: true, progress: { work: "checking-code" } },
    );
    assert.equal(await third, during);
    await run.rest(first);
    assert.equal(run.on("open").code, cedar.pin);
    assert.equal(run.world.called("service /election").length, 1);
  }),

  test("a listener that fails does not stop the session, and one that left hears nothing more", async (t) => {
    const run = await t.start();
    let heard = 0;
    const leave = run.session.subscribe(() => {
      heard++;
      throw Error("the view fell over");
    });
    await run.send({ type: "election.find", code: cedar.pin });
    run.on("open");
    assert.ok(heard > 0);
    const lines = run.logged();
    assert.equal(lines.length, heard);
    assert.ok(lines.every((line) => line.kind === "defect"));
    leave();
    const before = heard;
    await run.send({ type: "election.confirm" });
    run.on("unlock");
    assert.equal(heard, before);
  }),
];
