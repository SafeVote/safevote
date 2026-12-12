// Synthetic test data only. Worker lifetimes and refusals are controlled here
// so that replies can be delivered after cancellation or restart.
import assert from "node:assert/strict";
import { setImmediate } from "node:timers/promises";
import { draftFixture } from "../../tests/draft-fixture.ts";
import { describeRules } from "../i18n/rules.ts";
import {
  readPresentation,
  createSession,
  type Ports,
  type Selection,
  type State,
} from "./session.ts";

const original = new Uint8Array(draftFixture().presentation);
const text = new TextDecoder().decode(original);
const encode = (s: string) => new TextEncoder().encode(s);
const yes = { type: "toggle", contest: "city", option: "yes" } as const;
const skip = { type: "skip", contest: "city" } as const;

function bench(overrides: Partial<Ports> = {}) {
  const calls: { bytes: Uint8Array; selections: readonly Selection[]; signal: AbortSignal }[] = [];
  const retired: number[] = [];
  const states: State[] = [];
  const session = createSession({
    present: async () => original,
    refresh: async (bytes) => bytes,
    prepare: async (bytes, selections, signal) => {
      const i = calls.push({ bytes: bytes.slice(), selections, signal });
      bytes.fill(0); // A transfer or mutation must not corrupt the next draft.
      return {
        cancel: async () => {
          retired.push(i);
        },
      };
    },
    ...overrides,
  });
  const initial = session.state();
  const stop = session.subscribe((state) => {
    assert.deepEqual(JSON.parse(JSON.stringify(state)), state);
    assert(!JSON.stringify(state).includes("definitionPin"));
    assert(Object.isFrozen(state) && Object.isFrozen(state.selections));
    states.push(state);
  });
  async function choose() {
    await session.send({ type: "start" });
    await session.send(yes);
    assert(session.state().ready);
  }
  return { ...session, initial, states, calls, retired, stop, choose };
}

{
  const b = bench();
  assert.equal(b.initial.status, "opening");
  assert.equal(await b.send(yes), b.initial);
  const loaded = await b.send({ type: "start" });
  assert.equal(loaded.status, "choosing");
  assert.equal(loaded.ballot?.title, "Example");
  assert.equal(loaded.ballot?.contests[0]?.title, "Corrected measure");
  assert.deepEqual(
    loaded.ballot?.contests[0]?.options.map((o) => o.title),
    ["no", "yes"],
  );
  assert.equal(await b.send({ type: "prepare" }), loaded);
  assert.equal(await b.send({ ...yes, option: "other" }), loaded);
  assert.equal(await b.send({ ...skip, contest: "other" }), loaded);
  await b.send({ ...yes, option: "no" });
  const picked = await b.send(yes);
  assert.equal(await b.send(yes), picked);
  const review = await b.send({ type: "prepare" });
  assert.equal(review.status, "review");
  assert.equal(review.ballot, loaded.ballot);
  assert.deepEqual(review.selections, [["city", ["yes"]]]);
  assert.equal(await b.send(skip), review);
  assert.equal(await b.send({ type: "prepare" }), review);
  assert.equal(b.calls.length, 1);
  assert.deepEqual(b.calls[0]?.selections, review.selections);
  assert.deepEqual(b.calls[0]?.bytes, original);
  const edit = await b.send({ type: "edit" });
  assert.deepEqual(edit, picked);
  assert.deepEqual(b.retired, [1]);
  assert(b.calls[0]?.signal.aborted);
  await b.send(skip);
  await b.send({ type: "prepare" });
  assert.deepEqual(b.calls[1]?.selections, [["city", []]]);
  assert.deepEqual(b.calls[1]?.bytes, original);
  const done = await b.send({ type: "confirm" });
  assert.deepEqual(done, { ...b.initial, status: "done" });
  assert.equal(await b.send({ type: "confirm" }), done);
  assert.deepEqual(b.retired, [1, 2]);
  assert(b.calls[1]?.signal.aborted);
  assert.deepEqual(await b.send({ type: "start" }), loaded);
  assert.deepEqual(
    b.states.map((s) => s.status),
    [
      "loading",
      "choosing",
      "choosing",
      "choosing",
      "preparing",
      "review",
      "retiring",
      "choosing",
      "choosing",
      "preparing",
      "review",
      "retiring",
      "refreshing",
      "done",
      "loading",
      "choosing",
    ],
  );
  b.stop();
  assert.equal(await b.send({ type: "background" }), b.initial);
  assert.equal(b.states.at(-1)?.status, "choosing");
}

