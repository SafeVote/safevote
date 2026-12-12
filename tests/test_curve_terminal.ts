// Exercise the same terminal controller and Lean-backed entry point used in the rehearsal.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { setImmediate as tick } from "node:timers/promises";
import { demoBallot, terminal } from "../ui/curve-review/app.ts";
import { referenceBallots } from "../ui/curve-review/ballots.ts";
import {
  createCurveReviewSession,
  type CurveReviewPort,
  type CurveRequest,
} from "../ui/curve-review/session.ts";

function controlled() {
  const jobs: { request: CurveRequest; signal: AbortSignal; accept(): void; fail(): void }[] = [];
  const port: CurveReviewPort = {
    sealAndVerify(request, signal) {
      return new Promise<Uint8Array>((resolve, reject) => {
        const fail = () => reject(Error("Test refusal"));
        jobs.push({ request, signal, accept: () => resolve(new Uint8Array(32)), fail });
        signal.addEventListener("abort", fail, { once: true });
      });
    },
  };
  const session = createCurveReviewSession(demoBallot, "on-leave", port);
  const screens: string[] = [];
  const ui = terminal("demo", session, (text) => screens.push(text));
  const lastScreen = () => screens.at(-1) ?? "";
  return { ui, session, jobs, screens, lastScreen };
}

async function editorJourney() {
  const { ui, session, jobs, screens, lastScreen } = controlled();
  assert.match(lastScreen(), /Contest 1 of 2/);
  ui.input("3");
  assert.match(lastScreen(), /listed number/);
  assert.equal(jobs.length, 0);
  ui.input("1");
  assert.match(lastScreen(), /Contest 2 of 2/);
  assert.deepEqual(jobs[0]?.request.marks, [1, 0]);
  ui.input("back");
  assert.match(lastScreen(), /Town hall \(selected\)/);
  ui.input("2");
  assert(jobs[0]?.signal.aborted);
  ui.input("skip");
  assert.match(lastScreen(), /Riverside park/);
  assert.match(lastScreen(), /library — No choice/);
  ui.input("change 3");
  assert.match(lastScreen(), /listed command/);
  ui.input("change 2");
  ui.input("back");
  assert.match(lastScreen(), /Review your choices/);
  ui.input("change 2");
  ui.input("3");
  assert.match(lastScreen(), /library — Bike racks/);
  ui.input("check");
  assert.match(lastScreen(), /0 of 2 contests checked/);
  ui.input("cancel");
  assert.match(lastScreen(), /Review your choices/);
  await tick();
  assert(!screens.some((line) => line.includes("passed all checks")));
  ui.input("check");
  await tick();
  for (let i = 0; i < 2; i++) {
    const job = jobs.at(-1);
    assert(job && !job.signal.aborted);
    assert.deepEqual(job.request.marks, i === 0 ? [0, 1] : [0, 0, 1]);
    job.accept();
    await tick();
  }
  assert(screens.some((line) => line.includes("1 of 2 contests checked")));
  assert.match(lastScreen(), /passed all checks/);
  ui.input("change 2");
  ui.input("skip");
  ui.input("check");
  const endAfterFailure = ui.endInput();
  jobs.at(-1)?.fail();
  assert.equal(await endAfterFailure, 1);
  assert.match(lastScreen(), /could not finish/);
  ui.input("check");
  assert.match(lastScreen(), /Checking your ballot/);
  assert.equal(ui.input("exit"), false);
  assert(jobs.at(-1)?.signal.aborted);
  await tick();
  assert.equal(session.state().disposed, true);
  assert.equal(ui.input("check"), false);
  assert.equal(lastScreen(), "Practice session ended.");
}

function referenceScreens() {
  for (const name of ["typical", "longest"] as const) {
    const layout = referenceBallots[name];
    const expected = name === "typical" ? 28 : 100;
    const session = createCurveReviewSession(layout, "on-review", {
      sealAndVerify: async () => {
        throw Error("Unexpected check");
      },
    });
    let screen = "";
    const ui = terminal(name, session, (text) => {
      screen = text;
    });
    assert(screen.includes(`Contest 1 of ${expected}`));
    ui.input("review");
    assert(screen.includes(`${expected}. District ${expected} community project — No choice`));
    ui.input(`change ${expected}`);
    assert(screen.includes(`Contest ${expected} of ${expected}`));
    ui.close();
  }
}

async function realTerminal(endAtCheck: boolean) {
  const child = spawn(process.execPath, ["ui/curve-review/app.ts", "demo"], {
    stdio: ["pipe", "pipe", "pipe"],
  });
  const finished = new Promise<number | null>((resolve, reject) => {
    child.once("error", reject);
    child.once("close", resolve);
  });
  const lines = createInterface({ input: child.stdout });
  const timeout = setTimeout(() => child.kill(), 60_000);
  let errors = "";
  child.stderr.setEncoding("utf8").on("data", (chunk: string) => {
    errors += chunk;
  });
  let sent = false;
  let checked = false;
  try {
    for await (const line of lines) {
      if (!sent && line.includes("Contest 1 of 2")) {
        sent = true;
        if (endAtCheck) child.stdin.end("2\n3\ncheck\n");
        else child.stdin.write("2\n3\ncheck\n");
      }
      if (line.includes("passed all checks")) {
        checked = true;
        if (!endAtCheck) child.stdin.end("exit\n");
      }
    }
    const code = await finished;
    assert.equal(code, 0, errors);
    assert(sent && checked, errors || "Expected a successful native ballot check");
  } finally {
    clearTimeout(timeout);
    lines.close();
    child.kill();
  }
}

await editorJourney();
referenceScreens();
await realTerminal(false);
await realTerminal(true);
console.log(
  "Terminal navigation, progress, cancellation, both reference ballots and local P-384 demo passed.",
);
