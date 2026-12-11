// Compare the durable interlock and three real SQL commits with the observable part of observerPause.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { hash } from "node:crypto";
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fieldsOf, item, parse } from "../../tests/helpers.ts";
import { trace } from "./trace.ts";

type Cut = "verified" | "stopped" | "filed" | "copied";
type Run = (args: string[], output?: string, message?: string) => string;

export function replayPause(cwd: string, old: string[], current: string[], run: Run): void {
  const read = (name: string) => readFileSync(join(cwd, name));
  const digest = (name: string) => hash("sha256", read(name));
  const root = digest("first");
  const first = [
    ...old,
    "--current-revision",
    "1",
    "--authorization",
    "first",
    "--current-digest",
    root,
  ];
  const prior = ["--prior-revision", "1", "--prior-authorization", "first", "--prior-digest", root];
  const decision = {
    firstSha256: digest("second"),
    previousSha256: root,
    result: "signed-disagreement",
    revision: 2,
    secondSha256: digest("fork"),
  };
  function initialize(file: string) {
    const paths = [
      "--register",
      file,
      "--reviewer",
      join("independent", file),
      "--pause-store",
      join("authority", file),
    ];
    const reply = run(
      ["initialize", ...first, ...paths],
      file,
      `Initialized register at revision 1 with SHA-256 ${root}.`,
    );
    const match = /Pause ID ([0-9a-f]{64})/.exec(reply);
    assert(match);
    return [...paths, "--pause-id", item(match, 1)];
  }
  const desk = "pause.sqlite";
  const reviewer = join("independent", desk);
  const authority = join("authority", desk);
  const registers = initialize(desk);
  initialize("foreign.sqlite"); // Same signed root, different register pair and authority.
  const handout = ["distribute", ...first, ...registers];
  const advance = [
    "advance",
    ...current,
    ...prior,
    "--authorization",
    "second",
    "--next-digest",
    decision.firstSha256,
    ...registers,
  ];
  const pause = [
    "pause",
    ...current.slice(0, 4),
    item(current, 7),
    ...prior,
    "--first",
    ...current.slice(4, 7),
    "second",
    "--second",
    ...old.slice(4, 7),
    "fork",
    ...registers,
  ];
  const interlock = authority + ".interlock";
  const initial = read(interlock);
  const pinned = fieldsOf(parse(initial.toString()));
  assert.equal(pinned["pause"], null);
  assert.equal(hash("sha256", initial), item(registers, -1));
  const sealed = Buffer.from(JSON.stringify({ ...pinned, pause: decision }) + "\n");
  const backup = [desk, reviewer, authority].map((name) => ({ name, bytes: read(name) }));

  function stopped(name: string) {
    const db = new DatabaseSync(join(cwd, name), { readOnly: true });
    try {
      const table = name === authority ? "observer_pause" : "observer_register";
      const row = db.prepare("SELECT body,checksum FROM " + table + " WHERE id=1").get();
      assert(row && row["body"] instanceof Uint8Array && row["checksum"] instanceof Uint8Array);
      const body = Buffer.from(row["body"]);
      assert.equal(hash("sha256", body), Buffer.from(row["checksum"]).toString("hex"));
      const fields = fieldsOf(parse(body.toString()));
      if (name === authority) assert.deepEqual(body, fields["pause"] === null ? initial : sealed);
      else assert.deepEqual(fields["history"], [root]);
      const evidence = fields["pause"];
      if (evidence === null) return false;
      assert.deepEqual(evidence, decision);
      return true;
    } finally {
      db.close();
    }
  }
  function locked() {
    const bytes = read(interlock);
    if (bytes.equals(initial)) return false;
    assert.deepEqual(bytes, sealed);
    return true;
  }
  const observe = (phase = "idle", event = "", evidence = "") => ({
    phase,
    event,
    evidence,
    interlock: locked(),
    authority: stopped(authority),
    reviewer: stopped(reviewer),
    desk: stopped(desk),
  });
  function restore(includeAuthority = false) {
    // Restore a whole stopped test copy, including the absence of a
    // rollback journal. Never overwrite the interlock in a DB restore.
    for (const { name, bytes } of backup) {
      if (!includeAuthority && name === authority) continue;
      rmSync(join(cwd, name + "-journal"), { force: true });
      writeFileSync(join(cwd, name), bytes);
    }
    return observe();
  }
  function loseInterlock() {
    // Restore an earlier valid ACTIVE file. A missing file would fail closed.
    writeFileSync(join(cwd, interlock), initial);
    return observe();
  }
  function reset() {
    restore(true);
    assert.deepEqual(loseInterlock(), open);
  }
  // All four cuts share the prefix of this trace. Derive the expected
  // report from its durable flags, independently of the direct file reads.
  const restored = trace(cwd, "observer-pause", "observerPause", "restoredTest");
  function inspect(phase: Cut | "complete") {
    const state = restored.find((s) =>
      phase === "complete" ? s["desk"] === true : s["phase"] === phase,
    );
    assert(state);
    const flags = [state["interlock"], state["authority"], state["reviewer"], state["desk"]];
    const recordedBy = ["interlock", "pause-store", "reviewer", "register"].filter(
      (_, i) => flags[i],
    );
    const status = flags.every(Boolean)
      ? "complete"
      : flags.some(Boolean)
        ? "partial"
        : "no-record";
    // run() also checks that no file changed, including any leftover journal.
    run(
      pause.with(0, "check-pause"),
      undefined,
      JSON.stringify({ recordedBy, revision: decision.revision, status }),
    );
  }
  function interrupt(phase: Cut, status: number) {
    const driver = join(import.meta.dirname, "..", "..", "tests", "observer-pause-crash.py");
    const result = spawnSync("python3", ["-IB", driver, phase, ...pause], {
      cwd,
      encoding: "utf8",
      timeout: 120000,
      maxBuffer: 2048,
    });
    assert.ifError(result.error);
    assert.equal(result.status, status, result.stderr);
    assert.equal(result.stdout, "");
    assert.equal(result.stderr, "");
    inspect(phase);
    return observe(phase);
  }
  const refuse = (args: string[]) => {
    run(args);
    return observe("idle", "refused");
  };
  const publish = (output: string) => {
    run(handout, output, "Checked distribution copy for revision 1.");
    return observe("idle", "handout", "current");
  };

  // Equal prefixes share measurements. The phases name the forced exits.
  // Ghost history and a publisher's remembered answer are not stored fields.
  let states = 0;
  function compare(name: string, actual: ReturnType<typeof observe>[]) {
    const steps =
      name === "restored" ? restored : trace(cwd, "observer-pause", "observerPause", name + "Test");
    const expected = steps.map((state) => ({
      phase: state["phase"],
      event: state["event"],
      evidence: state["evidence"],
      interlock: state["interlock"],
      authority: state["authority"],
      reviewer: state["reviewer"],
      desk: state["desk"],
    }));
    states += expected.length;
    if (name === "cached") {
      // Only the weakened model can reuse the successful preflight.
      assert.deepEqual(item(expected, -1), {
        ...item(actual, -1),
        event: "handout",
        evidence: "cached",
      });
      assert.equal(item(actual, -1).event, "refused");
      assert.deepEqual(actual.slice(0, -1), expected.slice(0, -1));
    } else assert.deepEqual(actual, expected, name);
  }
  const open = observe();
  compare("active", [open, publish("active.json")]);
  compare("missing", [
    open,
    refuse(handout.with(handout.indexOf(authority), "authority/missing.sqlite")),
    refuse(advance.with(advance.indexOf(authority), "authority/foreign.sqlite")),
  ]);
  // Cross the other operation with each failure as well.
  refuse(advance.with(advance.indexOf(authority), "authority/missing.sqlite"));
  refuse(handout.with(handout.indexOf(authority), "authority/foreign.sqlite"));
  const verified = interrupt("verified", 46);
  compare("earlyCrash", [open, verified, observe(), publish("early.json")]);

  reset();
  const sealedOnly = interrupt("stopped", 49);
  const interrupted = [open, verified, sealedOnly, observe()];
  compare("interlock", [...interrupted, refuse(handout), refuse(advance)]);
  compare("lostInterlock", [...interrupted, loseInterlock(), publish("lost.json")]);

  reset();
  run(
    ["check-register", ...first, ...registers],
    undefined,
    `Register matches revision 1 with SHA-256 ${root}.`,
  );
  const checked = observe();
  const filed = interrupt("filed", 47);
  const afterStop = [filed, observe(), refuse(handout)];
  compare("interrupted", [open, verified, sealedOnly, ...afterStop, refuse(pause)]);
  for (const name of ["recheck", "cached"])
    compare(name, [open, checked, verified, sealedOnly, ...afterStop]);

  reset();
  const copied = interrupt("copied", 48);
  compare("betweenCopies", [
    open,
    verified,
    sealedOnly,
    filed,
    copied,
    observe(),
    restore(),
    refuse(advance),
  ]);

  reset();
  assert.deepEqual(interrupt("stopped", 49), sealedOnly);
  // Both inputs still verify. Substituting another real signature gives a
  // different report. Only the original exact decision may finish the stop.
  const alternative = pause.with(pause.indexOf("second"), "resigned");
  run(
    ["compare", ...alternative.slice(1, -registers.length)],
    undefined,
    JSON.stringify({ ...decision, firstSha256: digest("resigned") }),
  );
  const different = refuse(alternative);
  run(pause, desk, JSON.stringify(decision));
  inspect("complete");
  compare("resumed", [...interrupted, different, filed, copied, observe()]);

  reset();
  run(pause, desk, JSON.stringify(decision));
  const paused = [open, verified, sealedOnly, filed, copied, observe()];
  compare("restored", [...paused, restore(), refuse(handout), restore(), refuse(advance)]);
  const databases = restore(true);
  compare("sqlRollback", [...paused, databases, refuse(handout)]);
  // Roll back the interlock too. All pins still match and the old handout
  // can be issued again, just as in the model's weakened control.
  compare("rollback", [...paused, databases, loseInterlock(), publish("rollback.json")]);
  run(advance, desk, `Advanced register to revision 2 with SHA-256 ${decision.firstSha256}.`);
  console.log(
    `observer pause: 13 Quint traces (${states} states), four crash boundaries and signed CLI checks passed`,
  );
}