// Neither canonical indices nor click order determine the screen order.
{
  const contest = {
    id: "city",
    title: "Garden",
    kind: "measure",
    canonicalIndex: 1,
    variation: "n-of-m",
    votesAllowed: "2",
    options: ["rose", "ash", "ivy"].map((id, i) => ({
      id,
      title: id,
      kind: "choice",
      candidateId: null,
      canonicalIndex: (i + 2) % 3,
    })),
  };
  const second = {
    ...contest,
    id: "mayor",
    canonicalIndex: 0,
    title: "Mayor",
    kind: "candidate",
    variation: "plurality",
    votesAllowed: "1",
    options: [
      {
        id: "filed",
        title: "Robin Lee",
        kind: "write-in",
        candidateId: "robin",
        canonicalIndex: 1,
      },
      { id: "name", title: "Alex", kind: "candidate", candidateId: "alex", canonicalIndex: 0 },
    ],
  };
  const template: unknown = JSON.parse(text);
  assert(
    template &&
      typeof template === "object" &&
      "rules" in template &&
      Array.isArray(template.rules),
  );
  const baseRules: unknown[] = template.rules;
  const bytes = encode(
    JSON.stringify({
      ...template,
      contests: [contest, second],
      rules: [
        ...baseRules
          .slice(0, 19)
          .with(14, ["write-in-modes", ["registered"]])
          .with(17, ["limits", ["2", "3", "5", "3", "0"]]),
        [
          "contest",
          "mayor",
          "plurality",
          "1",
          "1",
          "0",
          "1",
          "dl",
          "sum",
          [],
          [],
          [["0", "registered", "0"]],
          ["plurality", []],
          [],
        ],
        [
          "contest",
          "city",
          "n-of-m",
          "2",
          "0",
          "0",
          "1",
          "dl",
          "sum",
          [],
          [],
          [],
          ["plurality", []],
          [],
        ],
      ],
    }),
  );
  const b = bench({ present: async () => bytes });
  await b.send({ type: "start" });
  const loaded = b.state().ballot;
  assert(loaded?.rules.known);
  assert.deepEqual(loaded.contests[1]?.options[0], { id: "filed", title: "Robin Lee" });
  for (const [locale, policy, rule] of [
    ["en", "select those candidates by name", "registered write-in candidates"],
    ["es", "seleccionar sus nombres", "candidaturas inscritas por nominación directa"],
  ] as const) {
    const lines = describeRules(loaded.rules, locale).lines;
    assert(lines[14]?.includes(policy));
    assert(lines[19]?.includes(rule));
  }
  const rendered = new TextDecoder().decode(bytes);
  for (const [from, to] of [
    ['"candidateId":"robin"', '"candidateId":null'],
    ['"candidateId":"robin"', '"candidateId":["robin","alex"]'],
    ['"kind":"choice","candidateId":null', '"kind":"write-in","candidateId":"robin"'],
  ]) {
    assert(from && to && rendered.includes(from));
    assert.throws(() => readPresentation(encode(rendered.replace(from, to))), /presentation/);
  }
  await b.send({ ...yes, contest: "mayor", option: "filed" });
  assert(!b.state().ready);
  const toggle = (option: string) => b.send({ ...yes, option });
  await toggle("ivy");
  assert(!(await toggle("ivy")).ready);
  await toggle("ash");
  const full = await toggle("rose");
  assert.equal(await toggle("ivy"), full);
  assert.equal((await b.send({ type: "prepare" })).status, "review");
  assert.deepEqual(b.calls[0]?.selections, [
    ["city", ["rose", "ash"]],
    ["mayor", ["filed"]],
  ]);
  assert.equal(await b.send({ type: "background" }), b.initial);
  assert.deepEqual(b.retired, [1]);
  assert(b.calls[0]?.signal.aborted);
}

