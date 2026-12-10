// Drive the real session across each asynchronous boundary. Browser tests
// supply the actual Lean workers, signing device and encrypted retry store.
import assert from "node:assert/strict";
import { setImmediate } from "node:timers/promises";
import type { Pending } from "../ui/format2-voter/retry.ts";
import { voterSession, type State } from "../ui/format2-voter/session.ts";
import { readPresentation } from "../ui/draft/session.ts";
import { draftFixture } from "./draft-fixture.ts";

const sample = draftFixture();
const { root, size } = readPresentation(sample.presentation);
const file = new File([], "test");
const pins = { definition: sample.pin.toString("hex"), election: sample.code.toString("hex") };
const input = {
  pin: sample.pin,
  code: sample.code,
  handle: sample.handle,
  evidence: sample.evidence,
  credential: sample.credential,
};
const tracker = Buffer.alloc(32, 1);
const head = { size, root };
const packet = { head, tracker, submission: sample.submission };
const receipt = {
  pin: pins.definition,
  code: pins.election,
  tracker: tracker.toString("hex"),
  revision: 2,
};
const opening = ["open", "read", "current", "reissue", "present"] as const;
const sealing = ["prepare", "digest", "signature", "finish", "save"] as const;
const sending = ["cast", "verify", "clear"] as const;
const steps = [...opening, ...sealing, ...sending];
type Step = (typeof steps)[number];
type Failure = Step | "wrong-position" | "wrong-size" | "wrong-revision";

function harness(pause?: Step) {
  const events: string[] = [];
  const screens: State[] = [];
  const downloads: { name: string; bytes: Buffer }[] = [];
  const choices: State["choice"][] = [];
  const saved = new Map<File, Pending>();
  const casts: unknown[] = [];
  const checks: Uint8Array[] = [];
  const gate = Promise.withResolvers<void>();
  const host: { failure?: Failure; primary?: boolean; revision?: number } = {};
  async function step(name: Step) {
    events.push(name);
    if (pause === name) {
      pause = undefined;
      await gate.promise;
    }
    if (host.failure === name) throw Error(name === "verify" ? "host.tracker-mismatch" : name);
  }
  const actions = voterSession(
    {
      async open(assignment) {
        await step("open");
        return {
          pins,
          input,
          prior: host.primary ? null : { credential: sample.credential, evidence: sample.evidence },
          retry: {
            async read() {
              await step("read");
              return structuredClone(saved.get(assignment));
            },
            async save(item) {
              await step("save");
              saved.set(assignment, structuredClone(item));
            },
            async clear(item) {
              await step("clear");
              assert.deepEqual(structuredClone(item), saved.get(assignment));
              saved.delete(assignment);
            },
            close() {
              events.push("close:" + assignment.name);
            },
          },
        };
      },
      async current() {
        await step("current");
        return { head, history: sample.evidence };
      },
      async present() {
        await step("present");
        return sample.presentation;
      },
      async cast(scope, expected, submission) {
        casts.push(structuredClone({ scope, expected, submission }));
        await step("cast");
        return sample.evidence;
      },
      download(bytes, name) {
        downloads.push({ name, bytes: Buffer.from(bytes) });
      },
      async digest() {
        await step("digest");
        return "01".repeat(32);
      },
      async signature() {
        await step("signature");
        return sample.signature;
      },
      client: {
        async checkReissue() {
          await step("reissue");
        },
        async prepare(_, choice, sign) {
          choices.push(choice);
          await step("prepare");
          await sign(sample.review);
          await step("finish");
          return { submission: sample.submission, tracker };
        },
        async verifyRecording(_, expected) {
          checks.push(Uint8Array.from(expected));
          await step("verify");
          return {
            root,
            size: host.failure === "wrong-size" ? size + 2 : size + 1,
            position: host.failure === "wrong-position" ? size - 1 : size,
            revision: host.revision ?? (host.failure === "wrong-revision" ? 1 : 2),
            tracker: receipt.tracker,
          };
        },
        async verifyDisposition() {
          throw Error("unexpected");
        },
        async verifyTally() {
          throw Error("unexpected");
        },
      },
    },
    (state) => {
      assert.deepEqual(JSON.parse(JSON.stringify(state)), state);
      screens.push(state);
    },
  );
  function current() {
    const state = screens.at(-1);
    assert(state);
    return state;
  }
  async function begin(assignment = file, choice: "yes" | "no" | null = null) {
    actions.open(assignment);
    actions.open(assignment);
    await setImmediate();
    actions.select(choice);
    actions.review();
    actions.prepare();
    actions.prepare();
    await setImmediate();
  }
  async function submit() {
    actions.sign(file);
    actions.sign(file);
    actions.retry();
    await setImmediate();
  }
  return {
    actions,
    current,
    screens,
    events,
    choices,
    downloads,
    begin,
    submit,
    gate,
    saved,
    casts,
    checks,
    host,
  };
}

