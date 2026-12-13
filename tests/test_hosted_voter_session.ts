// Drive the real session across each asynchronous boundary. Browser tests
// supply the actual Lean workers, signing device and encrypted retry store.
import assert from "node:assert/strict";
import { hash } from "node:crypto";
import { setImmediate } from "node:timers/promises";
import { isDeepStrictEqual } from "node:util";
import {
  labelPacket,
  prepareApprovalPacket,
  savedApprovalPacket,
  type ApprovalRef,
  type SavedDecision,
} from "../clients/typescript/observer-continuity.ts";
import { DraftChecked, type BallotClient, type DraftDecision } from "../scripts/dev/ballot.ts";
import {
  observerInput,
  observerLimit,
  readNotice,
  readObserver,
} from "../ui/format2-voter/observer.ts";
import type { ConnectedSigning } from "../ui/format2-voter/signing-freshness.ts";
import type { Pending } from "../ui/format2-voter/retry.ts";
import { voterSession, type State } from "../ui/format2-voter/session.ts";
import { onBackground } from "../wasm/draft-lifecycle.ts";
import { readPresentation } from "../ui/draft/session.ts";
import { draftFixture } from "./draft-fixture.ts";
import { fieldsOf, itemsOf, parse } from "./helpers.ts";

const sample = draftFixture();
type Approval = Awaited<ReturnType<BallotClient["verifyObserverApproval"]>>;
const officeReplies = new Map<string, Approval>();
// Script the worker's exact request/reply pairs. This session test exercises
// storage, delivery and reset with a fixed verdict for each supplied packet.
const continuityReplies = new Map<string, string>();
function replyFor(packet: Uint8Array, answer: { check: string; index?: string; saved?: string }) {
  continuityReplies.set(hash("sha256", packet), JSON.stringify(answer));
}
const { root, size } = readPresentation(sample.presentation);
const file = new File([], "test");
const digest = hash("sha256", new Uint8Array());
const different = hash("sha256", "other assignment");
const pins = Object.freeze({
  definition: sample.pin.toString("hex"),
  election: sample.code.toString("hex"),
});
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
function cleared(bytes: Uint8Array) {
  assert(bytes.length > 0 && bytes.every((byte) => byte === 0), "uncleared retry buffer");
}
function released({ tracker: id, submission }: Pick<Pending, "submission" | "tracker">) {
  cleared(id);
  cleared(submission);
}
const reopening = ["open", "read", "reissue"] as const;
const opening = [...reopening, "current", "present"] as const;
const sealing = ["prepare", "digest", "current", "signature", "current", "finish", "save"] as const;
const sending = ["cast", "verify", "clear"] as const;
const steps = [...opening, ...sealing, ...sending];
type Step =
  | (typeof steps)[number]
  | "history"
  | "pair"
  | "notice"
  | "verify-approval"
  | "observer"
  | "authenticate"
  | "remember"
  | "lookup"
  | "labels"
  | "recompute"
  | "passkey";
type Failure =
  | Step
  | "missing-verdict"
  | "outside-window"
  | "wrong-position"
  | "wrong-size"
  | "wrong-revision";

function presentation(revision: number) {
  const view = fieldsOf(parse(sample.presentation.toString()));
  return Buffer.from(JSON.stringify({ ...view, revision: String(revision) }));
}

type Verdict = Awaited<ReturnType<BallotClient["checkPending"]>>;
type Pair = Awaited<ReturnType<BallotClient["checkPendingPair"]>>;

function localMemory() {
  return { generation: 1, rows: new Map<string, string>() };
}

