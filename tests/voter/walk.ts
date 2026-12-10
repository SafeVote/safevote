/* Case: long walks through the voter site. A seeded generator chooses what the voter asks for,
   sensible or not, and what the device and the service do meanwhile. After every step the state
   must be sound. A walk that fails names its seed and its last steps, and runs the same again. */
import assert from "node:assert/strict";
import { shapes } from "../../remote/client/logic/shape.ts";
import type { Field, Intent, Screen, State, Task } from "../../remote/client/logic/state.ts";
import type { Picked } from "../../ui/session.ts";
import { cedar, maple, secrets, type Answer, type Voter, type World } from "./fakes.ts";
import { test, type Bench, type Case, type Run } from "./harness.ts";
import { offered } from "./intents.ts";

type Kind = Intent["type"];

/** Numbers from 0 up to 1, the same ones for the same seed. */
function seeded(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let mixed = Math.imul(state ^ (state >>> 15), state | 1);
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61);
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
  };
}

/** One walk: the voter's device, the people who vote, and the files that lie around. */
interface Walker {
  readonly random: () => number;
  readonly run: Run;
  /** The people whose keys lie around: two who vote, one who has not, and one who is not on the roll. */
  readonly voters: readonly Voter[];
  /** The ones whose ballots also come in from other devices. */
  readonly elsewhere: readonly Voter[];
  /** Files that are no key and no receipt: a code, another code, scribbles, one that is gone, one too large. */
  readonly files: readonly Picked[];
  /** Receipts of ballots that went in from elsewhere, each with the tracker of its ballot. */
  readonly receipts: { readonly file: Picked; readonly tracker: string }[];
  record: Picked | null;
}
function pick<Item>(random: () => number, items: readonly Item[]): Item {
  const item = items[Math.floor(random() * items.length)];
  if (item === undefined) throw Error("nothing to pick from");
  return item;
}
const tasks: readonly Task[] = ["vote", "verify", "enroll"];
const fields: readonly Field[] = [
  "code",
  "key-file",
  "passphrase",
  "receipt-file",
  "record-file",
  "new-passphrase",
  "repeat-passphrase",
];
const codes: readonly string[] = [cedar.pin, cedar.pin, cedar.pin, maple.pin, "c0de", ""];