// Unanswered and intentionally blank take different paths, even after editing.
{
  const { actions, current, screens, choices, events, downloads, submit } = harness();
  actions.open(file);
  await setImmediate();
  assert.equal(current().choice, "unset");
  actions.review();
  actions.prepare();
  assert.equal(current().phase, "choose");
  actions.select("yes");
  actions.review();
  actions.select("no");
  assert.equal(current().choice, "yes");
  actions.edit();
  assert.equal(current().choice, "yes");
  actions.select(null);
  actions.review();
  assert.equal(current().phase, "review");
  assert.equal(current().choice, null);
  actions.prepare();
  await setImmediate();
  assert.equal(current().phase, "sign");
  assert.equal(current().choice, "unset");
  actions.request();
  assert.deepEqual(downloads.pop(), { name: "safevote-test-request.bin", bytes: sample.review });
  await submit();
  assert.deepEqual(events, [...steps, "close:test"]);
  assert.deepEqual(choices, [null]);
  assert.equal(current().phase, "recorded");
  assert.equal(current().tracker, receipt.tracker);
  actions.request();
  actions.receipt();
  assert.deepEqual(downloads.pop(), {
    name: "receipt-2.json",
    bytes: Buffer.from(JSON.stringify(receipt)),
  });
  actions.reset();
  actions.receipt();
  assert.deepEqual(current(), screens[0]);
  assert.deepEqual(downloads, []);
}

// A late success or refusal must leave a newly opened signing request intact.
// An assignment that arrives after reset still owns a store that must close.
for (const stage of steps) {
  for (const reject of [false, true]) {
    const run = harness(stage);
    await run.begin(file, "yes");
    await run.submit();
    assert.equal(run.events.at(-1), stage);
    run.actions.reset();
    assert.deepEqual(run.current(), run.screens[0]);
    await run.begin(new File([], "next"), "no");
    assert.equal(run.current().phase, "sign");
    const shown = run.screens.length;
    const before = run.events.length;
    if (reject) run.gate.reject(Error("late"));
    else run.gate.resolve();
    await setImmediate();
    assert.equal(run.screens.length, shown, stage);
    assert.deepEqual(
      run.events.slice(before),
      stage === "open" && !reject ? ["close:test"] : [],
      stage,
    );
    assert.equal(
      run.events.filter((e) => e === "close:test").length,
      stage === "open" && reject ? 0 : 1,
    );
    await run.submit();
    assert.equal(run.current().phase, "recorded", stage);
    assert.equal(run.choices.at(-1), "no");
    assert.equal(run.events.at(-1), "close:next");
  }
}

for (const stage of [...opening, ...sealing]) {
  const run = harness();
  run.host.failure = stage;
  await run.begin();
  await run.submit();
  assert.deepEqual(run.current(), { ...run.screens[0], phase: "error" }, stage);
  assert.deepEqual(run.events, [
    ...steps.slice(0, steps.indexOf(stage) + 1),
    ...(stage === "open" ? [] : ["close:test"]),
  ]);
  assert.equal(run.saved.size, 0);
}

// A lost reply, rejected recording or failed conditional deletion all leave
// the original signed packet available. Retry once here and once after reopen.
for (const fault of [...sending, "wrong-size", "wrong-position", "wrong-revision"] as const) {
  const run = harness();
  run.host.failure = fault;
  await run.begin();
  await run.submit();
  const attempts = fault === "cast" ? ["cast"] : fault === "clear" ? sending : ["cast", "verify"];
  assert.deepEqual(run.events, [...opening, ...sealing, ...attempts]);
  assert.deepEqual(run.current(), { ...run.screens[0], phase: "retry" });
  assert.deepEqual(run.saved.get(file), structuredClone(packet));
  run.actions.receipt();
  run.actions.prepare();
  run.actions.retry();
  run.actions.retry();
  await setImmediate();
  assert.equal(run.current().phase, "retry");
  run.actions.reset();
  run.actions.open(file);
  await setImmediate();
  assert.equal(run.current().phase, "retry");
  assert.deepEqual(run.downloads, []);
  delete run.host.failure;
  run.actions.retry();
  await setImmediate();
  assert.deepEqual(run.events, [
    ...opening,
    ...sealing,
    ...attempts,
    ...attempts,
    "close:test",
    "open",
    "read",
    ...sending,
    "close:test",
  ]);
  assert.deepEqual(
    run.casts,
    Array(3).fill(structuredClone({ scope: pins, expected: head, submission: packet.submission })),
  );
  assert.deepEqual(run.checks, Array(fault === "cast" ? 1 : 3).fill(Uint8Array.from(tracker)));
  assert.equal(run.saved.size, 0);
  assert.equal(run.current().phase, "recorded");
}

// A recovered primary assignment expects revision one. A replacement
// receipt must not clear it, even with the correct head and tracker.
{
  const run = harness();
  run.host.primary = true;
  run.saved.set(file, structuredClone(packet));
  run.actions.open(file);
  await setImmediate();
  run.actions.retry();
  await setImmediate();
  assert.equal(run.current().phase, "retry");
  assert.deepEqual(run.saved.get(file), structuredClone(packet));
  run.actions.receipt();
  assert.deepEqual(run.downloads, []);
  run.host.revision = 1;
  run.actions.retry();
  await setImmediate();
  assert.deepEqual(run.events, ["open", "read", "cast", "verify", ...sending, "close:test"]);
  run.actions.receipt();
  assert.deepEqual(run.downloads, [
    {
      name: "receipt-1.json",
      bytes: Buffer.from(JSON.stringify({ ...receipt, revision: 1 })),
    },
  ]);
}

console.log(
  "Hosted ballot session checked reset and reopen, explicit blanks, exact retries and receipt validation.",
);