function harness(
  pause?: Step,
  saved = new Map<File, Pending>(),
  memory = localMemory(),
  draftCheck = false,
  passkeyEnabled = false,
) {
  const events: string[] = [];
  const screens: State[] = [];
  const opened: [File, string][] = [];
  const downloads: { name: string; bytes: Buffer }[] = [];
  const choices: State["choice"][] = [];
  const casts: unknown[] = [];
  const checks: Pending[] = [];
  const decisions: DraftDecision[] = [];
  const signers: Parameters<BallotClient["prepare"]>[2][] = [];
  const settledDecisions: DraftDecision[] = [];
  const owned: Pick<Pending, "submission" | "tracker">[] = [];
  const borrowed: Uint8Array[] = [];
  const histories: File[] = [];
  const authentications: Parameters<BallotClient["assessObserverHistory"]>[] = [];
  const pairs: Parameters<BallotClient["checkPendingPair"]>[] = [];
  const gate = Promise.withResolvers<void>();
  const host: {
    failure?: Failure;
    matched?: boolean;
    changedAfterSeal?: "statement" | "tracker";
    policy?: ConnectedSigning;
    assessment?: "recent" | "outside-window";
    now?: number;
    primary?: boolean;
    sameHistory?: boolean;
    castReply?: Uint8Array;
    verified?: Uint8Array;
    verdict?: Verdict;
    pair?: Pair;
    localBytes?: Uint8Array;
    status?: Verdict["status"];
    resolution?: Verdict["resolution"];
    reportedHead?: typeof head;
    currentReply?: { head: typeof head; history: Uint8Array };
    checked?: Pending;
    assignedRevision?: number;
    displayedRevision?: number;
    shown?: Buffer;
    reissue?: Buffer;
    rawId?: Uint8Array;
    omitTracker?: boolean;
    revision?: number;
  } = {};
  async function step(name: Step) {
    events.push(name);
    if (pause === name) {
      pause = undefined;
      await gate.promise;
    }
    if (host.failure === name) throw Error(name === "verify" ? "log.consistency" : name);
  }
  const assertions: { rawId: Uint8Array; challenge: Uint8Array; signal: AbortSignal }[] = [];
  const actions = voterSession(
    {
      ...(draftCheck && { draftCheck: true as const }),
      ...(passkeyEnabled && {
        async passkey(rawId: Uint8Array, challenge: Uint8Array, signal: AbortSignal) {
          assertions.push({ rawId, challenge, signal });
          await step("passkey");
          return sample.signature;
        },
      }),
      signingPolicy: () => host.policy,
      async open(assignment, expected) {
        opened.push([assignment, expected]);
        await step("open");
        if (expected !== digest) throw Error("assignment-mismatch");
        return {
          pins,
          input,
          ...(host.rawId && { rawId: host.rawId }),
          prior: host.primary ? null : { credential: sample.credential, evidence: sample.evidence },
          retry: {
            async read() {
              await step("read");
              const copy = structuredClone(saved.get(assignment));
              if (copy) owned.push(copy);
              return copy;
            },
            async save(item) {
              const copy = structuredClone(item);
              await step("save");
              saved.set(assignment, copy);
            },
            async clear(item) {
              const copy = structuredClone(item);
              await step("clear");
              if (!isDeepStrictEqual(copy, saved.get(assignment))) throw Error("retry-conflict");
              saved.delete(assignment);
            },
            close() {
              events.push("close:" + assignment.name);
            },
          },
        };
      },
      async current(scope) {
        assert.deepEqual(scope, pins);
        await step("current");
        return (
          host.currentReply ?? {
            head,
            history: host.sameHistory ? sample.evidence : sample.changedEvidence,
          }
        );
      },
      nowSeconds: () => host.now ?? 1800000000,
      approvals: {
        async read(index) {
          await step("lookup");
          return { generation: String(memory.generation), saved: memory.rows.get(index) ?? null };
        },
        async confirm(index, before, next, active) {
          await step("remember");
          if (
            !active() ||
            String(memory.generation) !== before.generation ||
            (memory.rows.get(index) ?? null) !== before.saved
          )
            throw Error("approval-changed");
          if (next) memory.rows.set(index, next);
        },
        async clear() {
          memory.rows.clear();
          memory.generation++;
        },
      },
      async notice(selected) {
        await step("notice");
        return host.localBytes ?? readNotice(selected);
      },
      async observer(selected) {
        await step("observer");
        return host.localBytes ?? readObserver(selected);
      },
      async history(selected) {
        histories.push(selected);
        await step("history");
        return host.localBytes ?? new Uint8Array(await selected.arrayBuffer());
      },
      async present(_, next) {
        await step("present");
        assert.deepEqual(
          next,
          host.sameHistory ? undefined : new Uint8Array(sample.changedEvidence),
        );
        if (next) assert.notEqual(next.buffer, sample.changedEvidence.buffer);
        return host.shown ?? presentation(host.displayedRevision ?? host.assignedRevision ?? 2);
      },
      async cast(scope, expected, submission) {
        borrowed.push(submission);
        casts.push(structuredClone({ scope, expected, submission }));
        await step("cast");
        if (host.failure === "outside-window") throw Error("outside-window");
        return host.castReply ?? sample.evidence;
      },
      download(bytes, name) {
        downloads.push({ name, bytes: Buffer.from(bytes) });
      },
      async digest(bytes) {
        await step("digest");
        const fingerprint = hash("sha256", bytes);
        bytes.fill(0);
        return fingerprint;
      },
      async signature() {
        await step("signature");
        return sample.signature;
      },
      client: {
        async observerContinuity(scope, wire) {
          assert.deepEqual(scope, structuredClone({ pin: input.pin, code: input.code }));
          if (wire[4] === 3) await step("labels");
          const reply = continuityReplies.get(hash("sha256", wire));
          assert(reply, "unexpected observer-continuity request");
          return Buffer.from(reply);
        },
        async verifyObserverApproval(scope, fingerprint, bytes) {
          await step("verify-approval");
          assert.deepEqual(scope.pin, input.pin);
          assert.deepEqual(scope.code, input.code);
          if (hash("sha256", bytes) !== fingerprint) throw Error("observer-unavailable");
          const result = officeReplies.get(fingerprint);
          if (!result) throw Error("observer-unavailable");
          return result;
        },
        async checkReissue({ nextEvidence, replacement }) {
          await step("reissue");
          assert.equal(nextEvidence, sample.evidence);
          assert.equal(replacement, sample.credential);
          return host.reissue ?? presentation(host.assignedRevision ?? 2);
        },
        async prepare(_, choice, sign, _presentation, decision) {
          choices.push(choice);
          // Give each scripted seal its own statement and matching public tracker.
          const statement = decision
            ? Buffer.concat([sample.review.subarray(36), Uint8Array.of(choices.length)])
            : new Uint8Array(sample.review);
          const id =
            decision || host.rawId ? Buffer.from(hash("sha256", statement), "hex") : tracker;
          if (decision) {
            decisions.push(decision);
            signers.push(sign);
          }
          await step("prepare");
          if (decision) {
            let response: "sign" | "challenge";
            try {
              response = await decision.decide(new Uint8Array(id));
            } finally {
              settledDecisions.push(decision);
            }
            if (response === "challenge") {
              await step("recompute");
              throw new DraftChecked(host.matched ?? true);
            }
          }
          await sign(
            host.changedAfterSeal === "statement" ? Uint8Array.of(0) : statement,
            host.omitTracker ? undefined : new Uint8Array(id),
          );
          await step("finish");
          const draft = structuredClone({
            submission: sample.submission,
            tracker: host.changedAfterSeal === "tracker" ? Buffer.alloc(32) : id,
          });
          owned.push(draft);
          return draft;
        },
        async checkPending({ pin, code, evidence }, expected, query) {
          assert.deepEqual(pin, input.pin);
          assert.deepEqual(code, input.code);
          const savedPosition = expected.head.size;
          host.checked = expected;
          borrowed.push(expected.submission, expected.tracker);
          checks.push(structuredClone(expected));
          await step("verify");
          host.verified = evidence;
          const verdict: Verdict = {
            status: host.status ?? "exact",
            resolution:
              host.resolution ?? (!host.status || host.status === "exact" ? "seen" : "unresolved"),
            root: host.reportedHead?.root ?? root,
            size: host.reportedHead?.size ?? (host.failure === "wrong-size" ? size + 2 : size + 1),
            position: host.failure === "wrong-position" ? size - 1 : size,
            revision: host.revision ?? (host.failure === "wrong-revision" ? 1 : 2),
          };
          if (query && host.failure !== "missing-verdict")
            verdict.confirmed =
              verdict.status === "exact" &&
              verdict.resolution === "seen" &&
              verdict.revision === query.revision &&
              verdict.position === savedPosition &&
              verdict.size > verdict.position &&
              (query.source === "history" || verdict.size === verdict.position + 1);
          host.verdict = verdict;
          return verdict;
        },
        async assessObserverHistory(scope, bytes) {
          authentications.push(structuredClone([scope, bytes]));
          await step("authenticate");
          // The verifier may transfer or recycle its arguments.
          scope.pin.fill(0);
          scope.code.fill(0);
          bytes.fill(0);
          return host.assessment ?? "recent";
        },
        async checkPendingPair(first, expected, second) {
          borrowed.push(expected.submission, expected.tracker);
          pairs.push(structuredClone([first, expected, second]));
          await step("pair");
          assert(host.pair);
          return host.pair;
        },
        async verifyReceiptLookup() {
          throw Error("unexpected");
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
    // Every inspected phase, including a recorded ballot or a conflict
    // without a verified fork, must keep the service history private.
    if (
      state.phase !== "conflict" ||
      typeof state.comparison !== "object" ||
      state.comparison.relation !== "fork"
    )
      assert.equal(actions.disputedHistory(), undefined, state.phase);
    return state;
  }
  async function begin(assignment = file, choice: "yes" | "no" | null = null) {
    actions.open(assignment, digest);
    actions.open(assignment, digest);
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
    opened,
    events,
    choices,
    decisions,
    signers,
    settledDecisions,
    assertions,
    downloads,
    begin,
    submit,
    gate,
    pauseAt(name: Step) {
      pause = name;
    },
    saved,
    casts,
    checks,
    owned,
    borrowed,
    histories,
    authentications,
    pairs,
    host,
  };
}

function challengeHarness(pause?: Step) {
  return harness(pause, undefined, undefined, true);
}

const credentialId = hash("sha256", input.credential);
const platformShape = fieldsOf(parse(presentation(2).toString()));
const mixedRules = itemsOf(platformShape["rules"]).with(6, [
  "credential-types",
  ["voter-hybrid", "webauthn-es256"],
]);
const platformFields = {
  ...platformShape,
  signer: "webauthn-es256",
  credentialId,
  rules: mixedRules,
};
const platformPresentation = Buffer.from(JSON.stringify(platformFields));
assert.throws(() => readPresentation(platformPresentation));
assert.throws(() => readPresentation(platformPresentation, pins, "hybrid"));
for (const fields of [
  { ...platformFields, credentialId: credentialId.toUpperCase() },
  { ...platformFields, signer: "hybrid" },
  { ...platformFields, unexpected: true },
  platformShape,
]) {
  assert.throws(() =>
    readPresentation(Buffer.from(JSON.stringify(fields)), pins, { credentialId }),
  );
}
const hybridOnly = Buffer.from(
  JSON.stringify({ ...platformFields, rules: platformShape["rules"] }),
);
assert.equal(readPresentation(hybridOnly, pins, { credentialId }).ballot.rules.known, false);

function platformHarness(enabled = true, gate = true) {
  const run = harness(undefined, undefined, undefined, gate, enabled);
  run.host.sameHistory = true;
  run.host.rawId = Uint8Array.of(21, 34);
  run.host.reissue = platformPresentation;
  run.host.shown = platformPresentation;
  return run;
}

for (const gate of [true, false]) {
  const run = platformHarness(true, gate);
  let approvals = 0;
  run.host.policy = {
    async check(_input, read, _present, signer) {
      assert.deepEqual(signer, { credentialId });
      approvals++;
      return { latest: await read(), agree: true, rotated: false, current() {} };
    },
  };
  await run.begin(file, "yes");
  if (gate) {
    assert.equal(run.current().phase, "sealed");
    run.actions.signPasskey();
    assert.equal(run.assertions.length, 0);
    run.actions.proceed();
    await setImmediate();
  }
  assert.equal(run.current().phase, "sign");
  assert.equal(run.current().passkey, true);
  const expectedTracker = run.current().requestDigest;
  run.actions.request();
  run.actions.sign(file);
  await setImmediate();
  assert.equal(run.current().phase, "sign");
  assert.equal(run.downloads.length, 0);
  assert(!run.events.includes("signature"));
  run.host.rawId?.fill(0); // Later mutations to the caller's assignment cannot change the key request.
  run.actions.signPasskey();
  run.actions.signPasskey();
  await setImmediate();
  assert.equal(run.current().phase, "recorded");
  assert.equal(run.assertions.length, 1);
  const [call] = run.assertions;
  assert(call);
  assert.deepEqual(call.rawId, Uint8Array.of(21, 34));
  assert.equal(Buffer.from(call.challenge).toString("hex"), expectedTracker);
  assert.equal(approvals, 4);
  assert.equal(run.casts.length, 1);
}

for (const refusal of [
  "no port",
  "no rawId",
  "empty rawId",
  "wrong credential",
  "no reissue",
  "hybrid presentation",
  "missing tracker",
]) {
  const run = platformHarness(refusal !== "no port");
  if (refusal === "no rawId") delete run.host.rawId;
  if (refusal === "empty rawId") run.host.rawId = new Uint8Array();
  if (refusal === "wrong credential")
    run.host.reissue = Buffer.from(
      JSON.stringify({ ...platformFields, credentialId: "ab".repeat(32) }),
    );
  if (refusal === "no reissue") run.host.primary = true;
  if (refusal === "hybrid presentation") run.host.reissue = presentation(2);
  if (refusal === "missing tracker") run.host.omitTracker = true;
  await run.begin();
  run.actions.proceed();
  await setImmediate();
  run.actions.signPasskey();
  assert.equal(run.current().phase, "error", refusal);
  assert.equal(run.assertions.length, 0);
  assert.equal(run.casts.length, 0);
}

for (const outcome of ["reset", "denied", "head changed", "challenge"]) {
  const run = platformHarness();
  await run.begin();
  if (outcome === "challenge") {
    run.actions.challenge();
    await setImmediate();
    assert.equal(run.current().phase, "checked");
    assert.equal(run.assertions.length, 0);
  } else {
    run.actions.proceed();
    await setImmediate();
    run.pauseAt("passkey");
    run.actions.signPasskey();
    await setImmediate();
    assert.equal(run.current().phase, "busy");
    assert.equal(run.current().passkey, true);
    if (outcome === "reset") {
      run.actions.reset();
      assert.equal(run.assertions[0]?.signal.aborted, true);
    } else if (outcome === "head changed") run.host.sameHistory = false;
    else run.host.failure = "passkey";
    run.gate.resolve();
    await setImmediate();
    assert.equal(
      run.current().phase,
      outcome === "reset" ? "start" : outcome === "head changed" ? "choose" : "error",
    );
  }
  assert.equal(run.casts.length, 0);
  assert.equal(run.saved.size, 0);
}

function assertUnsigned(run: ReturnType<typeof harness>) {
  for (const event of ["digest", "signature", "finish", "save", "cast"]) {
    assert(!run.events.includes(event), event);
  }
  assert.equal(run.casts.length, 0);
  assert.equal(run.saved.size, 0);
  assert.equal(run.downloads.length, 0);
  assert.equal(run.actions.admission(), undefined);
}

// Checking consumes one seal. Keeping or changing the answer both require a new seal.
for (const next of ["review", "edit"] as const) {
  const run = challengeHarness();
  await run.begin(file, "yes");
  assert.equal(run.current().phase, "sealed");
  const first = run.current().tracker;
  assert.match(first, /^[a-f0-9]{64}$/);
  run.actions.request();
  run.actions.sign(file);
  run.actions.challenge();
  run.actions.proceed();
  run.actions.challenge();
  await setImmediate();
  assert.equal(run.current().phase, "checked");
  assert.equal(run.current().tracker, first);
  assert.equal(run.current().choice, "yes");
  assert.equal(run.events.filter((e) => e === "recompute").length, 1);
  run.actions.proceed();
  await run.submit();
  assertUnsigned(run);
  run.actions[next]();
  if (next === "edit") {
    assert.equal(run.current().phase, "choose");
    run.actions.select("no");
    run.actions.review();
  }
  assert.equal(run.current().phase, "review");
  run.actions.prepare();
  await setImmediate();
  assert.deepEqual(run.choices, ["yes", next === "edit" ? "no" : "yes"]);
  assert.equal(run.current().phase, "sealed");
  const second = run.current().tracker;
  assert.notEqual(second, first);
  const [oldSigner] = run.signers;
  assert(oldSigner);
  await assert.rejects(() => oldSigner(new Uint8Array(sample.review)));
  assert.equal(run.current().phase, "sealed");
  assertUnsigned(run);
  run.actions.proceed();
  run.actions.challenge();
  run.actions.proceed();
  await setImmediate();
  assert.equal(run.current().phase, "sign");
  assert.equal(run.current().requestDigest, second);
  await run.submit();
  assert.equal(run.current().phase, "recorded");
  assert.equal(run.current().tracker, second);
  const recorded = run.current();
  const eventsAfterCast = [...run.events];
  run.actions.challenge();
  await setImmediate();
  assert.equal(run.current(), recorded);
  assert.deepEqual(run.events, eventsAfterCast);
  for (const event of ["recompute", "signature", "finish", "save", "cast"])
    assert.equal(run.events.filter((e) => e === event).length, 1, event);
}

{
  const run = challengeHarness();
  run.host.matched = false;
  await run.begin(file, "no");
  const sealed = run.current().tracker;
  run.actions.challenge();
  await setImmediate();
  assert.equal(run.current().phase, "draft-mismatch");
  assert.equal(run.current().tracker, sealed);
  assert.equal(run.current().choice, "unset");
  run.actions.edit();
  run.actions.review();
  run.actions.prepare();
  run.actions.challenge();
  run.actions.proceed();
  run.actions.request();
  await run.submit();
  assert.equal(run.current().phase, "draft-mismatch");
  assert.equal(run.choices.length, 1);
  assertUnsigned(run);
  run.actions.reset();
  assert.deepEqual(run.current(), run.screens[0]);
}

for (const changed of ["statement", "tracker"] as const) {
  const run = challengeHarness();
  run.host.changedAfterSeal = changed;
  await run.begin(file, "yes");
  const sealed = run.current().tracker;
  run.actions.proceed();
  await setImmediate();
  if (changed === "tracker") {
    assert.equal(run.current().phase, "sign");
    assert.equal(run.current().requestDigest, sealed);
    await run.submit();
    assert.equal(run.events.filter((event) => event === "signature").length, 1);
    assert.equal(run.owned.length, 1);
    run.owned.forEach(released);
  } else {
    assert(!run.screens.some((screen) => screen.phase === "sign"));
    assert(!run.events.includes("signature"));
  }
  assert.equal(run.current().phase, "error");
  assert(!run.events.includes("save"));
  assert.equal(run.casts.length, 0);
  assert.equal(run.saved.size, 0);
}

// Reset while the decision is pending or while its recomputation is outstanding.
// Neither a delayed match nor a delayed mismatch belongs to the second seal.
for (const waiting of ["prepare", "decision", "match", "mismatch"] as const) {
  const run = challengeHarness(waiting === "prepare" ? "prepare" : "recompute");
  await run.begin(file, "yes");
  assert.equal(run.current().phase, waiting === "prepare" ? "busy" : "sealed");
  const [decision] = run.decisions;
  assert(decision);
  const recomputing = waiting === "match" || waiting === "mismatch";
  if (recomputing) {
    run.host.matched = waiting === "match";
    run.actions.challenge();
    await setImmediate();
    assert.equal(run.events.at(-1), "recompute");
  }
  run.actions.reset();
  assert.equal(decision.signal.aborted, true);
  await run.begin(new File([], "next"), "no");
  assert.equal(run.current().phase, "sealed");
  const shown = run.screens.length;
  run.gate.resolve();
  await setImmediate();
  assert.equal(run.screens.length, shown);
  assert.deepEqual(run.settledDecisions, [decision]);
  assert.equal(run.events.filter((e) => e === "recompute").length, recomputing ? 1 : 0);
  assertUnsigned(run);
  run.actions.reset();
}

// The connected choice is latched on open. Every export or returned
// signature needs another decision even if the signing dialog is already up.
for (const operation of ["request", "signature", "prepare"] as const) {
  for (const result of ["stop", "rotate"] as const) {
    const run = harness();
    run.host.sameHistory = true;
    let checks = 0;
    run.host.policy = {
      async check(_input, read) {
        checks++;
        const latest = await read();
        const target = checks === (operation === "prepare" ? 2 : 3);
        if (target && result === "stop") throw Error("withdrawn");
        return { latest, agree: true, rotated: target && result === "rotate", current() {} };
      },
    };
    await run.begin();
    delete run.host.policy;
    if (operation !== "prepare") {
      assert.equal(run.current().phase, "sign");
      if (operation === "request") run.actions.request();
      else run.actions.sign(file);
      await setImmediate();
    }
    assert.equal(run.current().phase, result === "stop" ? "error" : "choose");
    assert.equal(run.current().signingFreshness, result === "stop" ? "stopped" : "renew");
    assert.equal(run.casts.length, 0);
    assert.equal(run.downloads.length, 0);
    assert.equal(run.saved.size, 0);
  }
}

// With only the service head, a change while a signature is outstanding still
// retires the old draft. Downloading and returning a signature are distinct gates.
for (const operation of ["request", "signature"] as const) {
  const run = harness();
  run.host.sameHistory = true;
  await run.begin(file, "yes");
  assert.equal(run.current().phase, "sign");
  if (operation === "signature") {
    run.actions.request();
    await setImmediate();
    assert.equal(run.downloads.length, 1);
  }
  run.host.sameHistory = false;
  if (operation === "request") run.actions.request();
  else run.actions.sign(file);
  await setImmediate();
  assert.equal(run.current().phase, "choose");
  assert.equal(run.current().choice, "unset");
  assert.equal(run.downloads.length, operation === "request" ? 0 : 1);
  assert.equal(run.saved.size, 0);
  assert.equal(run.casts.length, 0);
}

// Reset must remount even an unopened form to clear a partially typed digest.
{
  const run = harness();
  const start = run.current();
  run.actions.reset();
  assert.deepEqual(run.current(), start);
  assert.notEqual(run.current(), start);
}

// An otherwise matching record head cannot substitute another election or locked definition.
for (const field of ["electionCode", "definitionPin"]) {
  const run = harness();
  run.host.shown = Buffer.from(
    JSON.stringify({
      ...fieldsOf(parse(sample.presentation.toString())),
      [field]: "ab".repeat(32),
    }),
  );
  await run.begin();
  assert.equal(run.current().phase, "error");
  assert.equal(run.choices.length, 0);
}
// A newer signed value without a display sentence must be visible and must stop the session
// even if the caller invokes the choice and prepare actions directly.
{
  const run = harness();
  run.host.shown = Buffer.from(
    sample.presentation
      .toString()
      .replace('"replacement","reissue"', '"replacement","future-method"'),
  );
  await run.begin();
  assert.equal(run.current().phase, "choose");
  assert.equal(run.current().rules?.known, false);
  assert(
    run
      .current()
      .rules?.lines.some((row) => row.key === "unknown" && row.args[0]?.includes("future-method")),
  );
  assert.equal(run.current().choice, "unset");
  assert.equal(run.choices.length, 0);
}

// Reject malformed checksums before the host can read the assignment.
for (const invalid of [
  "",
  digest.slice(1),
  digest + "0",
  digest.toUpperCase(),
  "g" + digest.slice(1),
  " " + digest,
  digest + "\n",
]) {
  const run = harness();
  run.actions.open(file, invalid);
  await setImmediate();
  assert.deepEqual(run.current(), { ...run.screens[0], phase: "mismatch" });
  assert.deepEqual(run.events, []);
}

// A valid checksum for another file and an unrelated host failure both
// leave the saved packet untouched. Only reset permits a fresh attempt.
for (const phase of ["mismatch", "error"] as const) {
  const run = harness();
  const expected = phase === "mismatch" ? different : digest;
  if (phase === "error") run.host.failure = "open";
  run.saved.set(file, structuredClone(packet));
  run.actions.open(file, expected);
  await setImmediate();
  assert.deepEqual(run.current(), { ...run.screens[0], phase });
  assert.equal(run.opened[0]?.[0], file);
  assert.equal(run.opened[0]?.[1], expected);
  delete run.host.failure;
  run.actions.open(file, digest);
  run.actions.retry();
  run.actions.request();
  run.actions.receipt();
  await setImmediate();
  assert.deepEqual(run.events, ["open"]);
  assert.deepEqual(run.downloads, []);
  assert.deepEqual(run.saved.get(file), structuredClone(packet));
  run.actions.reset();
  run.actions.open(file, digest);
  await setImmediate();
  assert.deepEqual(run.events, ["open", ...reopening]);
  assert.equal(run.opened[1]?.[1], digest);
  assert.equal(run.current().phase, "retry");
  run.actions.retry();
  await setImmediate();
  assert.equal(run.current().phase, "recorded");
  assert.deepEqual(run.casts, [
    structuredClone({ scope: pins, expected: head, submission: packet.submission }),
  ]);
  for (const value of [digest, different]) assert(!JSON.stringify(run.screens).includes(value));
}

// A mismatch reported after reset belongs to the abandoned file.
{
  const run = harness("open");
  run.actions.open(file, different);
  run.actions.reset();
  run.actions.open(file, digest);
  await setImmediate();
  assert.equal(run.current().phase, "choose");
  const shown = run.screens.length;
  run.gate.resolve();
  await setImmediate();
  assert.equal(run.screens.length, shown);
  assert.deepEqual(run.events, ["open", ...opening]);
}

// Unanswered and intentionally blank take different paths, even after editing.
{
  const { actions, current, screens, choices, events, downloads, submit } = harness();
  actions.open(file, digest);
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
  assert.equal(current().requestDigest, hash("sha256", sample.review));
  assert.equal(current().choice, "unset");
  actions.request();
  await setImmediate();
  assert.deepEqual(downloads.pop(), { name: "safevote-test-request.bin", bytes: sample.review });
  await submit();
  assert.deepEqual(events, [
    ...opening,
    "prepare",
    "digest",
    "current",
    "current",
    "signature",
    "current",
    "finish",
    "save",
    ...sending,
    "close:test",
  ]);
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
  assert(!JSON.stringify(screens).includes(digest));
  assert.deepEqual(downloads, []);
}

// Watch only the target's review screens. Both voters choose yes, then one
// returns with a replacement assignment, chooses no and must retry delivery.
for (const targetReturns of [false, true]) {
  const target = harness(),
    peer = harness();
  for (const run of [target, peer]) {
    run.host.primary = true;
    run.host.assignedRevision = run.host.revision = 1;
    await run.begin(file, "yes");
    await run.submit();
    assert.equal(run.current().phase, "recorded");
  }
  const returning = targetReturns ? target : peer;
  const replacement = new File([], "replacement");
  returning.actions.reset();
  returning.host.primary = false;
  returning.host.assignedRevision = returning.host.revision = 2;
  returning.host.failure = "cast";
  await returning.begin(replacement, "no");
  await returning.submit();
  assert.equal(returning.current().phase, "retry");
  delete returning.host.failure;
  returning.actions.reset();
  returning.actions.open(replacement, digest);
  await setImmediate();
  assert.equal(returning.current().phase, "retry");
  returning.actions.retry();
  await setImmediate();
  assert.equal(returning.current().phase, "recorded");
  assert.equal(returning.casts.length, 3);
  assert.deepEqual(returning.casts[2], returning.casts[1]);
  const seen = target.screens
    .filter((state) => state.phase === "review")
    .map(({ options, choice }) => options.find((option) => option.id === choice)?.label);
  assert.deepEqual(seen, targetReturns ? ["yes", "no"] : ["yes"]);
  assert.deepEqual(seen, target.choices);
  for (const state of target.screens)
    if (state.phase !== "choose" && state.phase !== "review")
      assert.equal(state.choice, "unset", state.phase);
}

// A late success or refusal must leave a newly opened signing request intact.
// An assignment that arrives after reset still owns a store that must close.
for (const stage of new Set(steps)) {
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
    run.owned.forEach(released);
    run.borrowed.forEach(cleared);
    if (stage === "save" && !reject) assert.deepEqual(run.saved.get(file), structuredClone(packet));
    assert.equal(run.actions.admission(), undefined, stage);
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
    assert(run.owned.length && run.borrowed.length);
    run.owned.forEach(released);
    run.borrowed.forEach(cleared);
  }
}

for (const stage of new Set([...opening, ...sealing])) {
  const run = harness();
  run.host.failure = stage;
  await run.begin();
  await run.submit();
  assert.deepEqual(run.current(), { ...run.screens[0], phase: "error" }, stage);
  run.owned.forEach(released);
  assert.deepEqual(run.events, [
    ...steps.slice(0, steps.indexOf(stage) + 1),
    ...(stage === "open" ? [] : ["close:test"]),
  ]);
  assert.equal(run.saved.size, 0);
}

// A late read or an interrupted assignment check must release the returned
// packet while leaving the encrypted retry available on reopen.
for (const pause of ["read", "reissue"] as const) {
  const run = harness(pause);
  run.saved.set(file, structuredClone(packet));
  run.actions.open(file, digest);
  await setImmediate();
  assert.equal(run.events.at(-1), pause);
  run.actions.reset();
  run.gate.resolve();
  await setImmediate();
  assert.equal(run.owned.length, 1);
  run.owned.forEach(released);
  assert.deepEqual(run.saved.get(file), structuredClone(packet));
}

// A time refusal keeps the original signed submission for a later retry.
{
  const run = harness();
  run.host.failure = "outside-window";
  await run.begin();
  await run.submit();
  assert.deepEqual(run.current(), { ...run.screens[0], phase: "retry", outsideWindow: true });
  assert.equal(run.actions.admission(), undefined);
  assert.deepEqual(run.saved.get(file), structuredClone(packet));
  delete run.host.failure;
  run.actions.retry();
  await setImmediate();
  assert.equal(run.current().phase, "recorded");
  assert.equal(run.saved.size, 0);
  assert.deepEqual(run.events, [...opening, ...sealing, "cast", ...sending, "close:test"]);
}

// A lost reply, rejected recording or failed conditional deletion all leave
// the original signed packet available. Retry once here and once after reopen.
for (const fault of [
  ...sending,
  "wrong-size",
  "wrong-position",
  "wrong-revision",
  "missing-verdict",
] as const) {
  const run = harness();
  run.host.failure = fault;
  await run.begin();
  await run.submit();
  const attempts = fault === "cast" ? ["cast"] : fault === "clear" ? sending : ["cast", "verify"];
  assert.deepEqual(run.events, [...opening, ...sealing, ...attempts]);
  assert.equal(run.actions.admission(), undefined, fault);
  assert.deepEqual(run.current(), { ...run.screens[0], phase: "retry" });
  assert.deepEqual(run.saved.get(file), structuredClone(packet));
  assert.deepEqual(run.owned, [structuredClone({ tracker, submission: packet.submission })]);
  run.borrowed.forEach(cleared);
  run.actions.receipt();
  run.actions.prepare();
  run.actions.retry();
  run.actions.retry();
  await setImmediate();
  assert.equal(run.current().phase, "retry");
  run.actions.reset();
  run.actions.open(file, digest);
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
    ...reopening,
    ...sending,
    "close:test",
  ]);
  assert.deepEqual(
    run.casts,
    Array(3).fill(structuredClone({ scope: pins, expected: head, submission: packet.submission })),
  );
  assert.deepEqual(run.checks, Array(fault === "cast" ? 1 : 3).fill(structuredClone(packet)));
  assert.equal(run.saved.size, 0);
  assert.equal(run.current().phase, "recorded");
}

