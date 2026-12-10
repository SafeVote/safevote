import assert from "node:assert/strict";
import { initialProposal, validateProposal } from "../remote/organizer/logic/proposal-form.ts";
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