/** An intent of each kind, with something to carry that is right more often than not. */
const makers: {
  readonly [Type in Kind]: (walker: Walker) => Extract<Intent, { readonly type: Type }>;
} = {
  start: () => ({ type: "start" }),
  "history.moved": () => ({ type: "history.moved" }),
  "task.choose": ({ random }) => ({ type: "task.choose", task: pick(random, tasks) }),
  "question.stay": () => ({ type: "question.stay" }),
  "question.proceed": () => ({ type: "question.proceed" }),
  "field.edit": ({ random }) => ({ type: "field.edit", field: pick(random, fields) }),
  "code.import": ({ random, files }) => ({ type: "code.import", file: pick(random, files) }),
  "election.find": ({ random }) => ({ type: "election.find", code: pick(random, codes) }),
  "election.reload": () => ({ type: "election.reload" }),
  "code.enter": () => ({ type: "code.enter" }),
  "election.confirm": () => ({ type: "election.confirm" }),
  "election.return": () => ({ type: "election.return" }),
  "election.leave": () => ({ type: "election.leave" }),
  "receipt.recover": () => ({ type: "receipt.recover" }),
  "key.open"({ random, voters, files }) {
    const voter = pick(random, voters);
    const roll = random();
    if (roll < 0.7) return { type: "key.open", file: voter.picked, passphrase: voter.passphrase };
    if (roll < 0.8) return { type: "key.open", file: voter.picked, passphrase: "mistyped" };
    if (roll < 0.9) return { type: "key.open", file: null, passphrase: "" };
    return { type: "key.open", file: pick(random, files), passphrase: voter.passphrase };
  },
  "passkey.use": () => ({ type: "passkey.use" }),
  "passkey.forget": () => ({ type: "passkey.forget" }),
  "passkey.save": () => ({ type: "passkey.save" }),
  "passkey.skip": () => ({ type: "passkey.skip" }),
  "ballot.mark": ({ random }) => ({
    type: "ballot.mark",
    contest: Math.floor(random() * 2.2),
    choice: Math.floor(random() * 3.3),
  }),
  "ballot.review": () => ({ type: "ballot.review" }),
  "ballot.edit": ({ random }) => ({ type: "ballot.edit", contest: pick(random, [null, 0, 1, 5]) }),
  "draft.check": () => ({ type: "draft.check" }),
  "ballot.cast": () => ({ type: "ballot.cast" }),
  "ballot.resend": () => ({ type: "ballot.resend" }),
  "ballot.forget": () => ({ type: "ballot.forget" }),
  "ballot.begin": () => ({ type: "ballot.begin" }),
  "receipt.fetch": () => ({ type: "receipt.fetch" }),
  "receipt.save": () => ({ type: "receipt.save" }),
  "result.cancel": () => ({ type: "result.cancel" }),
  "result.check"({ random, files, receipts, record }) {
    const roll = random();
    const receipt =
      roll < 0.4 || receipts.length === 0
        ? null
        : roll < 0.9
          ? pick(random, receipts).file
          : pick(random, files);
    const from = random();
    return {
      type: "result.check",
      code: pick(random, codes),
      receipt,
      record: from < 0.6 ? null : from < 0.9 ? record : pick(random, files),
    };
  },
  "receipt.deselect": ({ random }) => ({ type: "receipt.deselect", code: pick(random, codes) }),
  "result.another": () => ({ type: "result.another" }),
  "key.create"({ random }) {
    const roll = random();
    const passphrase = `${secrets.passphrase}-walked`;
    if (roll < 0.7) return { type: "key.create", passphrase, repeat: passphrase };
    if (roll < 0.85) return { type: "key.create", passphrase, repeat: "another" };
    return { type: "key.create", passphrase: "short", repeat: "short" };
  },
  "key.save": ({ random }) => ({ type: "key.save", part: pick(random, ["key", "public-key"]) }),
};
const kinds: readonly Kind[] = Object.keys(makers).filter((kind): kind is Kind => kind in makers);
const make = (kind: Kind, walker: Walker): Intent => makers[kind](walker);

/** What a voter who wants to get on with it would do next on this screen. */
function onward(walker: Walker, state: State): Intent {
  const { random } = walker;
  if (state.question !== null)
    return { type: random() < 0.5 ? "question.proceed" : "question.stay" };
  switch (state.screen) {
    case "home":
      return state.offline
        ? { type: "task.choose", task: "verify" }
        : { type: "election.find", code: cedar.pin };
    case "opening":
    case "sending":
      // The page is on these only while it works, and then it takes nothing.
      return { type: "task.choose", task: "vote" };
    case "open-failed":
      return { type: state.reason === "mismatch" ? "code.enter" : "election.reload" };
    case "early":
      return { type: "election.reload" };
    case "closed":
      return { type: "receipt.recover" };
    case "open":
      return { type: "election.confirm" };
    case "unlock":
      return state.passkey === "saved" && random() < 0.5
        ? { type: "passkey.use" }
        : make("key.open", walker);
    case "passkey":
      return { type: random() < 0.5 ? "passkey.save" : "passkey.skip" };
    case "mark": {
      const contest = state.marks.indexOf(null);
      if (contest === -1) return { type: "ballot.review" };
      const choices = state.contests[contest]?.choices.length ?? 1;
      return { type: "ballot.mark", contest, choice: Math.floor(random() * choices) };
    }
    case "review": {
      const roll = random();
      if (roll < 0.5) return { type: "ballot.cast" };
      return roll < 0.8 ? { type: "draft.check" } : make("ballot.edit", walker);
    }
    case "draft-failed":
    case "no-ballot":
      return { type: "election.return" };
    case "saved":
      if (state.cause.code === "waiting") return { type: "receipt.fetch" };
      return state.cause.code === "revision-conflict" || random() < 0.3
        ? { type: "ballot.forget" }
        : { type: "ballot.resend" };
    case "pending":
      return { type: "receipt.fetch" };
    case "damaged":
      return { type: "ballot.forget" };
    case "receipt":
      if (state.savedAs === null) return { type: "receipt.save" };
      return state.markNew ? { type: "ballot.begin" } : { type: "task.choose", task: "verify" };
    case "check":
      return make("result.check", walker);
    case "result":
      return { type: state.saveReceipt ? "receipt.save" : "result.another" };
    case "enroll":
      return make("key.create", walker);
    case "backup":
      if (state.keySavedAs === null) return { type: "key.save", part: "key" };
      return state.publicKeySavedAs === null
        ? { type: "key.save", part: "public-key" }
        : { type: "task.choose", task: "vote" };
  }
  return state satisfies never;
}