// A replacement can precede the first vote or follow one. The assignment
// fixes the revision even if the original cast committed before a lost reply.
for (const revision of [1, 2]) {
  const run = harness();
  run.host.assignedRevision = revision;
  run.host.sameHistory = true;
  run.host.failure = "cast";
  await run.begin(file, "yes");
  assert.equal(run.current().phase, "sign");
  await run.submit();
  assert.equal(run.current().phase, "retry");
  assert.deepEqual(run.saved.get(file), structuredClone(packet));
  run.actions.reset();
  // Opening a saved return must not fetch or authorize a new draft.
  run.host.failure = "current";
  run.host.revision = revision === 1 ? 2 : 1;
  run.actions.open(file, digest);
  await setImmediate();
  assert.equal(run.current().phase, "retry");
  run.actions.retry();
  await setImmediate();
  assert.equal(run.current().phase, "retry");
  assert.deepEqual(run.saved.get(file), structuredClone(packet));
  run.host.revision = revision;
  run.actions.retry();
  await setImmediate();
  assert.equal(run.current().phase, "recorded");
  assert.equal(run.saved.size, 0);
  assert.deepEqual(run.events, [
    ...reopening,
    "current",
    ...sealing,
    "cast",
    "close:test",
    ...reopening,
    "cast",
    "verify",
    ...sending,
    "close:test",
  ]);
  assert.deepEqual(
    run.casts,
    Array(3).fill(
      structuredClone({
        scope: pins,
        expected: head,
        submission: packet.submission,
      }),
    ),
  );
  run.actions.receipt();
  assert.deepEqual(run.downloads, [
    {
      name: "receipt-" + revision + ".json",
      bytes: Buffer.from(JSON.stringify({ ...receipt, revision })),
    },
  ]);
}

