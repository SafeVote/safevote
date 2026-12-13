import assert from "node:assert/strict";
import { initialProposal, validateProposal } from "../remote/organizer/logic/proposal-form.ts";
import { utcSeconds } from "../remote/organizer/utc.ts";
import { proposalInput } from "../remote/organizer/review-port.ts";

const draft = initialProposal();
assert.deepEqual(draft, { title: "", question: "", styles: ["west", "west", "east"] });
assert.deepEqual(validateProposal(draft), { ok: false, errors: ["title", "question"] });
draft.title = "  Cedar County ";
draft.question = " Open the library on weekends?  ";
draft.styles[0] = "east";
assert.deepEqual(initialProposal(), { title: "", question: "", styles: ["west", "west", "east"] });

const submitted = validateProposal(draft);
assert(submitted.ok);
assert.equal(draft.title, "  Cedar County ");
assert.equal(draft.question, " Open the library on weekends?  ");
assert.deepEqual(draft.styles, ["east", "west", "east"]);
draft.title = "Changed";
draft.question = "A different question?";
draft.styles.fill("west");
assert.deepEqual(submitted.value, {
  title: "Cedar County",
  question: "Open the library on weekends?",
  styles: ["east", "west", "east"],
});
assert.deepEqual(proposalInput(submitted.value), submitted.value);

const valid = submitted.value;
const times = {
  opens: "1970-01-01T00:00:00Z",
  closes: "2030-01-02T00:00:02Z",
  publicUntil: "2030-02-01T00:00:03Z",
  archiveUntil: "2106-02-07T06:28:16Z",
};
const timed = validateProposal({ ...valid, schedule: times }, utcSeconds);
assert(timed.ok);
assert.deepEqual(timed.value, {
  ...valid,
  schedule: { opens: 0, closes: 1893542402, publicUntil: 1896134403, archiveUntil: 4294967296 },
});
assert(Object.isFrozen(timed.value.schedule));
const mixed = { ...valid, ballotProfile: "mixed-test" } as const;
assert.deepEqual(validateProposal(mixed), { ok: false, errors: ["ballotProfile"] });
assert.deepEqual(validateProposal(mixed, utcSeconds, true), { ok: true, value: mixed });
assert.deepEqual(validateProposal(valid, utcSeconds, true), { ok: true, value: valid });
assert.deepEqual(validateProposal({ ...mixed, schedule: times }, utcSeconds, true), {
  ok: true,
  value: { ...timed.value, ballotProfile: "mixed-test" },
});
const openDraft = { ...valid, tally: "open" } as const;
for (const allowMixed of [false, true]) {
  assert.deepEqual(validateProposal(openDraft, utcSeconds, allowMixed, false), {
    ok: false,
    errors: ["tally"],
  });
  assert.deepEqual(validateProposal(openDraft, utcSeconds, allowMixed, true), {
    ok: true,
    value: openDraft,
  });
}
for (const incompatible of [{ ballotProfile: "mixed-test" }, { schedule: times }]) {
  assert.deepEqual(validateProposal({ ...openDraft, ...incompatible }, utcSeconds, true, true), {
    ok: false,
    errors: ["tally"],
  });
}
for (const tally of [undefined, null, false, "sum", "OPEN", {}]) {
  assert.deepEqual(validateProposal({ ...valid, tally }, utcSeconds, true, true), {
    ok: false,
    errors: ["tally"],
  });
}
// Deselecting the open count restores the ordinary proposal and enables mixed credentials.
const editing = initialProposal();
Object.assign(editing, valid);
editing.tally = "open";
const openSubmission = validateProposal(editing, utcSeconds, true, true);
delete editing.tally;
assert.deepEqual(validateProposal(editing, utcSeconds, true, true), { ok: true, value: valid });
editing.ballotProfile = "mixed-test";
assert.deepEqual(validateProposal(editing, utcSeconds, true, true), { ok: true, value: mixed });
assert.deepEqual(openSubmission, { ok: true, value: openDraft });

for (const ballotProfile of [undefined, null, "", "mixed", "MIXED-TEST", {}]) {
  assert.deepEqual(validateProposal({ ...valid, ballotProfile }, utcSeconds, true), {
    ok: false,
    errors: ["ballotProfile"],
  });
}
for (const schedule of [undefined, null, {}, timed.value.schedule]) {
  assert.deepEqual(validateProposal({ ...valid, schedule }, utcSeconds), {
    ok: false,
    errors: ["opens", "closes", "publicUntil", "archiveUntil"],
  });
}
for (const field of Object.keys(times)) {
  for (const text of [
    undefined,
    "",
    "2029-02-29T12:00:00Z",
    "2028-02-29T24:00:00Z",
    "2030-01-01T00:00Z",
    "2030-01-01T00:00:00",
    "2030-01-01T00:00:00+01:00",
    "2030-01-01T00:00:00.000Z",
    "2030-01-01T00:00:00Z ",
    "1969-12-31T23:59:59Z",
  ]) {
    assert.deepEqual(
      validateProposal({ ...valid, schedule: { ...times, [field]: text } }, utcSeconds),
      { ok: false, errors: [field] },
    );
  }
}
assert.equal(utcSeconds("2028-02-29T12:00:00Z"), 1835438400);

for (const label of ["a".repeat(256), "é".repeat(128), "🗳".repeat(64)]) {
  const value = { ...valid, title: label, question: label };
  assert.deepEqual(validateProposal(value), { ok: true, value });
}
for (const label of [" ", "a".repeat(257), "é".repeat(128) + "x", "a\u0000b", "a\n", "\ud800"]) {
  assert.deepEqual(validateProposal({ ...valid, title: label }), { ok: false, errors: ["title"] });
  assert.deepEqual(validateProposal({ ...valid, question: label }), {
    ok: false,
    errors: ["question"],
  });
}

assert.deepEqual(validateProposal({ title: " ", question: "", styles: ["north", "west", ""] }), {
  ok: false,
  errors: ["title", "question", 0, 2],
});
for (const [styles, errors] of [
  [[], [0, 1, 2]],
  [["east", "west"], [2]],
  [["east", "East", "west"], [1]],
  [["east", "west", "east", "west"], [3]],
  [Array<string>(3), [0, 1, 2]],
] as const) {
  assert.deepEqual(validateProposal({ ...valid, styles }), { ok: false, errors });
}

console.log(
  "Proposal defaults, ordered field errors, label limits and submission snapshots passed.",
);
