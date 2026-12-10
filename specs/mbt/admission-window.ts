// Replay the two clock checks in each trace. Quint supplies the snapshots,
// Lean independently decides whether a new slot or a freeze is allowed.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fieldsOf, item, itemsOf, textOf } from "../../tests/helpers.ts";
import { trace } from "./trace.ts";

const scratch = mkdtempSync(join(tmpdir(), "sv-window-"));
const requests: string[] = [];
const replies: string[] = [];
const tags: string[] = [];

function second(value: unknown) {
  const n = textOf(fieldsOf(value)["#bigint"]);
  assert(/^[0-3]$/.test(n));
  return n;
}

// Each action after init occupies one ITF step. D is a fresh dispatch,
// S a stale one, R the reservation after checking, F a freeze. Dashes
// denote ticks, restarts, completion and an exact retry outside this rule.
function scenario(name: string, actions: string) {
  const states = trace(scratch, "admission-window", "admissionWindow", name);
  assert.equal(states.length, actions.length + 1, name);
  for (const [i, action] of actions.split("").entries()) {
    if (action === "-") continue;
    const before = item(states, i);
    const after = item(states, i + 1);
    const vacant = textOf(before["slot"]) === "";
    const pending = !vacant && textOf(before["saved"]) === "";
    const frozen = textOf(before["frozenAt"]) !== "-";
    const checking = itemsOf(fieldsOf(after["checking"])["#set"]);
    const allowed =
      action === "F"
        ? before["frozenAt"] !== after["frozenAt"]
        : action === "R"
          ? before["slot"] !== after["slot"]
          : checking.length > 0;
    const op = action === "F" ? ["freeze", pending] : ["reserve", action !== "S", vacant];
    requests.push([...op, frozen, second(before["high"]), second(before["now"])].join(" "));
    replies.push(second(after["high"]) + " " + String(allowed));
    tags.push(name + " step " + (i + 1));
  }
}

try {
  scenario("preOpenTest", "D-DR");
  scenario("crossingTest", "-D-R");
  scenario("skewTest", "-D-R-DR");
  scenario("staleAtCutoffTest", "-S--DF");
  scenario("drainTest", "-DR-F--F---D");
  scenario("emptyFreezeTest", "-D-FR");
  const normal = replies.length;
  // Each weaker model must disagree with Lean at the intended decision.
  scenario("dispatchOnlyTest", "-D-R");
  const late = replies.length - 1;
  scenario("lostLatchTest", "-S--DR");
  const lost = late + 1;
  const output = execFileSync(
    process.env["LAKE"] || "lake",
    ["env", "lean", "--run", "tests/AdmissionWindow.lean", ...requests],
    { encoding: "utf8", timeout: 60000 },
  )
    .trim()
    .split("\n");
  assert.equal(output.length, replies.length);
  for (let i = 0; i < replies.length; i++) {
    if (i === late || i === lost) {
      assert.equal(item(replies, i), i === late ? "1 true" : "0 false", item(tags, i));
      assert.equal(item(output, i), "3 false", item(tags, i));
    } else assert.equal(item(output, i), item(replies, i), item(tags, i));
  }
  console.log(
    "Lean matched",
    normal,
    "clock decisions and rejected both weakened Quint transitions.",
  );
} finally {
  rmSync(scratch, { recursive: true, force: true });
}