// An authenticated tracker by itself cannot turn a different signed packet
// or an unfilled slot into a receipt, even with the expected cast reply size.
for (const status of ["pending", "occupied"] as const) {
  const run = harness();
  run.host.status = status;
  if (status === "occupied") run.host.resolution = "seen";
  await run.begin();
  await run.submit();
  assert.equal(run.current().phase, "retry");
  assert.deepEqual(run.checks, [structuredClone(packet)]);
  assert.deepEqual(run.saved.get(file), structuredClone(packet));
  assert.equal(run.actions.admission(), undefined);
  assert(!run.events.includes("clear"));
}

const advanced = { size: size + 3, root: "ef".repeat(32) };
// Recovery by public read can use a later checkpoint. The receipt and
// evidence still name the original saved position, even after a reload.
for (const primary of [true, false]) {
  const run = harness("verify");
  run.host.primary = primary;
  run.host.revision = primary ? 1 : 2;
  run.saved.set(file, structuredClone(packet));
  run.actions.checkRecording();
  run.actions.open(file, digest);
  await setImmediate();
  assert.deepEqual(run.events, primary ? ["open", "read"] : reopening);
  const history = Buffer.from(sample.changedEvidence);
  run.host.currentReply = { head: { ...advanced }, history };
  run.host.reportedHead = advanced;
  run.actions.checkRecording();
  run.actions.retry();
  run.actions.checkRecording();
  await setImmediate();
  assert.equal(run.current().phase, "busy");
  assert.deepEqual(run.events.slice(-2), ["current", "verify"]);
  assert.deepEqual(run.checks, [structuredClone(packet)]);
  assert.equal(run.actions.admission(), undefined);
  history.fill(0);
  run.host.currentReply.head.size++;
  const checked = run.host.checked;
  assert(checked);
  checked.head.size++;
  checked.tracker.fill(42);
  checked.submission.fill(1);
  run.gate.resolve();
  await setImmediate();
  assert.deepEqual(run.current(), {
    ...run.screens[0],
    phase: "recorded",
    tracker: receipt.tracker,
  });
  assert.equal(run.saved.size, 0);
  assert.deepEqual(run.events.slice(-2), ["clear", "close:test"]);
  assert.deepEqual(run.casts, []);
  assert.deepEqual(run.actions.admission(), {
    position: size,
    evidence: Uint8Array.from(sample.changedEvidence),
  });
  run.actions.checkRecording();
  run.actions.receipt();
  assert.deepEqual(run.downloads, [
    {
      name: "receipt-" + run.host.revision + ".json",
      bytes: Buffer.from(JSON.stringify({ ...receipt, revision: run.host.revision })),
    },
  ]);
}

// An unoccupied slot, a different winner, an inconsistent advertised head
// or an interrupted check never authorize a fresh draft or move the retry.
for (const scenario of [
  "pending",
  "occupied",
  "current",
  "verify",
  "clear",
  "wrong-root",
  "wrong-size",
  "wrong-position",
  "wrong-revision",
  "short",
  "empty",
  "oversize",
] as const) {
  const run = harness();
  run.host.failure = "outside-window";
  await run.begin();
  await run.submit();
  assert.equal(run.current().phase, "retry");
  delete run.host.failure;
  const observed = scenario === "pending" || scenario === "short" ? head : advanced;
  run.host.currentReply = {
    head: observed,
    history:
      scenario === "empty"
        ? new Uint8Array()
        : scenario === "oversize"
          ? new Uint8Array(16 * 1024 * 1024 + 1)
          : sample.changedEvidence,
  };
  run.host.reportedHead = { ...observed };
  if (scenario === "wrong-root") run.host.reportedHead.root = root;
  else if (scenario === "wrong-size") run.host.reportedHead.size--;
  else if (scenario === "pending" || scenario === "occupied") run.host.status = scenario;
  else if (scenario !== "short" && scenario !== "empty" && scenario !== "oversize")
    run.host.failure = scenario;
  const before = run.events.length;
  run.actions.checkRecording();
  await setImmediate();
  const status = scenario === "pending" || scenario === "occupied" ? scenario : "unavailable";
  assert.deepEqual(
    run.current(),
    {
      ...run.screens[0],
      phase: "retry",
      outsideWindow: true,
      recordingCheck: status,
    },
    scenario,
  );
  assert.deepEqual(
    run.events.slice(before),
    scenario === "current" || scenario === "empty" || scenario === "oversize"
      ? ["current"]
      : scenario === "clear"
        ? ["current", "verify", "clear"]
        : ["current", "verify"],
    scenario,
  );
  assert.deepEqual(run.saved.get(file), structuredClone(packet));
  assert.equal(run.actions.admission(), undefined);
  run.actions.receipt();
  run.actions.prepare();
  assert.deepEqual(run.downloads, []);
  delete run.host.failure;
  delete run.host.status;
  delete run.host.reportedHead;
  run.actions.retry();
  await setImmediate();
  assert.equal(run.current().phase, "recorded");
  assert.deepEqual(
    run.casts,
    Array(2).fill(structuredClone({ scope: pins, expected: head, submission: packet.submission })),
  );
}

// Reopening must recover the encrypted packet after any conflict.
for (const conflict of ["seen", "changed", "displaced"] as const) {
  const run = harness();
  run.saved.set(file, structuredClone(packet));
  run.host.currentReply = { head: advanced, history: sample.changedEvidence };
  run.host.reportedHead = advanced;
  run.host.status = "occupied";
  run.host.resolution = conflict;
  for (let reload = 0; reload < 2; reload++) {
    run.actions.open(file, digest);
    await setImmediate();
    assert.equal(run.current().phase, "retry");
    run.actions.checkRecording();
    await setImmediate();
    assert.deepEqual(run.current(), { ...run.screens[0], phase: "conflict", conflict });
    const before = run.events.length;
    run.actions.checkRecording();
    run.actions.retry();
    run.actions.prepare();
    run.actions.receipt();
    await setImmediate();
    assert.equal(run.events.length, before);
    assert.equal(run.actions.admission(), undefined);
    assert.deepEqual(run.casts, []);
    assert.deepEqual(run.downloads, []);
    assert(!run.events.includes("clear"));
    assert.deepEqual(run.saved.get(file), structuredClone(packet));
    run.actions.reset();
    assert.equal(run.current().phase, "start");
  }
}

for (const resolution of ["changed", "unresolved", "displaced"] as const) {
  const run = harness();
  run.host.resolution = resolution;
  await run.begin();
  await run.submit();
  assert.equal(run.current().phase, "retry");
  assert.deepEqual(run.saved.get(file), structuredClone(packet));
  assert(!run.events.includes("clear"));
}

// A second history is a local comparison, never a cast or a source of receipts.
const otherHistory = Uint8Array.of(8, 7, 6);
const otherFile = new File([otherHistory], "private-history.sva");
type Finding = "pending" | Verdict["resolution"];
async function checkedRecord(finding: Finding, pause?: Step) {
  const run = harness(pause);
  run.saved.set(file, structuredClone(packet));
  run.actions.open(file, digest);
  await setImmediate();
  run.actions.compareHistory(otherFile);
  assert.deepEqual(run.histories, []);
  const observed = finding === "pending" ? head : advanced;
  const history = Buffer.from(sample.changedEvidence);
  run.host.currentReply = { head: { ...observed }, history };
  run.host.reportedHead = { ...observed };
  run.host.status = finding === "pending" ? "pending" : "occupied";
  run.host.resolution = finding === "pending" ? "unresolved" : finding;
  run.actions.checkRecording();
  await setImmediate();
  const before = run.current();
  run.actions.saveCheckpoints();
  assert.deepEqual(run.downloads, []);
  assert.equal(
    before.phase,
    finding === "pending" || finding === "unresolved" ? "retry" : "conflict",
  );
  const report = run.host.verdict;
  assert(report);
  const pair: Pair = {
    first: { ...report },
    second: { ...report },
    relation: "same",
    firstDifference: null,
  };
  run.host.pair = pair;
  // A transport or worker may reuse its buffers and result after returning.
  history.fill(0);
  run.host.currentReply.head.size++;
  report.revision++;
  run.host.verified?.fill(0);
  return { ...run, before, pair };
}

function assertPrivate(run: ReturnType<typeof harness>) {
  run.actions.receipt();
  run.actions.request();
  assert.equal(run.actions.admission(), undefined);
  assert.deepEqual(run.downloads, []);
  assert.deepEqual(run.casts, []);
  assert(!run.events.includes("clear"));
  assert.deepEqual(run.saved.get(file), structuredClone(packet));
}

// The file carries the attestation and one exact history. The observer code
// and the private pending ballot arrive by separate routes.
const observerBytes = Buffer.concat([
  Buffer.from("SVJ1"),
  Buffer.from([0, 0, 0, 2, 6, 7]),
  sample.evidence,
]);
const observerFile = new File([observerBytes], "observer.svj");