/** Answers a service might give in place of the right one. */
const strange = (world: World): readonly Answer[] => [
  world.refusal(503, "busy"),
  world.refusal(500, "exploded"),
  world.refusal(403, "unknown-key"),
  world.refusal(409, "revision-conflict"),
  world.refusal(410, "outside-window"),
  world.reply(200, "ok"),
  world.reply(200, null),
  world.reply(200, [1, 2, 3]),
  world.reply(202, { state: "pending" }),
  world.reply(202, {}),
  Error("connection"),
  Error("the cable was cut"),
];
/** A failure or none, at random. */
const maybe = (random: () => number, causes: readonly string[]): Error | undefined =>
  random() < 0.3 ? Error(pick(random, causes)) : undefined;

/** Something the device or the service does while the voter is busy. */
interface Disturbance {
  readonly name: string;
  /** The screens on which it matters most. It happens there more often than elsewhere. */
  readonly at: readonly Screen[];
  readonly happen: (walker: Walker) => Promise<void> | void;
}
const disturbances: readonly Disturbance[] = [
  {
    name: "the service comes or goes",
    at: ["review", "saved", "home"],
    happen({ run, random }) {
      run.world.reachable = random() < 0.5;
    },
  },
  {
    name: "the clock moves",
    at: ["open", "early", "closed", "saved"],
    happen: ({ run, random }) => run.world.at(pick(random, ["early", "open", "open", "closed"])),
  },
  {
    name: "the archive slows or catches up",
    at: ["review", "unlock", "saved", "pending"],
    happen({ run, random }) {
      run.world.archiveSlow = random() < 0.5;
      if (!run.world.archiveSlow) run.world.archiving.clear();
    },
  },
  {
    name: "the storage refuses or allows",
    at: ["review", "saved", "damaged", "receipt"],
    happen({ run, random }) {
      run.world.storage.read = random() < 0.7;
      run.world.storage.write = random() < 0.7;
      run.world.storage.remove = random() < 0.7;
    },
  },
  {
    name: "the service lies about receipts or not",
    at: ["review", "saved"],
    happen({ run, random }) {
      run.world.receipts = pick(random, ["true", "unsigned", "other"]);
    },
  },
  {
    name: "the device seals wrongly or rightly",
    at: ["mark", "unlock", "passkey"],
    happen({ run, random }) {
      run.world.sealWrong = random() < 0.6;
    },
  },
  {
    name: "the vault fails or works",
    at: ["unlock", "passkey"],
    happen({ run, random }) {
      const causes = ["passkey-cancelled", "passkey-missing", "the authenticator fell over"];
      run.world.vaultFails.has = maybe(random, causes);
      run.world.vaultFails.save = maybe(random, causes);
      run.world.vaultFails.forget = maybe(random, causes);
      run.world.vaultFails.unlock = maybe(random, causes);
      run.world.passkeys = random() < 0.7;
    },
  },
  {
    name: "the library fails or works",
    at: ["mark", "review", "enroll"],
    happen({ run, random }) {
      const causes = ["invalid-record", "out of memory"];
      run.world.boxFails.checkBody = maybe(random, causes);
      run.world.boxFails.authorize = maybe(random, causes);
      run.world.boxFails.prepare = maybe(random, causes);
      run.world.boxFails.register = maybe(random, causes);
    },
  },
  {
    name: "the service gives a strange answer next",
    at: ["review", "unlock", "saved", "pending", "check"],
    happen: ({ run, random }) =>
      run.world.answer(
        pick(random, ["/election", "/status", "/status", "/cast", "/cast", "/record"]),
        pick(random, strange(run.world)),
      ),
  },
  {
    name: "the record is published or withdrawn",
    at: ["check", "result", "closed"],
    happen(walker) {
      const world = walker.run.world;
      if (world.record !== null && walker.random() < 0.3) {
        world.record = null;
        return;
      }
      world.at("closed");
      world.publish();
      walker.record = world.file("record.ndjson", (world.record ?? []).join(""));
    },
  },
  {
    name: "someone votes from elsewhere",
    at: ["unlock", "check", "open"],
    async happen(walker) {
      const { random, run, elsewhere } = walker;
      // Often the archive has not confirmed that ballot yet.
      if (random() < 0.7) run.world.archiveSlow = true;
      try {
        const made = await run.world.admit(pick(random, elsewhere), [
          Math.floor(random() * 4),
          Math.floor(random() * 3),
        ]);
        walker.receipts.push({
          file: run.world.file("receipt.json", JSON.stringify(made)),
          tracker: made[3],
        });
      } catch {
        // The service does not take a ballot now.
      }
    },
  },
  {
    name: "a saved copy is spoiled",
    at: ["unlock"],
    happen({ run, random, voters }) {
      run.world.kept.set(
        `${cedar.pin}.${pick(random, voters).voter}`,
        pick(random, ["scribbles", "[1,2]", `${secrets.draft}-x`]),
      );
    },
  },
  {
    name: "a key is kept behind a passkey or dropped",
    at: ["open", "unlock"],
    happen({ run, random, voters }) {
      const voter = pick(random, voters);
      if (random() < 0.7)
        run.world.vaulted.set(cedar.pin, { file: voter.file, passphrase: voter.passphrase });
      else run.world.vaulted.delete(cedar.pin);
    },
  },
  {
    name: "the record disputes a receipt",
    at: ["check"],
    happen({ run, random, receipts }) {
      if (receipts.length > 0)
        run.world.disputes.set(
          pick(random, receipts).tracker,
          pick(random, ["outside-close", "slot-conflict"]),
        );
    },
  },
  {
    name: "the page hears of its moves late or at once",
    at: [],
    happen({ run, random }) {
      run.world.tellsLate = random() < 0.5;
    },
  },
  {
    name: "the service runs another election or this one",
    at: ["home"],
    happen({ run, random }) {
      run.world.election = random() < 0.25 ? maple : cedar;
    },
  },
];
/**
 * Everything works again, and voting is open as on the first day. A device that seals wrongly
 * goes on doing so, and a tab that refuses its history is not asked again.
 */
