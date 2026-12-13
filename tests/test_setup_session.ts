// The setup panel owns one account and one displayed review. Pause each
// asynchronous boundary without a browser, timer, account service or signer.
import assert from "node:assert/strict";
import { setupSession, type SetupPorts, type SetupState } from "../remote/organizer/logic/setup.ts";
import type {
  ElectionReview,
  ProposalInput,
  ReviewScope,
} from "../remote/organizer/review-port.ts";

const proposal = {
  title: "Library hours",
  question: "Open on Sundays?",
  styles: ["west", "west", "east"],
} satisfies ProposalInput;
const scope: ReviewScope = {
  definition: "01".repeat(32),
  roll: "02".repeat(32),
  code: "03".repeat(32),
};
const review: ElectionReview = {
  ...scope,
  title: proposal.title,
  question: proposal.question,
  registrations: proposal.styles.map((style, i) => ({ handle: String(i + 4).repeat(64), style })),
  approved: false,
};
const approved = { ...review, approved: true };
const editor = { review: null, canPropose: true };
const mixedEditor = { ...editor, allowMixedTest: true };
const openEditor = { ...editor, allowOpenTally: true };
const bothEditor = { ...mixedEditor, allowOpenTally: true };
const openCount = { tally: "open" } as const;
const profile = { ballotProfile: "mixed-test" } as const;
type Request = "propose" | "approve" | "read";
type Call = Request | "reference";

function harness(request: Request = "read") {
  const events: { state: SetupState; focus: string | undefined }[] = [];
  const calls: Call[] = [];
  const writes: (ProposalInput | ReviewScope)[] = [];
  const host = { current: true, account: "first" };
  const replies: Record<Request, unknown> = {
    read: structuredClone(request === "propose" ? editor : { review }),
    propose: structuredClone({ review }),
    approve: structuredClone({ review: approved }),
  };
  let barrier: ((call: Call) => Promise<void> | undefined) | undefined;
  function pause(at: Call, occurrence = 1) {
    const entered = Promise.withResolvers<void>();
    const resume = Promise.withResolvers<void>();
    barrier = (call) => {
      if (call !== at || --occurrence !== 0) return undefined;
      barrier = undefined;
      entered.resolve();
      return resume.promise;
    };
    return { entered: entered.promise, resume: resume.resolve };
  }
  async function reply<T>(call: Call, value: T): Promise<T> {
    calls.push(call);
    await barrier?.(call);
    if (value instanceof Error) throw value;
    return value;
  }
  const ports: SetupPorts = {
    current: () => host.current,
    reference: () => reply("reference", host.account),
    read: () => reply("read", replies.read),
    propose(input) {
      writes.push(input);
      return reply("propose", replies.propose);
    },
    approve(input) {
      writes.push(input);
      return reply("approve", replies.approve);
    },
  };
  const session = setupSession(ports, (state, focus) => events.push({ state, focus }));
  const latest = () => events.at(-1);
  function displayed() {
    const state = latest()?.state;
    assert(state && typeof state === "object");
    return state;
  }
  function expect(state: SetupState, focus?: string) {
    assert.deepEqual(latest(), { state, focus });
  }
  return { session, events, host, calls, writes, replies, pause, displayed, expect };
}

for (const [response, expected] of [
  [editor, "propose"],
  [mixedEditor, "proposeMixed"],
  [openEditor, "proposeOpen"],
  [bothEditor, "proposeMixedOrOpen"],
  [{ review: null, allowOpenTally: true }, "unavailable"],
  [{ ...openEditor, canPropose: false }, "unavailable"],
  [{ ...openEditor, allowOpenTally: false }, "unavailable"],
  [{ ...openEditor, allowOpenTally: "true" }, "unavailable"],
  [{ ...openEditor, review }, "unavailable"],
  [{ review: { ...review, tally: "sum" } }, "unavailable"],
  [{ review: { ...review, ...openCount, ...profile } }, "unavailable"],
  [{ review: null, allowMixedTest: true }, "unavailable"],
  [{ review: null, canPropose: false, allowMixedTest: true }, "unavailable"],
  [{ ...editor, allowMixedTest: "true" }, "unavailable"],
  [{ ...mixedEditor, review }, "unavailable"],
  [{ review: { ...review, ballotProfile: "mixed" } }, "unavailable"],
  [{ review: { ...review, ballotProfile: undefined } }, "unavailable"],
  [{ review: null }, "unassigned"],
  [{ review }, review],
  [{ review: approved }, approved],
  [{ review: { ...review, roll: "bad" } }, "unavailable"],
  [Error("offline"), "unavailable"],
  [Error("not-found"), null],
  [Error("sign-in-required"), "signin"],
  [Error("fresh-sign-in-required"), "signin"],
  [Error("review-forbidden"), "forbidden"],
] as const) {
  const h = harness();
  h.replies.read = response;
  await h.session.load();
  assert.equal(h.events[0]?.state, null);
  h.expect(expected);
  if (expected === approved) {
    await h.session.submit(h.displayed());
    assert.deepEqual(h.writes, []);
  }
}