// If the service check fails, an authenticated observer can still supply
// evidence. Even an exact entry on that branch is not a service receipt.
async function withoutService(memory = localMemory()) {
  const run = harness(undefined, undefined, memory);
  run.saved.set(file, structuredClone(packet));
  run.actions.open(file, digest);
  await setImmediate();
  run.actions.compareObserver(observerFile, digest);
  assert(!run.events.includes("observer"));
  run.host.failure = "current";
  run.actions.checkRecording();
  await setImmediate();
  delete run.host.failure;
  assert.equal(run.current().recordingCheck, "unavailable");
  run.actions.compareHistory(otherFile);
  assert.deepEqual(run.histories, []);
  return run;
}

const asFile = (raw: string) => new File([raw], "observer.json");

function publicKey(byte: number) {
  const blob = Buffer.concat([
    Buffer.from("0000000b7373682d6564323535313900000020", "hex"),
    Buffer.alloc(32, byte),
  ]);
  return "ssh-ed25519 " + blob.toString("base64");
}
const serialize = (fields: object) => JSON.stringify(fields) + "\n";

// The fake worker accepts only the approvals listed here. Exercise storage
// and one-use review independently of real signatures and the wire parser.
// Browser tests exercise an actual office approval and signed observer copy.
{
  const expected = { identity: "one@example.test", source: "west", observerCode: digest };
  const notice = {
    ...pins,
    format: "safevote-observer-notice-v1",
    identity: expected.identity,
    mode: "test",
    observerCode: digest,
    source: expected.source,
  };
  const line = JSON.stringify(notice) + "\n";
  const approval = {
    format: "safevote-observer-authorization-v1",
    notice: line,
    observerKey: publicKey(0x01),
    officeKey: publicKey(0xff),
    revision: 1,
    signature: "-----BEGIN SSH SIGNATURE-----\nYWJj\n-----END SSH SIGNATURE-----\n",
  };
  const first = serialize(approval);
  const rotated = (revision: number, previousSha256 = hash("sha256", first)) =>
    serialize({
      format: approval.format,
      notice: line,
      observerKey: publicKey(0x45),
      officeKey: approval.officeKey,
      previousSha256,
      revision,
      signature: approval.signature,
    });
  function allow(
    text: string,
    revision: number,
    previous?: string,
    officeKey = approval.officeKey,
    labels = expected,
  ) {
    const fingerprint = hash("sha256", text);
    const verified = { expected: labels, revision, previous, officeKey };
    const current = { fingerprint, approval: verified };
    officeReplies.set(fingerprint, verified);
    const index = hash(
      "sha256",
      JSON.stringify([
        "SafeVote/observer-approval/v1",
        pins.definition,
        pins.election,
        labels.identity,
        labels.source,
      ]),
    );
    const saved = JSON.stringify([revision, fingerprint, hash("sha256", officeKey)]);
    replyFor(prepareApprovalPacket(current), { check: "prepared", index, saved });
    replyFor(savedApprovalPacket(current, null), { check: "first" });
  }
  allow(first, 1);
  for (const revision of [2, 3, 4]) allow(rotated(revision), revision, hash("sha256", first));
  const next = hash("sha256", rotated(2));
  allow(rotated(3, next), 3, next);
  allow(rotated(3, next).replace(approval.officeKey, publicKey(0x23)), 3, next, publicKey(0x23));
  allow(first.replace("west", "east"), 1, undefined, approval.officeKey, {
    ...expected,
    source: "east",
  });
  allow(first.replace("one@", "two@"), 1, undefined, approval.officeKey, {
    ...expected,
    identity: "two@example.test",
  });
  function ref(handout: string): ApprovalRef {
    const fingerprint = hash("sha256", handout);
    const verified = officeReplies.get(fingerprint);
    assert(verified);
    return { fingerprint, approval: verified };
  }
  function compared(current: string, prior: string, check: SavedDecision) {
    const a = ref(prior);
    const saved = JSON.stringify([
      a.approval.revision,
      a.fingerprint,
      hash("sha256", a.approval.officeKey),
    ]);
    replyFor(savedApprovalPacket(ref(current), saved), { check });
  }
  compared(first, first, "same");
  compared(rotated(2), first, "next");
  compared(rotated(3, next), rotated(2), "next");
  const valid = asFile(first);
  const fingerprint = hash("sha256", first);
  const envelope = Buffer.from(
    JSON.stringify({ identity: expected.identity, source: expected.source }) + "\n",
  );
  const bundle = new File(
    [
      Buffer.from("SVJ1"),
      Buffer.of(0, 0, 0, envelope.length),
      envelope,
      new Uint8Array(sample.evidence),
    ],
    "evidence.svj",
  );

  const memory = localMemory();
  const signed = await observerInput(expected.observerCode, () => readObserver(bundle));
  replyFor(labelPacket(expected, signed.packet), { check: "match" });
  replyFor(labelPacket({ ...expected, identity: "two@example.test" }, signed.packet), {
    check: "conflict",
  });
  replyFor(labelPacket({ ...expected, source: "east" }, signed.packet), { check: "conflict" });
  async function review(text: string) {
    const voter = await withoutService(memory);
    voter.actions.reviewNotice(asFile(text), hash("sha256", text));
    await setImmediate();
    return voter;
  }
  async function remember(voter: Awaited<ReturnType<typeof review>>) {
    voter.actions.approveNotice(true);
    voter.actions.compareWithNotice(bundle);
    await setImmediate();
    assertPrivate(voter);
  }
  // A rejected file or a backgrounded page cannot create a reference.
  const noFile = await review(first);
  noFile.actions.approveNotice(true);
  noFile.actions.cancelNotice();
  const badSignature = await review(first);
  badSignature.host.failure = "authenticate";
  await remember(badSignature);
  const abandoned = await review(first);
  abandoned.pauseAt("remember");
  await remember(abandoned);
  abandoned.actions.reset();
  abandoned.gate.resolve();
  await setImmediate();
  assert.equal(abandoned.current().phase, "start");
  assert.equal(memory.rows.size, 0);

  const stale = await review(first);
  const other = harness(undefined, undefined, memory);
  other.actions.forgetApprovals();
  await setImmediate();
  await remember(stale);
  assert.equal(stale.current().handoutFailed, "storage");
  assert.equal(memory.rows.size, 0);
  const firstUse = await review(first);
  await remember(firstUse);
  assert.equal(firstUse.current().approvalMemory, "saved");
  assert.equal(memory.rows.size, 1);
  assert.equal((await review(first)).current().approvalMemory, "same");
  const fork = rotated(2).replace("YWJj", "ZGVm");
  allow(fork, 2, hash("sha256", first));
  compared(fork, first, "next");
  const rival = await review(fork);
  assert.equal(rival.current().approvalMemory, "next");
  const successor = await review(rotated(2));
  successor.actions.approveNotice();
  assert.equal(successor.current().phase, "notice");
  await remember(successor);
  assert.equal(successor.current().approvalMemory, "saved");
  const retainedRows = new Map(memory.rows);
  await remember(rival);
  assert.equal(rival.current().handoutFailed, "storage");
  for (const [text, reason] of [
    [first, "older"],
    [fork, "conflict"],
    [rotated(3), "conflict"],
    [rotated(4), "gap"],
    [
      rotated(3, hash("sha256", rotated(2))).replace(approval.officeKey, publicKey(0x23)),
      "conflict",
    ],
  ] as const) {
    compared(text, rotated(2), reason);
    const stopped = await review(text);
    assert.equal(stopped.current().handoutFailed, reason);
    assert.equal(stopped.current().notice, undefined);
    assertPrivate(stopped);
  }
  assert.deepEqual(memory.rows, retainedRows);
  const anotherSource = await review(first.replace("west", "east"));
  assert.equal(anotherSource.current().phase, "notice");
  assert.equal(anotherSource.current().approvalMemory, undefined);
  const clearedTab = await review(rotated(3, hash("sha256", rotated(2))));
  clearedTab.pauseAt("remember");
  await remember(clearedTab);
  other.actions.forgetApprovals();
  await setImmediate();
  clearedTab.gate.resolve();
  await setImmediate();
  assert.equal(clearedTab.current().handoutFailed, "storage");
  assert.equal(memory.rows.size, 0);

  const invalid = await withoutService();
  for (const untrusted of [
    "",
    fingerprint.toUpperCase(),
    fingerprint + " ",
    fingerprint.slice(1),
  ]) {
    invalid.actions.reviewNotice(valid, untrusted);
    await setImmediate();
    assert.equal(invalid.current().handoutFailed, true);
  }
  assert(!invalid.events.includes("notice"));
  for (const untrusted of [first, first.replace("YWJj", "ZGVm"), rotated(2)]) {
    const start = invalid.events.length;
    invalid.actions.reviewNotice(asFile(untrusted), untrusted === first ? different : fingerprint);
    await setImmediate();
    assert.deepEqual(invalid.events.slice(start), ["notice", "verify-approval"]);
    assert.equal(invalid.current().handoutFailed, true);
    assert.equal(invalid.current().notice, undefined);
  }
  invalid.host.failure = "verify-approval";
  invalid.actions.reviewNotice(valid, fingerprint);
  await setImmediate();
  delete invalid.host.failure;
  assert.equal(invalid.current().handoutFailed, true);
  assert.equal(invalid.current().notice, undefined);
  for (const text of [
    line,
    first.trimEnd(),
    first.repeat(2),
    "\ufeff" + first,
    first.replace("{", '{"revision":1,'),
    first.replace("authorization-v1", "authorization-v2"),
    first.replace(approval.officeKey, approval.observerKey),
    first.replace(approval.observerKey, approval.observerKey + " comment"),
    first.replace(approval.observerKey, "ssh-ed25519 " + "A".repeat(68)),
    serialize({ ...approval, signature: "" }),
    serialize({ ...approval, signature: approval.signature.replace("YWJj", "A".repeat(4096)) }),
    serialize({ ...approval, revision: 0 }),
    serialize({ ...approval, revision: 2 }),
    rotated(1),
    rotated(1.5),
    rotated(Number.MAX_SAFE_INTEGER + 1),
    rotated(2, fingerprint.toUpperCase()),
    ...[
      "",
      "\ufeff" + line,
      line.trimEnd(),
      line.repeat(2),
      line + " ".repeat(1024),
      line.replace("{", '{"identity":"other",'),
      line.replace('"test"', '"live"'),
      line.replace(pins.definition, different),
      line.replace(pins.election, different),
      line.replace(digest, digest.toUpperCase()),
      line.replace(expected.source, "../west"),
      line.replace(expected.identity, "a".repeat(256)),
    ].map((inner) => serialize({ ...approval, notice: inner })),
  ]) {
    // A matching fingerprint cannot bypass a refusal from the verifier.
    invalid.actions.reviewNotice(asFile(text), hash("sha256", text));
    await setImmediate();
    assert.equal(invalid.current().observer, "unavailable");
    assert.equal(invalid.current().notice, undefined);
  }
  const before = invalid.events.filter((event) => event === "digest").length;
  for (const length of [0, 8193]) {
    invalid.actions.reviewNotice(new File([new Uint8Array(length)], "large.json"), fingerprint);
    await setImmediate();
    assert.equal(invalid.current().handoutFailed, true);
  }
  assert.equal(invalid.events.filter((event) => event === "digest").length, before);
  invalid.actions.reviewNotice(bundle, hash("sha256", new Uint8Array(await bundle.arrayBuffer())));
  await setImmediate();
  invalid.actions.approveNotice();
  invalid.actions.compareWithNotice(bundle);
  assert(!invalid.events.includes("observer"));
  assertPrivate(invalid);

  for (const state of ["notice", "observer-file"] as const) {
    const run = await checkedRecord("seen");
    run.actions.reviewNotice(valid, fingerprint);
    await setImmediate();
    assert.deepEqual(run.current(), {
      ...run.screens[0],
      phase: "notice",
      notice: expected,
      observerRevision: 1,
    });
    run.actions.compareWithNotice(bundle);
    if (state === "observer-file") run.actions.approveNotice();
    run.actions.compareObserver(bundle, different);
    run.actions.compareHistory(otherFile);
    run.actions.retry();
    assert.equal(run.current().phase, state);
    run.actions.cancelNotice();
    run.actions.approveNotice();
    run.actions.compareWithNotice(bundle);
    assert.deepEqual(run.current(), run.before);
    assert(!run.events.includes("observer"));
    assertPrivate(run);
  }
  // A signed envelope could authenticate the right code but disagree with
  // the labels in a misleading notice. No private packet reaches comparison.
  for (const changed of [line.replace("west", "east"), line.replace("one@", "two@")]) {
    const run = await withoutService();
    const handout = serialize({ ...approval, notice: changed });
    run.actions.reviewNotice(asFile(handout), hash("sha256", handout));
    await setImmediate();
    run.actions.approveNotice();
    run.actions.compareWithNotice(bundle);
    await setImmediate();
    assert.equal(run.current().observer, "unavailable");
    assert.equal(run.authentications.length, 1);
    assert.equal(run.checks.length, 0);
    run.actions.compareWithNotice(bundle);
    assert.equal(run.current().phase, "retry");
    assertPrivate(run);
  }
  // The verifier reads its snapshot after the file port has recycled the source buffer.
  const shared = await withoutService();
  shared.host.localBytes = Buffer.from(rotated(2));
  shared.pauseAt("verify-approval");
  shared.actions.reviewNotice(valid, hash("sha256", shared.host.localBytes));
  await setImmediate();
  assert.equal(shared.current().phase, "busy");
  shared.host.localBytes.fill(0);
  delete shared.host.localBytes;
  shared.gate.resolve();
  await setImmediate();
  assert.equal(shared.current().observerRevision, 2);
  shared.actions.approveNotice();
  assert.equal(shared.current().observerRevision, 2);
  shared.actions.compareWithNotice(bundle);
  await setImmediate();
  assert.equal(shared.current().observerOnly?.finding, "exact");
  assert.equal(shared.current().observerRevision, 2);
  assertPrivate(shared);
  for (const stop of [
    "notice",
    "verify-approval",
    "approved",
    "observer",
    "authenticate",
    "labels",
  ] as const) {
    const run = await withoutService();
    if (stop !== "approved") run.pauseAt(stop);
    run.actions.reviewNotice(valid, fingerprint);
    await setImmediate();
    run.actions.approveNotice();
    if (stop !== "approved") run.actions.compareWithNotice(bundle);
    await setImmediate();
    run.actions.reset();
    run.gate.resolve();
    await setImmediate();
    run.actions.compareWithNotice(bundle);
    assert.deepEqual(run.current(), run.screens[0]);
    assert.equal(run.checks.length, 0);
    assertPrivate(run);
  }
  const run = await checkedRecord("pending");
  run.actions.reviewNotice(valid, fingerprint);
  await setImmediate();
  run.actions.approveNotice();
  run.actions.compareWithNotice(bundle);
  await setImmediate();
  assert.equal(run.current().observer, "recent");
  assert.equal(run.current().notice, undefined);
  assert.equal(run.pairs.length, 1);
  assert.deepEqual(
    Buffer.from(run.authentications[0]?.[1].slice(24, 56) ?? []),
    Buffer.from(digest, "hex"),
  );
  run.actions.compareWithNotice(bundle);
  assert.equal(run.current().phase, "conflict");
  assert.equal(run.current().observerRevision, 1);
  assert(!JSON.stringify(run.screens).includes(fingerprint));
  assert(!JSON.stringify(run.screens).includes(approval.officeKey));
  const retained = run.current().comparison;
  run.actions.reviewNotice(valid, different);
  await setImmediate();
  assert.equal(run.current().handoutFailed, true);
  assert.deepEqual(run.current().comparison, retained);
  run.actions.compareObserver(bundle, digest);
  await setImmediate();
  assert.equal(run.current().observer, "recent");
  assert.equal(run.current().observerRevision, undefined);
  assert.equal(run.current().handoutFailed, undefined);
  assert.equal(run.pairs.length, 2);
  assertPrivate(run);
}