function heal(world: World): void {
  world.at("open");
  world.record = null;
  world.reachable = true;
  world.dated = true;
  world.election = cedar;
  world.storage.read = world.storage.write = world.storage.remove = true;
  world.receipts = "true";
  world.archiveSlow = false;
  world.archiving.clear();
  world.forgetAnswers();
  for (const part of ["has", "save", "forget", "unlock"] as const)
    world.vaultFails[part] = undefined;
  for (const part of ["checkBody", "authorize", "prepare", "register"] as const)
    world.boxFails[part] = undefined;
}
/** A line of the log that only a fault of the session itself can leave. */
const ownFault = (cause: unknown): boolean =>
  cause instanceof TypeError ||
  cause instanceof ReferenceError ||
  cause instanceof RangeError ||
  (cause instanceof Error && cause.message.startsWith("missing-"));

/** A cause with the place it came from, for the person who reads a failed walk. */
const told = (cause: unknown): string =>
  cause instanceof Error ? (cause.stack ?? cause.message) : String(cause);

/** One step of a walk. Returns what was done, and whether it was something the voter did. */
async function step(walker: Walker, turn: number): Promise<readonly [string, boolean]> {
  const { random, run } = walker;
  const state = run.state();
  const roll = random();
  if (turn % 120 === 119) {
    heal(run.world);
    return ["everything works again", false];
  }
  if (roll < 0.12) {
    const near = disturbances.filter((one) => one.at.includes(state.screen));
    const one = pick(random, near.length > 0 && random() < 0.6 ? near : disturbances);
    await one.happen(walker);
    return [one.name, false];
  }
  if (roll < 0.19) {
    const delta = pick(random, [-1, -1, -1, 1, 1, -2, 2, 0]);
    if (delta !== 0) {
      await run.travel(delta);
      return [`travel ${delta}`, true];
    }
    const linked = pick(random, [cedar.pin, cedar.pin, maple.pin, null, "c0de"]);
    await run.visit(linked);
    return [`visit ${String(linked).slice(0, 4)}`, true];
  }
  let intent: Intent;
  if (roll < 0.27) intent = make(pick(random, kinds), walker);
  else if (roll < 0.33) intent = make("task.choose", walker);
  else if (roll < 0.5) {
    const takes: readonly Kind[] =
      state.question === null ? offered(state) : ["question.stay", "question.proceed"];
    intent = make(takes.length > 0 ? pick(random, takes) : "task.choose", walker);
  } else intent = onward(walker, state);
  await run.send(intent);
  return [intent.type, true];
}