// Exercise every alternative sentence in the supported profile. These are host
// projection tests; changes to an election still require a valid signed history.
for (const [originalRow, changedRow, en, es] of [
  [
    '["replacement","reissue"]',
    '["replacement","last-counts"]',
    "last eligible ballot",
    "última papeleta válida",
  ],
  ['["replacement","reissue"]', '["replacement","none"]', "one ballot", "una papeleta"],
  ['["acceptance","auto"]', '["acceptance","reviewed"]', "signed acceptance", "aceptación firmada"],
  ['["voter-hybrid"]', '["voter-hybrid-prf","voter-hybrid"]', "passkey-derived", "llave de acceso"],
  [
    '["contest","city","plurality"',
    '["contest","city","approval"',
    "approval voting",
    "voto de aprobación",
  ],
  [
    '["contest","city","plurality"',
    '["contest","city","n-of-m"',
    "choose from a list",
    "selección de opciones",
  ],
  [
    '["voting","10","20"]',
    '["voting","1800000000","18446744073709551615"]',
    "18446744073709551615",
    "18446744073709551615",
  ],
] as const) {
  assert(text.includes(originalRow));
  const { ballot } = readPresentation(encode(text.replace(originalRow, changedRow)));
  assert(ballot.rules.known);
  for (const [locale, expected] of [
    ["en", en],
    ["es", es],
  ] as const) {
    const lines = describeRules(ballot.rules, locale).lines;
    assert.equal(lines.length, 20);
    assert(lines.some((line) => line.includes(expected)));
  }
}
for (const [from, to, description, spanish] of [
  [
    '"sum",[],[],[]',
    '"open",["city-unit"],["tw-rows"],[]',
    "shuffle ballots",
    "mezclen las papeletas",
  ],
  ['"draft-check"', '"draft-check","second-device"', "second device", "segundo dispositivo"],
  ['["check",["0","0"]]', '["check",["60","2"]]', "download limit", "límite de descargas"],
] as const) {
  assert(text.includes(from));
  const b = bench({ present: async () => encode(text.replace(from, to)) });
  const state = await b.send({ type: "start" });
  assert(state.ballot && !state.ballot.rules.known);
  for (const [language, phrase] of [
    ["en", description],
    ["es", spanish],
  ] as const) {
    const line = describeRules(state.ballot.rules, language).lines.find((row) =>
      row.includes(phrase),
    );
    assert(line, "missing voter explanation in " + language);
    assert(line.includes(to), "preserve the exact signed rule fields in " + language);
    assert(
      line.includes(language === "en" ? "cannot seal a ballot" : "no puede sellar una papeleta"),
    );
  }
  assert.equal(await b.send(yes), state);
  assert.equal((await b.send({ type: "prepare" })).status, "choosing");
  assert.equal(b.calls.length, 0);
}
for (const [from, to] of [
  ['"draft-check"', '"another-check"'],
  ['["cast-as-intended",', '["future-rule",'],
  ['["limits",["1"', '["limits",["18446744073709551616"'],
  ['"sum",[],[],[]', '"sum",[],["unknown-shuffle"],[]'],
  ['"sum",[],[],[]', '"sum",[],[],[["1","registered","0"]]'],
  ['"sum",[],[],[]', '"sum",[],[],[["0","registered","2"]]'],
  ['["write-in-modes",[]]', '["write-in-modes",["counter"]]'],
] as const) {
  assert(text.includes(from));
  const b = bench({ present: async () => encode(text.replace(from, to)) });
  const state = await b.send({ type: "start" });
  assert(state.ballot && !state.ballot.rules.known);
  for (const locale of ["en", "es"]) {
    const lines: string[] = describeRules(state.ballot.rules, locale).lines;
    assert.equal(lines.length, 20);
    assert(lines.some((l) => l.includes(locale === "en" ? "cannot explain" : "desconoce")));
  }
  assert.equal(await b.send(yes), state);
  assert.equal((await b.send({ type: "prepare" })).status, "choosing");
  assert.equal(b.calls.length, 0);
}
for (const [from, to] of [
  ['"test"', '"live"'],
  ['"title":"Example","version":3', '"title":"Example","version":4'],
  ['"size":12', '"size":0'],
  ['"revision":"2"', '"revision":"02"'],
  ['"definitionPin":"', '"definitionPin":"X'],
  ['"title":"Example"', '"title":" "'],
  ['"title":"Corrected measure"', '"title":"Hidden\\nline"'],
  ['"canonicalIndex":1', '"canonicalIndex":0'],
  ['"id":"yes"', '"id":"no"'],
  ['"votesAllowed":"1"', '"votesAllowed":"3"'],
  ['"kind":"choice"', '"kind":"candidate"'],
  ['"candidateId":null', '"candidateId":"bad"'],
  ['"styleId":"west"', '"styleId":"bad id"'],
  ['"title":"Example","version":3', '"title":"Example","version":3,"extra":true'],
] as const) {
  assert(text.includes(from));
  const b = bench({ present: async () => encode(text.replace(from, to)) });
  assert.deepEqual(await b.send({ type: "start" }), {
    ...b.initial,
    status: "error",
    reason: "presentation",
  });
}
for (const bytes of [
  new Uint8Array(),
  Uint8Array.of(255),
  encode("refuse unavailable"),
  new Uint8Array(16 * 1024 * 1024 + 1),
]) {
  const b = bench({ present: async () => bytes });
  assert.equal((await b.send({ type: "start" })).reason, "presentation");
}