for (const finding of ["pending", "exact", "unresolved", "changed", "seen", "displaced"] as const) {
  const run = await withoutService();
  const before = run.events.length;
  run.host.status = finding === "exact" || finding === "pending" ? finding : "occupied";
  if (finding === "pending") run.host.reportedHead = head;
  else if (finding !== "exact") run.host.resolution = finding;
  const recency = finding === "exact" ? "outside-window" : "recent";
  run.host.assessment = recency;
  run.actions.compareObserver(observerFile, digest);
  await setImmediate();
  assert.deepEqual(run.current(), {
    ...run.screens[0],
    phase: "conflict",
    observerOnly: { finding, recency },
  });
  assert.deepEqual(
    run.authentications[0]?.[0],
    structuredClone({ pin: sample.pin, code: sample.code }),
  );
  assert.deepEqual(run.host.verified, new Uint8Array(sample.evidence));
  assert.deepEqual(run.checks, [structuredClone(packet)]);
  run.actions.retry();
  run.actions.checkRecording();
  run.actions.compareObserver(observerFile, digest);
  run.actions.saveCheckpoints();
  assert.deepEqual(run.events.slice(before), ["observer", "authenticate", "verify", "close:test"]);
  assertPrivate(run);
  run.borrowed.forEach(cleared);
  run.owned.forEach(released);
  run.actions.reset();
  assert.deepEqual(run.current(), run.screens[0]);
}
for (const problem of ["authenticate", "verify", "wrong-position", "wrong-revision"] as const) {
  const run = await withoutService();
  const before = run.current();
  run.host.failure = problem;
  run.actions.compareObserver(observerFile, digest);
  await setImmediate();
  assert.deepEqual(run.current(), { ...before, observer: "unavailable" });
  if (problem === "authenticate") assert.deepEqual(run.checks, []);
  assertPrivate(run);
  // An explicit new service check can still confirm and clear this packet.
  delete run.host.failure;
  run.host.reportedHead = advanced;
  run.host.currentReply = { head: advanced, history: sample.changedEvidence };
  run.actions.checkRecording();
  await setImmediate();
  assert.equal(run.current().phase, "recorded");
  assert.equal(run.current().observer, undefined);
  assert.equal(run.saved.size, 0);
}
for (const stage of ["observer", "authenticate", "verify"] as const) {
  const run = await withoutService();
  run.pauseAt(stage);
  run.actions.compareObserver(observerFile, digest);
  await setImmediate();
  assert.equal(run.events.at(-1), stage);
  run.actions.reset();
  const count = run.events.length;
  run.gate.resolve();
  await setImmediate();
  assert.equal(run.events.length, count);
  assert.deepEqual(run.current(), run.screens[0]);
  assertPrivate(run);
  run.borrowed.forEach(cleared);
  run.owned.forEach(released);
}

{
  const run = await checkedRecord("pending", "authenticate");
  const padded = Buffer.concat([Buffer.of(99), observerBytes, Buffer.of(99)]);
  run.host.localBytes = padded.subarray(1, -1);
  const start = run.events.length;
  run.actions.compareObserver(observerFile, digest);
  run.actions.compareHistory(otherFile);
  await setImmediate();
  assert.equal(run.current().phase, "busy");
  assert.deepEqual(run.events.slice(start), ["observer", "authenticate"]);
  const policy = Buffer.alloc(24);
  policy.writeBigUInt64BE(1800000000n);
  policy.writeBigUInt64BE(86400n, 8);
  policy.writeBigUInt64BE(300n, 16);
  assert.deepEqual(run.authentications, [
    structuredClone([
      { pin: sample.pin, code: sample.code },
      Buffer.concat([policy, Buffer.from(digest, "hex"), observerBytes]),
    ]),
  ]);
  padded.fill(0);
  run.gate.resolve();
  await setImmediate();
  assert.deepEqual(run.pairs, [
    structuredClone([
      { pin: sample.pin, code: sample.code, evidence: sample.changedEvidence },
      packet,
      sample.evidence,
    ]),
  ]);
  const checked = run.current();
  assert.deepEqual(checked, {
    ...run.before,
    phase: "conflict",
    observer: "recent",
    comparison: { relation: "same", firstDifference: null, second: "unresolved" },
  });
  delete run.host.localBytes;
  run.host.failure = "history";
  run.actions.compareHistory(otherFile);
  await setImmediate();
  assert.deepEqual(run.current(), { ...checked, comparisonFailed: true });
  for (const problem of ["observer", "authenticate", "pair"] as const) {
    run.host.failure = problem;
    const count = run.events.length;
    run.actions.compareObserver(observerFile, different);
    await setImmediate();
    assert.deepEqual(run.current(), {
      ...checked,
      comparisonFailed: true,
      observer: "unavailable",
    });
    const checks = ["observer", "authenticate", "pair"];
    assert.deepEqual(run.events.slice(count), checks.slice(0, checks.indexOf(problem) + 1));
  }
  run.actions.saveCheckpoints();
  assert.deepEqual(run.downloads.pop(), {
    name: "checkpoint-references.json",
    bytes: Buffer.from(JSON.stringify({ first: head, second: head })),
  });
  run.actions.retry();
  run.actions.checkRecording();
  assertPrivate(run);
  delete run.host.failure;
  run.actions.compareHistory(otherFile);
  await setImmediate();
  assert.equal(run.current().observer, undefined);
  assert.equal(run.current().comparisonFailed, undefined);
  assertPrivate(run);
}

{
  const run = await checkedRecord("changed");
  const failed = { ...run.before, comparison: "unavailable", observer: "unavailable" };
  const calls = run.events.length;
  for (const invalid of [
    "",
    digest.toUpperCase(),
    digest.slice(1),
    digest + "0",
    digest + "\n",
    "g".repeat(64),
  ]) {
    run.actions.compareObserver(observerFile, invalid);
    await setImmediate();
    assert.deepEqual(run.current(), failed);
  }
  assert.equal(run.events.length, calls);
  for (const now of [-1, 0.5, NaN, Number.MAX_SAFE_INTEGER + 1]) {
    run.host.now = now;
    run.actions.compareObserver(observerFile, digest);
    await setImmediate();
    assert.deepEqual(run.current(), failed);
  }
  delete run.host.now;
  const overlong = Buffer.alloc(10 + 16 * 1024 * 1024 + 1);
  observerBytes.copy(overlong);
  for (const bytes of [
    new Uint8Array(),
    observerBytes.subarray(0, 7),
    observerBytes.subarray(0, 10),
    Buffer.from(observerBytes).fill(0, 0, 1),
    Buffer.from(observerBytes).fill(0, 4, 8),
    Buffer.from(observerBytes).fill(255, 4, 8),
    Buffer.concat([
      Buffer.from("SVJ1"),
      Buffer.of(0, 0, 32, 1),
      Buffer.alloc(8193),
      sample.evidence,
    ]),
    Buffer.from(observerBytes).fill(0, 10, 11),
    overlong,
    new Uint8Array(observerLimit + 1),
  ]) {
    run.host.localBytes = bytes;
    run.actions.compareObserver(observerFile, digest);
    await setImmediate();
    assert.deepEqual(run.current(), failed);
  }
  assert.deepEqual(run.authentications, []);
  assert.deepEqual(run.histories, []);
  assert.deepEqual(run.pairs, []);
  assertPrivate(run);
  delete run.host.localBytes;
  run.actions.compareHistory(file);
  await setImmediate();
  assert.deepEqual(run.current(), { ...run.before, comparison: "unavailable" });
  run.pair.relation = "fork";
  run.pair.firstDifference = size;
  run.pair.second.root = "ac".repeat(32);
  run.host.assessment = "outside-window";
  run.actions.compareObserver(observerFile, digest);
  await setImmediate();
  assert.deepEqual(run.current(), {
    ...run.before,
    observer: "outside-window",
    comparison: { relation: "fork", firstDifference: size, second: "changed" },
  });
  const before = run.events.length;
  run.actions.compareObserver(observerFile, different);
  run.actions.compareHistory(otherFile);
  await setImmediate();
  assert.equal(run.events.length, before);
  assert.deepEqual(run.actions.disputedHistory(), Uint8Array.from(sample.changedEvidence));
  assertPrivate(run);
  run.actions.reset();
  assert.equal(run.actions.disputedHistory(), undefined);
  assert.equal(run.current().observer, undefined);
}

