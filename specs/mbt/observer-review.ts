// Replay review, comparison and paired handout decisions against the CLI.
// The fixture provides the register state for each handout. This replay
// does not exercise the separate commits in the distribution model.
import assert from "node:assert/strict";
import { fieldsOf, item, parse } from "../../tests/helpers.ts";
import { trace } from "./trace.ts";

type Approval = "R" | "A" | "Alt" | "B" | "C" | "D" | "Bad";
type Outcome = "same-approval" | "same-statement" | "signed-disagreement";

interface Office {
  // The signed fixture checks the entire CLI reply, including digests,
  // and returns stdout only after confirming exit status and file changes.
  compare(other: Approval, expected?: Outcome): string;
  review(prior: Approval, next: Approval, accepted: boolean): string;
  distribute(pin: Approval, approval: Approval, accepted: boolean): string;
}

export function replayObserver(dir: string, office: Office): void {
  const run = (name: string) => trace(dir, "observer-review", "observerReview", name);
  const invalid = run("invalidTest");
  const fork = run("forkTest");
  const duplicate = run("duplicateTest");
  const alternate = run("alternateTest");
  const withheld = run("withheldTest");
  const rotation = run("rotationTest");
  let checks = 0;

  function check(states: ReturnType<typeof run>, i: number, pin: Approval, observed: string) {
    const after = item(states, i);
    assert.equal(item(states, i - 1)["pin"], pin);
    assert.equal(after["pin"], pin);
    assert.equal(after["event"], observed);
    checks++;
  }

  // Failed comparisons emit no partial verdict. Both conflicting office
  // decisions can independently pass review against the same root.
  function pair(
    states: ReturnType<typeof run>,
    i: number,
    pin: Approval,
    other: Approval,
    result?: Outcome,
  ) {
    const reply = office.compare(other, result);
    check(states, i, pin, reply ? String(fieldsOf(parse(reply))["result"]) : "reject");
  }
  function review(
    states: ReturnType<typeof run>,
    i: number,
    prior: Approval,
    next: Approval,
    accepted: boolean,
  ) {
    const reply = office.review(prior, next, accepted);
    check(states, i, prior, reply ? "review" : "reject");
    if (reply) assert.equal(item(states, i)["reviewed"], next);
  }
  function handout(
    states: ReturnType<typeof run>,
    i: number,
    pin: Approval,
    next: Approval,
    accepted: boolean,
  ) {
    const reply = office.distribute(pin, next, accepted);
    check(states, i, pin, reply ? "send" : "reject");
    if (reply) assert.equal(item(states, i)["delivered"], next);
  }

  review(invalid, 1, "R", "R", false);
  review(invalid, 2, "R", "C", false);
  pair(invalid, 3, "R", "Bad");
  pair(invalid, 4, "R", "C");
  review(fork, 1, "R", "A", true);
  review(fork, 2, "R", "B", true);
  pair(fork, 3, "R", "B", "signed-disagreement");
  pair(duplicate, 3, "A", "A", "same-approval");
  handout(duplicate, 4, "A", "B", false);
  review(alternate, 3, "A", "D", false);
  pair(alternate, 4, "A", "Alt", "same-statement");
  handout(withheld, 4, "A", "A", true);
  review(withheld, 5, "A", "C", true);
  handout(withheld, 7, "C", "A", false);
  handout(rotation, 6, "C", "C", true);

  // Reuse the strict refusals above at the first divergence. Neither weak
  // decision grants a new register pin or handout in this rehearsal.
  assert.equal(item(run("revisionOnlyTest"), 3)["reviewed"], "D");
  assert.equal(item(run("missingDigestTest"), 3)["delivered"], "B");
  console.log(`Compared ${checks} observer CLI decisions and two weaker controls.`);
}