{
  const h = harness();
  await h.session.load();
  assert.deepEqual(h.calls, ["reference", "read", "reference"]);
  h.host.account = "other";
  await h.session.load();
  h.expect("forbidden");
  assert.deepEqual(h.calls.slice(3), ["reference"]);
}
{
  const h = harness();
  const gate = h.pause("read");
  const work = h.session.load();
  await gate.entered;
  h.expect(null);
  h.host.account = "other";
  gate.resume();
  await work;
  h.expect("forbidden");
  assert(!h.events.some(({ state }) => state && typeof state === "object"));
}

{
  const h = harness("propose");
  await h.session.load();
  const input = structuredClone(proposal);
  const gate = h.pause("reference");
  const work = h.session.submit(input);
  await gate.entered;
  input.title = "Edited after submitting";
  input.styles.reverse();
  await h.session.submit(input);
  gate.resume();
  await work;
  h.expect(review, "review");
  const shown = h.displayed();
  assert(Object.isFrozen(shown) && Object.isFrozen(shown.registrations));
  assert(shown.registrations.every((row) => Object.isFrozen(row)));
  await h.session.submit(structuredClone(shown));
  assert.deepEqual(h.writes, [proposal]);
  await Promise.all([h.session.submit(shown), h.session.submit(shown)]);
  h.expect(approved, "approved");
  await h.session.submit(shown);
  await h.session.submit(h.displayed());
  assert.deepEqual(h.writes, [proposal, scope]);
  assert.deepEqual(h.calls, [
    "reference",
    "read",
    "reference",
    "reference",
    "propose",
    "reference",
    "reference",
    "approve",
    "reference",
  ]);
}

{
  const h = harness("propose");
  await h.session.load();
  await h.session.submit({ ...proposal, title: " " });
  h.expect("proposalFailed", "problem");
  assert.deepEqual(h.writes, []);
}