{
  const inconsistent = new File([observerBytes], "wrong-size");
  Object.defineProperty(inconsistent, "size", { value: observerBytes.length - 1 });
  await assert.rejects(readObserver(inconsistent), /observer/);
  const oversized = new File([], "oversized");
  Object.defineProperty(oversized, "size", { value: observerLimit + 1 });
  Object.defineProperty(oversized, "arrayBuffer", { value: () => assert.fail("over-limit read") });
  await assert.rejects(readObserver(oversized), /observer/);
}

for (const [finding, relation, second] of [
  ["pending", "first-shorter", "exact"],
  ["unresolved", "second-shorter", "unresolved"],
  ["seen", "same", "seen"],
  ["changed", "fork", "displaced"],
  ["displaced", "fork", "changed"],
] as const) {
  const run = await checkedRecord(finding);
  const { pair } = run;
  pair.relation = relation;
  if (second === "exact")
    Object.assign(pair.second, advanced, { status: "exact", resolution: "seen" });
  else if (second === "unresolved")
    Object.assign(pair.second, head, { status: "pending", resolution: "unresolved" });
  else if (relation === "fork") {
    pair.firstDifference = size;
    pair.second.root = "ac".repeat(32);
    pair.second.resolution = second;
  }
  const start = run.events.length;
  const shown = run.screens.length;
  run.actions.compareHistory(otherFile);
  run.actions.compareHistory(file);
  run.actions.retry();
  run.actions.checkRecording();
  await setImmediate();
  const result = {
    ...run.before,
    phase: "conflict",
    comparison: { relation, firstDifference: pair.firstDifference, second },
  };
  assert.deepEqual(run.screens.slice(shown), [{ ...run.screens[0], phase: "busy" }, result]);
  assert.deepEqual(run.histories, [otherFile]);
  assert.deepEqual(run.pairs, [
    structuredClone([
      { pin: input.pin, code: input.code, evidence: sample.changedEvidence },
      packet,
      otherHistory,
    ]),
  ]);
  run.actions.retry();
  run.actions.checkRecording();
  run.actions.prepare();
  if (relation === "fork") run.actions.compareHistory(file);
  await setImmediate();
  assert.deepEqual(run.current(), result);
  assert.deepEqual(
    run.events.slice(start).filter((event) => event !== "close:test"),
    ["history", "pair"],
  );
  assertPrivate(run);
  // The worker may reuse its report. Only the original, ordered size/root pairs
  // can be saved, even when the file confirms the exact ballot or a fork.
  const references = {
    first: { size: pair.first.size, root: pair.first.root },
    second: { size: pair.second.size, root: pair.second.root },
  };
  Object.assign(pair.first, { root: tracker.toString("hex"), size: 42 });
  Object.assign(pair.second, { root: pins.election, size: 23 });
  run.actions.saveCheckpoints();
  assert.deepEqual(run.downloads, [
    {
      name: "checkpoint-references.json",
      bytes: Buffer.from(JSON.stringify(references)),
    },
  ]);
  assert.deepEqual(run.current(), result);
  assert.deepEqual(run.saved.get(file), structuredClone(packet));
  assert.deepEqual(run.casts, []);
  run.actions.reset();
  run.actions.saveCheckpoints();
  assert.equal(run.downloads.length, 1);
  assert.deepEqual(run.current(), run.screens[0]);
  assert.equal(run.events.filter((event) => event === "close:test").length, 1);
}

// A verified fork releases just the first signed service history. The other
// file, assignment and encrypted retry are not part of the exported bytes.
{
  const run = await checkedRecord("unresolved", "pair");
  run.pair.relation = "fork";
  run.pair.firstDifference = size;
  Object.assign(run.pair.second, { root: "ac".repeat(32), status: "exact", resolution: "seen" });
  run.actions.compareHistory(otherFile);
  await setImmediate();
  assert.equal(run.current().phase, "busy");
  run.gate.resolve();
  await setImmediate();
  assert.deepEqual(run.current().comparison, {
    relation: "fork",
    firstDifference: size,
    second: "exact",
  });
  const before = run.events.length;
  const expected = Uint8Array.from(sample.changedEvidence);
  const copy = run.actions.disputedHistory();
  assert(copy);
  assert.deepEqual(copy, expected);
  assert.equal(copy.buffer.byteLength, copy.byteLength);
  copy.fill(0);
  const fresh = run.actions.disputedHistory();
  assert.deepEqual(fresh, expected);
  assert.notEqual(fresh.buffer, copy.buffer);
  assertPrivate(run);
  assert.equal(run.events.length, before);
  run.actions.reset();
  assert.equal(run.actions.disputedHistory(), undefined);
  run.actions.open(file, digest);
  await setImmediate();
  assert.equal(run.current().phase, "retry");
  assert.equal(run.actions.disputedHistory(), undefined);
}

// The first finding must reproduce the public check, including its advertised
// head. Both reports must be about this saved position and assignment revision.
for (const [which, change] of [
  ["first", { root }],
  ["first", { size: advanced.size + 1 }],
  ["first", { status: "exact" }],
  ["first", { resolution: "seen" }],
  ["first", { position: size + 1 }],
  ["first", { revision: 1 }],
  ["second", { position: size + 1 }],
  ["second", { revision: 1 }],
  ["second", { root: "private-history.sva" }],
  ["second", { size: 1.5 }],
  ["second", { size: 257 }],
] as const) {
  const run = await checkedRecord("changed");
  run.pair.relation = "fork";
  run.pair.firstDifference = size;
  run.pair.second.root = "ac".repeat(32);
  Object.assign(run.pair[which], change);
  run.actions.compareHistory(otherFile);
  await setImmediate();
  assert.deepEqual(
    run.current(),
    { ...run.before, comparison: "unavailable" },
    JSON.stringify(change),
  );
  assert.equal(run.pairs.length, 1);
  run.actions.saveCheckpoints();
  assertPrivate(run);
}

// An unreadable, empty, oversized or unrelated file leaves the same retry
// available. A second, valid file can still be compared without another read
// of the public record, including after an earlier deadline refusal.
{
  const run = harness();
  run.host.failure = "outside-window";
  await run.begin();
  await run.submit();
  delete run.host.failure;
  run.host.status = "pending";
  run.host.reportedHead = head;
  run.actions.checkRecording();
  await setImmediate();
  const before = run.current();
  assert.equal(before.outsideWindow, true);
  const report = run.host.verdict;
  assert(report);
  run.host.pair = { first: report, second: report, relation: "same", firstDifference: null };
  for (const problem of ["history", 0, 16 * 1024 * 1024 + 1, "pair"] as const) {
    if (typeof problem === "number") run.host.localBytes = new Uint8Array(problem);
    else run.host.failure = problem;
    const start = run.events.length;
    run.actions.compareHistory(otherFile);
    await setImmediate();
    assert.deepEqual(run.current(), { ...before, comparison: "unavailable" });
    assert.deepEqual(
      run.events.slice(start),
      problem === "pair" ? ["history", "pair"] : ["history"],
    );
    delete run.host.failure;
    delete run.host.localBytes;
  }
  run.actions.compareHistory(otherFile);
  await setImmediate();
  assert.deepEqual(run.current(), {
    ...before,
    phase: "conflict",
    comparison: { relation: "same", firstDifference: null, second: "unresolved" },
  });
  assert.equal(run.casts.length, 1);
  assert.equal(run.events.filter((event) => event === "current").length, 4);
  assert.deepEqual(run.saved.get(file), structuredClone(packet));
}

// A failed replacement cannot erase a successful result. A fork closes
// comparison until reset, even if the next file could show matching histories.
{
  const run = await checkedRecord("seen");
  run.actions.compareHistory(otherFile);
  await setImmediate();
  const result = run.current();
  assert.deepEqual(result.comparison, { relation: "same", firstDifference: null, second: "seen" });
  run.host.failure = "pair";
  run.actions.compareHistory(otherFile);
  await setImmediate();
  assert.deepEqual(run.current(), { ...result, comparisonFailed: true });
  run.actions.saveCheckpoints();
  assert.deepEqual(run.downloads.pop(), {
    name: "checkpoint-references.json",
    bytes: Buffer.from(JSON.stringify({ first: advanced, second: advanced })),
  });
  delete run.host.failure;
  run.pair.relation = "fork";
  run.pair.firstDifference = size;
  run.pair.second.root = "ac".repeat(32);
  run.pair.second.resolution = "changed";
  run.actions.compareHistory(otherFile);
  await setImmediate();
  assert.deepEqual(run.current(), {
    ...run.before,
    comparison: { relation: "fork", firstDifference: size, second: "changed" },
  });
  run.actions.compareHistory(file);
  await setImmediate();
  assert.equal(run.histories.length, 3);
  assert.equal(run.owned.length, 1);
  run.owned.forEach(released);
  run.borrowed.forEach(cleared);
  for (const [, compared] of run.pairs) assert.deepEqual(compared, structuredClone(packet));
  assert.deepEqual(run.saved.get(file), structuredClone(packet));
  assertPrivate(run);
  run.actions.saveCheckpoints();
  assert.deepEqual(run.downloads.pop(), {
    name: "checkpoint-references.json",
    bytes: Buffer.from(
      JSON.stringify({
        first: advanced,
        second: { size: advanced.size, root: "ac".repeat(32) },
      }),
    ),
  });
}

// Retrying delivery or refreshing the public record retires the previous
// finding, even when that new operation fails.
for (const action of ["retry", "checkRecording"] as const) {
  const run = await checkedRecord("pending");
  run.host.failure = action === "retry" ? "cast" : "current";
  run.actions[action]();
  await setImmediate();
  assert.equal(run.current().phase, "retry");
  const before = run.current();
  run.actions.compareHistory(otherFile);
  await setImmediate();
  assert.deepEqual(run.histories, []);
  assert.deepEqual(run.current(), before);
  assert.deepEqual(run.saved.get(file), structuredClone(packet));
}

for (const [stage, signed] of [
  ["history", false],
  ["pair", false],
  ["observer", true],
  ["authenticate", true],
  ["pair", true],
] as const) {
  for (const reject of [false, true]) {
    const run = await checkedRecord(stage === "history" ? "pending" : "changed", stage);
    if (stage === "pair") {
      run.pair.relation = "fork";
      run.pair.firstDifference = size;
      run.pair.second.root = "ac".repeat(32);
    }
    if (signed) run.actions.compareObserver(observerFile, digest);
    else run.actions.compareHistory(otherFile);
    await setImmediate();
    assert.equal(run.events.at(-1), stage);
    assert.equal(run.current().phase, "busy");
    run.actions.saveCheckpoints();
    assert.deepEqual(run.downloads, []);
    run.actions.reset();
    delete run.host.currentReply;
    await run.begin(new File([], "next"), "no");
    assert.equal(run.current().phase, "sign");
    const shown = run.screens.length;
    const calls = run.events.length;
    if (reject) run.gate.reject(Error("late"));
    else run.gate.resolve();
    await setImmediate();
    assert.equal(run.screens.length, shown);
    assert.equal(run.events.length, calls);
    assert.equal(run.pairs.length, stage === "pair" ? 1 : 0);
    run.actions.saveCheckpoints();
    assert.deepEqual(run.downloads, []);
    assert.equal(run.actions.disputedHistory(), undefined);
    assert.equal(run.actions.admission(), undefined);
    assert.deepEqual(run.saved.get(file), structuredClone(packet));
    assert.deepEqual(run.casts, []);
  }
}

