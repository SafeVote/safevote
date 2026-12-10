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

// One step per Quint transition. A dash skips a clock tick, restart,
// completion or exact retry. Stale pending requests still observe time.
type Step = "-" | "A" | "B" | "staleB" | "reserveA" | "reserveB" | "freeze";
function scenario(name: string, ...actions: Step[]) {
  const states = trace(scratch, "admission-window", "admissionWindow", name);
  assert.equal(states.length, actions.length + 1, name);
  for (const [i, action] of actions.entries()) {
    if (action === "-") continue;
    const before = item(states, i);
    const after = item(states, i + 1);
    const vacant = textOf(before["slot"]) === "";
    const pending = !vacant && textOf(before["saved"]) === "";
    const frozen = textOf(before["frozenAt"]) !== "-";
    const checking = itemsOf(fieldsOf(after["checking"])["#set"]);
    const previous = itemsOf(fieldsOf(before["checking"])["#set"]);
    const packet = action === "A" || action === "reserveA" ? "A" : "B";
    let allowed: boolean;
    if (action === "freeze") allowed = before["frozenAt"] !== after["frozenAt"];
    else if (action === "reserveA" || action === "reserveB") {
      assert(previous.includes(packet) && !checking.includes(packet));
      allowed = before["slot"] !== after["slot"];
      if (allowed) assert.equal(after["slot"], packet);
    } else {
      assert(!previous.includes(packet));
      allowed = checking.includes(packet);
    }
    const op = action === "freeze" ? ["freeze", pending] : ["reserve", action !== "staleB", vacant];
    requests.push([...op, frozen, second(before["high"]), second(before["now"])].join(" "));
    replies.push(second(after["high"]) + " " + String(allowed));
    tags.push(name + " step " + (i + 1));
  }
}

try {
  scenario("preOpenTest", "A", "-", "A", "reserveA");
  scenario("concurrentTest", "-", "A", "staleB", "B", "reserveB", "reserveA");
  scenario("crossingTest", "-", "A", "-", "reserveA");
  scenario("skewTest", "-", "A", "-", "reserveA", "-", "A", "reserveA");
  scenario("staleAtCutoffTest", "-", "staleB", "-", "-", "A", "freeze");
  scenario("stalePendingTest", "-", "B", "reserveB", "-", "-", "staleB", "-", "-", "-", "freeze");
  scenario(
    "drainTest",
    "-",
    "A",
    "reserveA",
    "-",
    "freeze",
    "-",
    "-",
    "freeze",
    "-",
    "-",
    "-",
    "B",
  );
  scenario("emptyFreezeTest", "-", "B", "-", "freeze", "reserveB");
  const normal = replies.length;
  // Each weaker model must disagree with Lean at the intended decision.
  scenario("dispatchOnlyTest", "-", "A", "-", "reserveA");
  const late = replies.length - 1;
  scenario("lostLatchTest", "-", "staleB", "-", "-", "A", "reserveA");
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