const schedule = { opens: 1, closes: 10, publicUntil: 20, archiveUntil: 30 };
const scheduled = { ...review, schedule };
const confirmed = { ...scheduled, approved: true };
{
  const h = harness("propose");
  await h.session.load();
  await h.session.submit({ ...proposal, ...profile });
  h.expect("proposalFailed", "problem");
  assert.deepEqual(h.writes, []);
}
for (const [capabilities, invalid] of [
  [editor, openCount],
  [mixedEditor, openCount],
  [openEditor, profile],
  [bothEditor, { ...openCount, ...profile }],
  [bothEditor, { ...openCount, schedule }],
] as const) {
  const h = harness("propose");
  h.replies.read = capabilities;
  await h.session.load();
  await h.session.submit({ ...proposal, ...invalid });
  h.expect("proposalFailed", "problem");
  assert.deepEqual(h.writes, []);
}
{
  const h = harness("propose");
  h.replies.read = bothEditor;
  await h.session.load();
  h.expect("proposeMixedOrOpen");
  h.replies.read = mixedEditor;
  await h.session.load();
  h.expect("proposeMixed");
  await h.session.submit({ ...proposal, ...openCount });
  h.expect("proposalFailed", "problem");
  assert.deepEqual(h.writes, []);
}
for (const [capabilities, state, extras] of [
  [mixedEditor, "proposeMixed", {}],
  [mixedEditor, "proposeMixed", profile],
  [mixedEditor, "proposeMixed", { schedule, ...profile }],
  [openEditor, "proposeOpen", openCount],
  [bothEditor, "proposeMixedOrOpen", {}],
  [bothEditor, "proposeMixedOrOpen", openCount],
  [bothEditor, "proposeMixedOrOpen", profile],
] as const) {
  const h = harness("propose");
  h.replies.read = capabilities;
  h.replies.propose = { review: { ...review, ...extras } };
  h.replies.approve = { review: { ...approved, ...extras } };
  await h.session.load();
  h.expect(state);
  await h.session.submit({ ...proposal, ...extras });
  h.expect({ ...review, ...extras }, "review");
  await h.session.submit(h.displayed());
  h.expect({ ...approved, ...extras }, "approved");
  assert.deepEqual(h.writes, [
    { ...proposal, ...extras },
    { ...scope, ...extras },
  ]);
}
for (const [requested, received] of [
  [profile, {}],
  [{}, profile],
  [openCount, {}],
  [{}, openCount],
  [openCount, profile],
  [profile, openCount],
] as const) {
  const h = harness("propose");
  h.replies.read = bothEditor;
  h.replies.propose = { review: { ...review, ...received } };
  await h.session.load();
  await h.session.submit({ ...proposal, ...requested });
  h.expect("stale", "problem");
  assert.deepEqual(h.writes, [{ ...proposal, ...requested }]);
}
{
  const h = harness("propose");
  await h.session.load();
  const input = { ...proposal, schedule: { ...schedule } };
  h.replies.propose = { review: scheduled };
  h.replies.approve = { review: confirmed };
  const gate = h.pause("reference");
  const work = h.session.submit(input);
  await gate.entered;
  input.schedule.opens++;
  gate.resume();
  await work;
  h.expect(scheduled, "review");
  await h.session.submit(h.displayed());
  h.expect(confirmed, "approved");
  assert.deepEqual(h.writes, [
    { ...proposal, schedule },
    { ...scope, schedule },
  ]);
}
{
  const h = harness("propose");
  h.replies.propose = { review: scheduled };
  await h.session.load();
  await h.session.submit(proposal);
  h.expect("stale", "problem");
  assert.deepEqual(h.writes, [proposal]);
}
{
  const h = harness();
  const input = structuredClone(scheduled);
  const reply = structuredClone(confirmed);
  h.replies.read = { review: input };
  h.replies.approve = { review: reply };
  await h.session.load();
  const shown = h.displayed();
  assert(shown.schedule && Object.isFrozen(shown.schedule));
  input.schedule.opens++;
  h.expect(scheduled);
  await h.session.submit(shown);
  reply.schedule.archiveUntil++;
  h.expect(confirmed, "approved");
  assert.deepEqual(h.writes, [{ ...scope, schedule }]);
}
for (const reply of [
  review,
  { ...scheduled, schedule: { ...schedule, closes: schedule.closes + 1 } },
]) {
  const h = harness("propose");
  await h.session.load();
  h.replies.propose = { review: reply };
  await h.session.submit({ ...proposal, schedule });
  h.expect("stale", "problem");
  assert.deepEqual(h.writes, [{ ...proposal, schedule }]);
}

for (const field of ["opens", "closes", "publicUntil", "archiveUntil"] as const) {
  const { [field]: removed, ...partial } = schedule;
  for (const invalid of [partial, { ...schedule, [field]: Number.MAX_SAFE_INTEGER }]) {
    const h = harness();
    h.replies.read = { review: { ...review, schedule: invalid } };
    await h.session.load();
    h.expect("unavailable");
    assert.deepEqual(h.writes, []);
  }
  const h = harness();
  h.replies.read = { review: scheduled };
  await h.session.load();
  h.replies.approve = { review: { ...confirmed, schedule: { ...schedule, [field]: removed + 1 } } };
  await h.session.submit(h.displayed());
  h.expect("stale", "problem");
  assert.deepEqual(h.writes, [{ ...scope, schedule }]);
}
for (const [before, after] of [
  [scheduled, approved],
  [review, confirmed],
  [{ ...review, ...profile }, approved],
  [review, { ...approved, ...profile }],
  [{ ...review, ...openCount }, approved],
  [review, { ...approved, ...openCount }],
  [
    { ...review, ...openCount },
    { ...approved, ...profile },
  ],
] as const) {
  const h = harness();
  h.replies.read = { review: before };
  await h.session.load();
  h.replies.approve = { review: after };
  await h.session.submit(h.displayed());
  h.expect("stale", "problem");
  h.session.suspend();
  h.replies.read = { review: after };
  await h.session.load();
  h.expect("stale");
  h.replies.read = { review: before };
  await h.session.load();
  h.expect(before);
  const other = { ...after, definition: "be".repeat(32) };
  h.replies.read = { review: other };
  await h.session.load();
  h.expect(other);
}

// A changed handle or order matters even when the style and all three
// digests match. The first two voters deliberately share one style.
const [first, second, third] = review.registrations;
assert(first && second && third);
for (const changed of [
  review,
  { ...approved, title: "Another election" },
  { ...approved, question: "Open on Saturdays?" },
  { ...approved, code: "af".repeat(32) },
  { ...approved, definition: "af".repeat(32) },
  { ...approved, roll: "af".repeat(32) },
  { ...approved, registrations: [{ ...first, style: "east" }, second, third] },
  { ...approved, registrations: [{ ...first, handle: "de".repeat(32) }, second, third] },
  { ...approved, registrations: [second, first, third] },
]) {
  const h = harness();
  await h.session.load();
  h.replies.approve = { review: changed };
  await h.session.submit(h.displayed());
  h.expect("stale", "problem");
  assert.deepEqual(h.writes, [scope]);
}