// Both sessions loaded the same packet. The first recovers from a witnessed
// history and clears it. The second must still verify its own response before
// accepting an empty slot, whether checking or resending the cached bytes.
for (const action of ["retry", "checkRecording"] as const) {
  const first = harness();
  const second = harness(undefined, first.saved);
  first.saved.set(file, structuredClone(packet));
  for (const run of [first, second]) {
    run.host.currentReply = { head: advanced, history: sample.changedEvidence };
    run.host.reportedHead = advanced;
    run.actions.open(file, digest);
  }
  await setImmediate();
  assert.equal(first.current().phase, "retry");
  assert.equal(second.current().phase, "retry");
  first.actions.checkRecording();
  await setImmediate();
  assert.equal(first.current().phase, "recorded");
  assert.equal(first.saved.size, 0);
  if (action === "retry") delete second.host.reportedHead;
  second.actions[action]();
  await setImmediate();
  assert.equal(second.current().phase, "recorded");
  assert.deepEqual(second.events, [
    ...reopening,
    action === "retry" ? "cast" : "current",
    "verify",
    "clear",
    "read",
    "close:test",
  ]);
  assert.deepEqual(second.checks, [structuredClone(packet)]);
  assert.deepEqual(
    second.casts,
    action === "retry"
      ? [structuredClone({ scope: pins, expected: head, submission: packet.submission })]
      : [],
  );
  assert.deepEqual(second.actions.admission(), {
    position: size,
    evidence: Uint8Array.from(action === "retry" ? sample.evidence : sample.changedEvidence),
  });
  first.actions.receipt();
  second.actions.receipt();
  assert.deepEqual(first.downloads, [
    { name: "receipt-2.json", bytes: Buffer.from(JSON.stringify(receipt)) },
  ]);
  assert.deepEqual(second.downloads, first.downloads);
  assert.equal(first.saved.size, 0);
}

// Absence is never a substitute for proof or permission to ignore I/O
// failures. Reset while re-reading must also suppress the late receipt.
for (const fault of ["verify", "wrong-revision", "clear", "read", "reset"] as const) {
  const run = harness();
  run.saved.set(file, structuredClone(packet));
  run.actions.open(file, digest);
  await setImmediate();
  assert.equal(run.current().phase, "retry");
  run.saved.delete(file);
  if (fault === "reset") run.pauseAt("read");
  else run.host.failure = fault;
  run.actions.retry();
  await setImmediate();
  const verified = fault !== "verify" && fault !== "wrong-revision";
  assert.deepEqual(run.events, [
    ...reopening,
    "cast",
    "verify",
    ...(verified ? ["clear"] : []),
    ...(fault === "read" || fault === "reset" ? ["read"] : []),
  ]);
  if (fault === "reset") {
    assert.equal(run.current().phase, "busy");
    run.actions.reset();
    run.gate.resolve();
    await setImmediate();
  }
  assert.equal(run.current().phase, fault === "reset" ? "start" : "retry");
  assert.equal(run.actions.admission(), undefined);
  run.actions.receipt();
  assert.deepEqual(run.downloads, []);
}

// Even an exact match cannot clear a different tab's newly saved ballot.
for (const newer of [
  structuredClone({ ...packet, head: advanced }),
  structuredClone({ ...packet, submission: Uint8Array.of(1) }),
]) {
  const run = harness("verify");
  run.saved.set(file, structuredClone(packet));
  run.host.currentReply = { head: advanced, history: sample.changedEvidence };
  run.host.reportedHead = advanced;
  run.actions.open(file, digest);
  await setImmediate();
  run.actions.checkRecording();
  await setImmediate();
  assert.equal(run.events.at(-1), "verify");
  run.saved.set(file, newer);
  run.gate.resolve();
  await setImmediate();
  assert.deepEqual(run.events.slice(-2), ["clear", "read"]);
  assert.deepEqual(run.current(), {
    ...run.screens[0],
    phase: "retry",
    recordingCheck: "unavailable",
  });
  assert.deepEqual(run.saved.get(file), newer);
  const [original, replacement] = run.owned;
  assert(original && replacement);
  assert.deepEqual(original, structuredClone(packet));
  released(replacement);
  assert.equal(run.actions.admission(), undefined);
  run.actions.receipt();
  assert.deepEqual(run.downloads, []);
  run.actions.reset();
  released(original);
  assert.deepEqual(run.saved.get(file), newer);
}

// Backgrounding while reading, verifying or clearing cannot complete a
// check on the next screen, including a different assignment's open draft.
for (const paused of ["current", "verify", "clear"] as const) {
  const run = harness(paused);
  run.saved.set(file, structuredClone(packet));
  run.host.currentReply = { head: advanced, history: sample.changedEvidence };
  run.host.reportedHead = advanced;
  run.actions.open(file, digest);
  await setImmediate();
  run.actions.checkRecording();
  await setImmediate();
  assert.equal(run.events.at(-1), paused);
  run.actions.reset();
  delete run.host.currentReply;
  await run.begin(new File([], "new"), "yes");
  const shown = run.screens.length;
  run.gate.resolve();
  await setImmediate();
  assert.equal(run.screens.length, shown);
  assert.equal(run.current().phase, "sign");
  assert.equal(run.actions.admission(), undefined);
  assert.deepEqual(run.casts, []);
  if (paused !== "clear") {
    assert.deepEqual(run.saved.get(file), structuredClone(packet));
    assert(!run.events.includes("clear"));
  }
}

// An extension may change the head, but must still authorize the same revision.
for (const revision of [1, 2]) {
  const run = harness();
  run.host.assignedRevision = revision;
  run.host.displayedRevision = revision === 1 ? 2 : 1;
  await run.begin();
  assert.equal(run.current().phase, "error");
  assert.deepEqual(run.events, [...opening, "close:test"]);
  assert.equal(run.casts.length, 0);
}

// Failing to authenticate a reopened replacement leaves the packet intact.
{
  const run = harness();
  run.saved.set(file, structuredClone(packet));
  run.host.failure = "reissue";
  run.actions.open(file, digest);
  await setImmediate();
  assert.equal(run.current().phase, "error");
  assert.deepEqual(run.events, [...reopening, "close:test"]);
  assert.deepEqual(run.saved.get(file), structuredClone(packet));
}

// A recovered primary assignment expects revision one. A replacement
// receipt must not clear it, even with the correct head and tracker.
{
  const run = harness();
  run.host.primary = true;
  run.saved.set(file, structuredClone(packet));
  run.actions.open(file, digest);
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

// An exact retry may return an earlier witnessed packet after the live head
// has advanced. Save the verifier's own input only after the retry is cleared.
for (const pause of ["verify", "clear"] as const) {
  const run = harness(pause);
  run.host.sameHistory = true;
  run.host.failure = "cast";
  await run.begin();
  await run.submit();
  assert.equal(run.current().phase, "retry");
  assert.deepEqual(run.saved.get(file), structuredClone(packet));
  assert.equal(run.actions.admission(), undefined);

  run.actions.reset();
  // A replay must succeed without contacting the current-head service.
  run.host.failure = "current";
  run.actions.open(file, digest);
  await setImmediate();
  assert.equal(run.current().phase, "retry");
  const original = sample.changedEvidence;
  const transport = Buffer.concat([Buffer.of(42), original, Buffer.of(43)]);
  run.host.castReply = transport.subarray(1, -1);
  run.actions.retry();
  await setImmediate();
  assert.equal(run.events.at(-1), pause);
  assert.equal(run.actions.admission(), undefined);
  transport.fill(0);
  if (pause === "clear") {
    // The verifier can reuse both its input and its reply after returning.
    // The pending clear must hold onto the bytes and position it checked.
    const { verified, verdict } = run.host;
    assert(verified && verdict);
    assert.deepEqual(Buffer.from(verified), original);
    assert.equal(verdict.position, head.size);
    verified.fill(42);
    verdict.position = head.size - 1;
  }
  run.gate.resolve();
  await setImmediate();

  assert.equal(run.current().phase, "recorded");
  assert.equal(run.saved.size, 0);
  assert.deepEqual(run.downloads, []);
  if (pause === "verify") assert.deepEqual(Buffer.from(run.host.verified ?? []), original);
  const first = run.actions.admission();
  assert(first);
  assert.deepEqual(Object.keys(first).toSorted(), ["evidence", "position"]);
  assert.equal(first.position, head.size);
  assert.deepEqual(Buffer.from(first.evidence), original);
  first.evidence.fill(1);
  const second = run.actions.admission();
  assert(second);
  assert.deepEqual(Buffer.from(second.evidence), original);
  assert.equal(second.position, head.size);
  assert.deepEqual(run.downloads, []);
  run.actions.receipt();
  assert.deepEqual(run.downloads, [
    { name: "receipt-2.json", bytes: Buffer.from(JSON.stringify(receipt)) },
  ]);
  run.actions.reset();
  assert.equal(run.actions.admission(), undefined);
}

// Exercise the same background handler as the hosted app at both awaits and
// on the recorded screen. A late completion must never resurrect evidence.
{
  const tab = Object.assign(new EventTarget(), { hidden: true });
  const windowEvents = new EventTarget();
  Object.defineProperty(globalThis, "document", { configurable: true, value: tab });
  Object.defineProperty(globalThis, "window", { configurable: true, value: windowEvents });
  try {
    for (const [pause, target, event] of [
      ["verify", tab, "visibilitychange"],
      ["clear", windowEvents, "pagehide"],
      [undefined, tab, "freeze"],
    ] as const) {
      const run = harness(pause);
      const detach = onBackground(() => run.actions.reset());
      try {
        await run.begin();
        await run.submit();
        if (pause) {
          assert.equal(run.events.at(-1), pause);
          assert.equal(run.actions.admission(), undefined);
        } else {
          assert.equal(run.current().phase, "recorded");
          assert(run.actions.admission());
        }
        target.dispatchEvent(new Event(event));
        assert.equal(run.owned.length, 1);
        run.owned.forEach(released);
        assert.equal(run.current().phase, "start");
        assert.equal(run.actions.admission(), undefined);
        run.gate.resolve();
        await setImmediate();
        assert.equal(run.current().phase, "start");
        assert.equal(run.actions.admission(), undefined);
        run.actions.receipt();
        assert.deepEqual(run.downloads, []);
      } finally {
        detach();
      }
    }
  } finally {
    Reflect.deleteProperty(globalThis, "document");
    Reflect.deleteProperty(globalThis, "window");
  }
}

for (const length of [0, 16 * 1024 * 1024 + 1]) {
  const run = harness();
  run.host.castReply = new Uint8Array(length);
  await run.begin();
  await run.submit();
  assert.equal(run.current().phase, "retry");
  assert.equal(run.actions.admission(), undefined);
  assert.equal(run.checks.length, 0);
  assert.deepEqual(run.saved.get(file), structuredClone(packet));
}

console.log(
  "Hosted ballot session checked draft challenges, signing and tracker bindings, exact retries, public history recovery, local comparisons, background resets and receipt validation.",
);