for (const reason of ["presentation", "preparation", "retirement"] as const) {
  const fail = async (): Promise<never> => {
    throw Error("private details of " + reason);
  };
  const b = bench(
    reason === "presentation"
      ? { present: fail }
      : reason === "preparation"
        ? { prepare: fail }
        : { prepare: async () => ({ cancel: fail }) },
  );
  await b.send({ type: "start" });
  await b.send(yes);
  await b.send({ type: "prepare" });
  await b.send({ type: "edit" });
  assert.deepEqual(b.state(), { ...b.initial, status: "error", reason });
  assert.equal(await b.send({ type: "reset" }), b.initial);
}

{
  const late = Promise.withResolvers<Uint8Array>();
  const signals: AbortSignal[] = [];
  const b = bench({
    present: async (signal) => (signals.push(signal) === 1 ? late.promise : original),
  });
  const pending = b.send({ type: "start" });
  assert.equal(b.state().status, "loading");
  await b.send({ type: "start" });
  assert.equal(signals.length, 1);
  await b.send({ type: "cancel" });
  assert(signals[0]?.aborted);
  assert.equal(await pending, b.initial);
  await b.choose();
  const fresh = b.state();
  late.resolve(Uint8Array.of(255));
  await setImmediate();
  assert.equal(b.state(), fresh);
}

for (const type of ["cancel", "reset", "background"] as const) {
  const late = Promise.withResolvers<Awaited<ReturnType<Ports["prepare"]>>>();
  const signals: AbortSignal[] = [];
  const b = bench({
    prepare: async (_bytes, _selections, signal) => {
      signals.push(signal);
      return late.promise;
    },
  });
  await b.choose();
  const pending = b.send({ type: "prepare" });
  assert.equal(b.state().status, "preparing");
  await b.send({ type: "prepare" });
  assert.equal(signals.length, 1);
  await b.send({ type });
  assert(signals[0]?.aborted);
  assert.equal(await pending, b.initial);
  await b.choose();
  const fresh = b.state();
  let discarded = 0;
  late.resolve({
    cancel: async () => {
      discarded++;
      throw Error("already detached");
    },
  });
  await setImmediate();
  assert.equal(discarded, 1);
  assert.equal(b.state(), fresh);
}

for (const action of ["edit", "confirm"] as const) {
  const late = Promise.withResolvers<void>();
  let attempts = 0;
  const b = bench({
    prepare: async () => ({
      cancel: async () => {
        attempts++;
        return late.promise;
      },
    }),
  });
  await b.choose();
  await b.send({ type: "prepare" });
  const pending = b.send({ type: action });
  assert.deepEqual(b.state(), { ...b.initial, status: "retiring" });
  await b.send({ type: "confirm" });
  await b.send({ type: "background" });
  assert.equal(await pending, b.initial);
  assert.equal(attempts, 1);
  const fresh = await b.send({ type: "start" });
  if (action === "edit") late.resolve();
  else late.reject(Error("stale"));
  await setImmediate();
  assert.equal(b.state(), fresh);
}

