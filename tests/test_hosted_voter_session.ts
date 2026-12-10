// Drive failures precisely between file selection, sealing, storage and
// receipt verification. The browser integration uses the actual Lean workers.
import assert from "node:assert/strict";
import { setImmediate } from "node:timers/promises";
import { voterSession, type State } from "../ui/format2-voter/session.ts";
import { readPresentation } from "../ui/draft/session.ts";
import { draftFixture } from "./draft-fixture.ts";

const sample = draftFixture();
const { root, size } = readPresentation(sample.presentation);
const file = new File([], "test");
const tracker = Buffer.alloc(32, 1);
const input = {
  pin: sample.pin,
  code: sample.code,
  handle: sample.handle,
  evidence: sample.evidence,
  credential: sample.credential,
};
function harness(mode: "normal" | "storage" | "wrong-position" | "signature" | "late") {
  const events: string[] = [];
  const screens: State[] = [];
  const late = Promise.withResolvers<Uint8Array>();
  const actions = voterSession(
    {
      async open() {
        return {
          pins: { definition: sample.pin.toString("hex"), election: sample.code.toString("hex") },
          input,
          prior: { credential: sample.credential, evidence: sample.evidence },
          retry: {
            async read() {
              return undefined;
            },
            async save() {
              events.push("save");
              if (mode === "storage") throw Error("unavailable");
            },
            async clear() {
              events.push("clear");
            },
            close() {
              events.push("close");
            },
          },
        };
      },
      async current() {
        return { head: { size, root }, history: sample.evidence };
      },
      async present() {
        return sample.presentation;
      },
      async cast() {
        events.push("cast");
        return sample.evidence;
      },
      download() {
        events.push("download");
      },
      async digest() {
        return "01".repeat(32);
      },
      async signature() {
        events.push("import");
        if (mode === "signature") throw Error("signature");
        return mode === "late" ? late.promise : sample.signature;
      },
      client: {
        async checkReissue() {
          events.push("reissue");
        },
        async prepare(_, choice, sign) {
          assert.equal(choice, null);
          await sign(sample.review);
          return { submission: sample.submission, tracker };
        },
        async verifyRecording() {
          events.push("verify");
          return {
            root,
            size: size + 1,
            position: mode === "wrong-position" ? size - 1 : size,
            revision: 2,
            tracker: tracker.toString("hex"),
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
  const phase = () => screens.at(-1)?.phase;
  async function start() {
    actions.open(file);
    actions.open(file);
    await setImmediate();
    assert.equal(phase(), "choose");
    actions.review();
    assert.equal(phase(), "choose");
    actions.select(null);
    actions.review();
    actions.prepare();
    actions.prepare();
    await setImmediate();
    assert.equal(phase(), "sign");
    assert.equal(screens.at(-1)?.choice, "unset");
    actions.sign(file);
    actions.sign(file);
    actions.retry();
  }
  return { actions, phase, start, events, late };
}
for (const mode of ["normal", "storage", "wrong-position", "signature", "late"] as const) {
  const run = harness(mode);
  await run.start();
  if (mode === "late") {
    run.actions.reset();
    run.late.resolve(sample.signature);
  }
  await setImmediate();
  const outcomes = {
    normal: ["recorded", "save", "cast", "verify", "clear", "close"],
    storage: ["error", "save", "close"],
    "wrong-position": ["retry", "save", "cast", "verify"],
    signature: ["error", "close"],
    late: ["start", "close"],
  };
  assert.deepEqual([run.phase(), ...run.events.slice(2)], outcomes[mode]);
  assert.deepEqual(run.events.slice(0, 2), ["reissue", "import"]);
}
console.log(
  "Hosted ballot session checked late signatures, repeated actions, storage failure and receipt position.",
);