{
  const h = harness();
  const incoming = { ...review, registrations: [...review.registrations] };
  const acknowledged = { ...approved, registrations: [...approved.registrations] };
  h.replies.read = { review: incoming };
  h.replies.approve = { review: acknowledged };
  await h.session.load();
  const stale = h.displayed();
  await h.session.load();
  await h.session.submit(stale);
  assert.deepEqual(h.writes, []);
  incoming.code = "ff".repeat(32);
  incoming.registrations.reverse();
  h.expect(review);
  await h.session.submit(h.displayed());
  acknowledged.title = "Replaced after approval";
  acknowledged.registrations.reverse();
  h.expect(approved, "approved");
  assert.deepEqual(h.writes, [scope]);
}

for (const request of ["propose", "approve"] as const) {
  const failure = request === "approve" ? "unconfirmed" : "proposalFailed";
  for (const [response, expected] of [
    [Error("connection-lost"), failure],
    [{ review: { ...review, registrations: [] } }, failure],
    [Error("stale-review"), "stale"],
    [Error("fresh-sign-in-required"), "signin"],
    [Error("review-forbidden"), "forbidden"],
    [{ review: request === "propose" ? approved : review }, "stale"],
  ] as const) {
    const h = harness(request);
    await h.session.load();
    const input = request === "propose" ? proposal : h.displayed();
    h.replies[request] = response;
    await h.session.submit(input);
    h.expect(expected, "problem");
    await h.session.submit(input);
    assert.equal(h.writes.length, 1);
  }

  // An interrupted response might follow a committed write. Refreshing
  // the same screen must not let a second write race that pending reply.
  {
    const h = harness(request);
    await h.session.load();
    h.replies[request] = Error("connection-lost");
    const gate = h.pause(request);
    const work = h.session.submit(request === "propose" ? proposal : h.displayed());
    await gate.entered;
    await h.session.load();
    const current = request === "propose" ? proposal : h.displayed();
    await h.session.submit(current);
    const count = h.events.length;
    gate.resume();
    await work;
    assert.equal(h.events.length, count);
    assert.equal(h.writes.length, 1);
    h.replies[request] = { review: request === "propose" ? review : approved };
    await h.session.submit(current);
    assert.equal(h.writes.length, 2);
    h.expect(
      request === "propose" ? review : approved,
      request === "propose" ? "review" : "approved",
    );
  }

  for (const when of ["before", "during"]) {
    const h = harness(request);
    await h.session.load();
    const input = request === "propose" ? proposal : h.displayed();
    if (when === "before") h.host.account = "other";
    const gate = h.pause(request);
    const work = h.session.submit(input);
    if (when === "during") {
      await gate.entered;
      h.host.account = "other";
      gate.resume();
    }
    await work;
    h.expect("forbidden", "problem");
    assert.equal(h.writes.length, when === "before" ? 0 : 1);
  }
}

for (const request of ["read", "propose", "approve"] as const) {
  for (const stage of ["before", "during", "after"]) {
    for (const invalidation of ["reload", "suspend", "dispose", "inactive"]) {
      const h = harness(request);
      if (request !== "read") await h.session.load();
      const gate = h.pause(stage === "during" ? request : "reference", stage === "after" ? 2 : 1);
      const input = request === "approve" ? h.displayed() : proposal;
      const work = request === "read" ? h.session.load() : h.session.submit(input);
      await gate.entered;
      if (invalidation === "reload") {
        h.replies.read = { review: approved };
        await h.session.load();
        h.expect(approved);
      } else if (invalidation === "suspend") {
        h.session.suspend();
        h.expect(null);
      } else if (invalidation === "dispose") h.session.dispose();
      else h.host.current = false;
      const count = h.events.length;
      const calls = h.calls.length;
      gate.resume();
      await work;
      if (invalidation === "dispose" || invalidation === "inactive") {
        await h.session.load();
        await h.session.submit(input);
      }
      assert.equal(h.events.length, count);
      assert.equal(h.calls.length, calls);
      assert.equal(h.writes.length, request === "read" || stage === "before" ? 0 : 1);
    }
  }
}
console.log("Setup snapshots, account changes, single submissions and delayed responses passed.");