// The retiring review may not overlap a refresh. The new choices must
// reference the new presentation even if all option IDs still exist.
{
  const changed = encode(text.replace('"title":"Corrected measure"', '"title":"New measure"'));
  const scenarios: string[] = [];
  const checked: Uint8Array[] = [];
  const b = bench({
    present: async (_, scenario) => {
      scenarios.push(scenario);
      return original;
    },
    refresh: async (shown, signal) => {
      assert(!signal.aborted);
      assert(b.calls.at(-1)?.signal.aborted);
      assert.equal(b.retired.length, b.calls.length);
      checked.push(shown.slice());
      shown.fill(0);
      return changed;
    },
  });
  await b.send({ type: "startUpdate" });
  await b.send(yes);
  await b.send({ type: "prepare" });
  const revised = await b.send({ type: "confirm" });
  assert.equal(revised.status, "choosing");
  assert.equal(revised.updated, true);
  assert.equal(revised.ballot?.contests[0]?.title, "New measure");
  assert.deepEqual(revised.selections, []);
  assert(!revised.ready);
  assert.equal(await b.send({ type: "prepare" }), revised);
  assert.equal(await b.send({ type: "confirm" }), revised);
  assert.equal(await b.send({ type: "startUpdate" }), revised);
  await b.send(skip);
  const review = await b.send({ type: "prepare" });
  assert.equal(review.status, "review");
  assert(review.updated);
  assert.deepEqual(review.selections, [["city", []]]);
  assert.deepEqual(b.calls[1]?.bytes, changed);
  assert.deepEqual(await b.send({ type: "confirm" }), { ...b.initial, status: "done" });
  assert.deepEqual(checked, [original, changed]);
  await b.send({ type: "start" });
  assert.deepEqual(scenarios, ["amendment", "standard"]);
  assert(!b.state().updated);
}

// A same-length metadata-only change still discards an explicit skip.
// A port that mutates the bytes it receives cannot mutate the comparison baseline.
{
  const b = bench({
    refresh: async (bytes) => {
      bytes.set(encode(text.replace('"size":12', '"size":13')));
      return bytes;
    },
  });
  const loaded = await b.send({ type: "start" });
  await b.send(skip);
  await b.send({ type: "prepare" });
  assert.deepEqual(await b.send({ type: "confirm" }), { ...loaded, updated: true });
}

for (const refresh of [
  async () => {
    throw Error("private refresh details");
  },
  async () => encode(text.replace('"test"', '"live"')),
  async () => Uint8Array.of(255),
  async () => new Uint8Array(16 * 1024 * 1024 + 1),
]) {
  const b = bench({ refresh });
  await b.choose();
  await b.send({ type: "prepare" });
  const failed = await b.send({ type: "confirm" });
  assert.deepEqual(failed, { ...b.initial, status: "error", reason: "refresh" });
  assert.deepEqual(b.retired, [1]);
  assert.equal(await b.send({ type: "edit" }), failed);
  assert.equal(await b.send({ type: "confirm" }), failed);
  assert.equal((await b.send({ type: "startUpdate" })).status, "choosing");
}

{
  let checks = 0;
  const b = bench({
    prepare: async () => ({
      cancel: async () => {
        throw Error("retirement failed");
      },
    }),
    refresh: async () => {
      checks++;
      return original;
    },
  });
  await b.choose();
  await b.send({ type: "prepare" });
  assert.equal((await b.send({ type: "confirm" })).reason, "retirement");
  assert.equal(checks, 0);
}

for (const type of ["cancel", "reset", "background"] as const) {
  const late = Promise.withResolvers<Uint8Array>();
  const started = Promise.withResolvers<AbortSignal>();
  let checks = 0;
  const b = bench({
    refresh: async (_, signal) => {
      ++checks;
      started.resolve(signal);
      return late.promise;
    },
  });
  await b.choose();
  await b.send({ type: "prepare" });
  const pending = b.send({ type: "confirm" });
  const signal = await started.promise;
  assert.deepEqual(b.state(), { ...b.initial, status: "refreshing" });
  await b.send({ type: "confirm" });
  await b.send({ type: "startUpdate" });
  assert.equal(checks, 1);
  assert.deepEqual(b.retired, [1]);
  await b.send({ type });
  assert(signal.aborted);
  assert.equal(await pending, b.initial);
  await b.choose();
  const fresh = b.state();
  if (type === "cancel") late.resolve(original);
  else if (type === "reset") late.resolve(encode(text.replace("Example", "Other")));
  else late.reject(Error("stale refresh"));
  await setImmediate();
  assert.equal(b.state(), fresh);
}

const acceptReissue: Ports["refresh"] = async () => "reissued";
const useReplacement = { type: "useReplacement" } as const;

async function reviewReissue(b: ReturnType<typeof bench>) {
  await b.send({ type: "startReissue" });
  await b.send(yes);
  assert.equal((await b.send({ type: "prepare" })).status, "review");
}