/** Walks until this many things were asked of the page, and adds the screens it showed to `seen`. */
async function walk(bench: Bench, seed: number, asks: number, seen: Set<string>): Promise<void> {
  const random = seeded(seed);
  const run = bench.open({
    passkeys: random() < 0.5,
    ...(random() < 0.5 ? { linked: cedar.pin } : {}),
  });
  const world = run.world;
  const elsewhere = [world.voter(), world.voter()];
  const walker: Walker = {
    random,
    run,
    voters: [...elsewhere, world.voter(), world.voter(false)],
    elsewhere,
    files: [
      world.file("code.txt", cedar.pin),
      world.file("other.txt", maple.pin),
      world.file("scribbles.txt", "scribbles"),
      world.file("gone.txt", null),
      world.file("large.txt", "x", 20000),
    ],
    receipts: [],
    record: null,
  };
  world.sealWrong = random() < 0.5;
  // One walk in four is in a tab that refuses its history from some moment on.
  const refuses = random() < 0.25 ? Math.floor(random() * 300) : -1;
  const done: string[] = ["start"];
  await run.send({ type: "start" });
  for (let turn = 0, asked = 1; asked < asks; turn++) {
    try {
      if (turn === refuses) world.historyUsable = false;
      const [name, voter] = await step(walker, turn);
      done.push(name);
      if (!voter) continue;
      asked++;
      const now = run.state();
      // Once an intent has resolved, the controls are locked only while a question waits.
      assert.equal(now.busy && now.question === null, false, "the controls stayed locked");
      for (const line of world.logged())
        assert.equal(ownFault(line.cause), false, `the session faulted: ${told(line.cause)}`);
    } catch (cause) {
      throw Error(`walk ${seed} failed at turn ${turn}, after: ${done.slice(-14).join(" > ")}`, {
        cause,
      });
    }
  }
  for (const shown of run.states) seen.add(shown.screen);
}

export const walks: readonly Case[] = [
  test("thousands of intents in any order leave a sound state after each one, and every send resolves", async (t) => {
    const seen = new Set<string>();
    for (const seed of [1, 2, 3, 4, 5, 6, 7, 8]) await walk(t, seed, 700, seen);
    // The walks went everywhere, so what holds on them holds on every screen.
    const missed = Object.keys(shapes).filter((screen) => !seen.has(screen));
    assert.deepEqual(missed, []);
  }),
];