// Credential changes end the old review. Loading the replacement is a new
// request, even if the same contests and options appear on both ballots.
{
  const replacement = encode(text.replace('"revision":"2"', '"revision":"3"'));
  const scenarios: string[] = [];
  const checked: Uint8Array[] = [];
  const b = bench({
    present: async (_, scenario) => {
      scenarios.push(scenario);
      return scenario === "replacement" ? replacement : original;
    },
    refresh: async (shown) => {
      checked.push(shown);
      return checked.length === 1 ? "reissued" : shown;
    },
  });
  assert.equal(await b.send(useReplacement), b.initial);
  await reviewReissue(b);
  const notice = await b.send({ type: "confirm" });
  assert.deepEqual(notice, { ...b.initial, status: "reissued" });
  assert.deepEqual(b.retired, [1]);
  assert(b.calls[0]?.signal.aborted);
  for (const type of [
    "start",
    "startUpdate",
    "startReissue",
    "prepare",
    "edit",
    "confirm",
  ] as const) {
    assert.equal(await b.send({ type }), notice);
  }
  assert.equal(await b.send(yes), notice);
  assert.deepEqual(scenarios, ["reissue"]);
  const next = await b.send(useReplacement);
  assert.equal(next.status, "choosing");
  assert.equal(next.ballot?.revision, "3");
  assert.deepEqual(next.selections, []);
  assert(!next.ready);
  assert.equal(await b.send(useReplacement), next);
  assert.equal(await b.send({ type: "prepare" }), next);
  await b.send(skip);
  await b.send({ type: "prepare" });
  assert.deepEqual(b.calls[1]?.bytes, replacement);
  assert.deepEqual(b.calls[1]?.selections, [["city", []]]);
  const done = await b.send({ type: "confirm" });
  assert.deepEqual(done, { ...b.initial, status: "done" });
  assert.deepEqual(checked, [original, replacement]);
  assert.equal(await b.send(useReplacement), done);
  assert.deepEqual(scenarios, ["reissue", "replacement"]);
}

// No ordinary refresh can authorize a replacement, and no byte reply
// (including an unchanged ballot) can stand in for a verified reissue.
for (const type of ["start", "startUpdate", "startReissue", "useReplacement"] as const) {
  const b = bench({ refresh: type === "startReissue" ? async (bytes) => bytes : acceptReissue });
  if (type === "useReplacement") {
    await reviewReissue(b);
    await b.send({ type: "confirm" });
  }
  await b.send({ type });
  await b.send(yes);
  await b.send({ type: "prepare" });
  const failed = await b.send({ type: "confirm" });
  assert.deepEqual(failed, { ...b.initial, status: "error", reason: "refresh" });
  assert.equal(await b.send(useReplacement), failed);
}

for (const type of ["cancel", "reset", "background"] as const) {
  const b = bench({ refresh: acceptReissue });
  await reviewReissue(b);
  await b.send({ type: "confirm" });
  assert.equal(await b.send({ type }), b.initial);
  assert.equal(await b.send(useReplacement), b.initial);
}

{
  const b = bench({
    refresh: acceptReissue,
    present: async (_, scenario) => {
      if (scenario === "replacement") throw Error("private credential details");
      return original;
    },
  });
  await reviewReissue(b);
  await b.send({ type: "confirm" });
  const failed = await b.send(useReplacement);
  assert.deepEqual(failed, { ...b.initial, status: "error", reason: "presentation" });
  assert.equal(await b.send(useReplacement), failed);
}

// A late response from either side of the handoff cannot reopen the old
// session, authorize the replacement or overwrite choices in another run.
for (const stage of ["refresh", "present"] as const) {
  const late = Promise.withResolvers<Uint8Array>();
  const started = Promise.withResolvers<AbortSignal>();
  const b = bench({
    refresh: async (_, signal) => {
      if (stage === "refresh") {
        started.resolve(signal);
        await late.promise;
      }
      return "reissued";
    },
    present: async (signal, scenario) => {
      if (scenario !== "replacement") return original;
      started.resolve(signal);
      return late.promise;
    },
  });
  await reviewReissue(b);
  const confirm = b.send({ type: "confirm" });
  if (stage === "present") await confirm;
  const pending = stage === "present" ? b.send(useReplacement) : confirm;
  const signal = await started.promise;
  const busy = b.state();
  assert.equal(busy.status, stage === "present" ? "loading" : "refreshing");
  assert.equal(await b.send(useReplacement), busy);
  await b.send({ type: stage === "present" ? "cancel" : "background" });
  assert(signal.aborted);
  assert.equal(await pending, b.initial);
  await b.choose();
  const fresh = b.state();
  late.resolve(original);
  await setImmediate();
  assert.equal(b.state(), fresh);
  assert.equal(await b.send(useReplacement), fresh);
}
