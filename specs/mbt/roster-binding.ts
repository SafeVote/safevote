// Replay the two commits of bindRosterPoll separately. ITF leaves out
// denied arguments, so each scenario names the concrete calls to try.
import assert from "node:assert/strict";
import { copyFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { mock } from "node:test";
import { openAccessCheckpoint } from "../../remote/organizer/access-checkpoint.ts";
import { openApprovalStore } from "../../remote/organizer/approval-store.ts";
import {
  importRosterCheckpoint,
  openRosterGroup,
} from "../../remote/organizer/roster-authority.ts";
import {
  bindRosterPoll,
  inspectRosterEnrollment,
  inspectRosterPoll,
  recoverRosterPoll,
} from "../../remote/organizer/roster-enrollment.ts";
import { item } from "../../tests/helpers.ts";
import { account, prepareBinding, reference } from "../../tests/roster-enrollment-fixture.ts";
import { trace } from "./trace.ts";

const resolutions = [
  "resolveTest",
  "restoredGapTest",
  "provenanceTest",
  "legacyTest",
  "tornTest",
  "revokedGapTest",
  "issuerGapTest",
  "revokedReadTest",
  "liveOnlyTest",
  "copiedReviewTest",
];
const runs = [
  ...resolutions,
  "inspectionTest",
  "interruptedTest",
  "restoreTest",
  "accessTest",
  "staleClaimTest",
  "withdrawnTest",
  "priorTest",
  "localOnlyTest",
  "fullRollbackTest",
];
const integer = (n: number) => ({ "#bigint": String(n) });
const denied = /^(roster\.unavailable|access-checkpoint-mismatch|approval-mismatch)$/;
type Poll = "X" | "Y" | "U";

async function replay(dir: string, name: string) {
  const states = trace(dir, "roster-binding", "rosterBinding", name, "b");
  const path = join(dir, name);
  const { stage, corrected, id, plans, poll } = await prepareBinding(path);
  const independent = path + ".authority";
  const polls = {
    X: { ...poll, operator: Buffer.alloc(32, 8).toString("base64url") },
    Y: { ...poll, operator: Buffer.alloc(32, 9).toString("base64url") },
    U: poll,
  };
  function protectedAccess(target: "X" | "Y") {
    const file = path + "." + target;
    const withdrawal = file + ".withdrawal";
    const created = openAccessCheckpoint(file, true, { path: withdrawal });
    const anchor = created.withdrawalId;
    assert(anchor);
    created.initialize(polls[target]);
    created.close();
    return openAccessCheckpoint(file, false, { path: withdrawal, id: anchor });
  }
  const access = {
    X: protectedAccess("X"),
    Y: protectedAccess("Y"),
    U: openAccessCheckpoint(path + ".access", false),
  };
  copyFileSync(path, path + ".local");
  copyFileSync(independent, path + ".prior");
  let pin: Awaited<ReturnType<typeof importRosterCheckpoint>> | undefined;
  let requested = "";
  let index = 0;
  const labels = new Map<string, Poll>();
  const history: Poll[] = [];
  function label(digest?: string) {
    if (!digest) return "";
    const value = labels.get(digest);
    assert(value);
    return value;
  }

  // Observe committed state through separate handles, even when the
  // reviewer would refuse to open the restored custodian for any operation.
  function compare(event: string, writing = false) {
    const disk = openRosterGroup(independent, plans, { id });
    const db = new DatabaseSync(path, { readOnly: true });
    try {
      const head = item(disk.checkpoint(), 0);
      const marker = db.prepare("SELECT poll_bound FROM approvals").get()?.["poll_bound"];
      const operators = db.prepare("SELECT operator FROM poll_bindings").all();
      assert(marker === 0 || marker === 1);
      assert(operators.length <= 1);
      const journal = operators.length
        ? Object.entries(polls).find(
            ([, value]) => value.operator === operators[0]?.["operator"],
          )?.[0]
        : "";
      const observed = {
        custodian: label(head.pollDigest),
        journal,
        marker: marker === 1,
        writing,
        floor: label(pin?.prior[0]?.pollDigest),
        term: integer(head.term),
        revision: integer(head.revision),
        revoked: access.X.revoked(polls.X, "operator"),
        event,
        history,
        requested,
        unreviewed: false,
      };
      const expected = item(states, index++);
      if (name === "localOnlyTest" && index === states.length) {
        // A real inspection must stop exactly where the local-only rule succeeds.
        assert.equal(expected["event"], "before");
        assert.equal(event, "denied");
        assert.deepEqual(observed, { ...expected, event });
      } else if (
        (name === "liveOnlyTest" || name === "copiedReviewTest") &&
        index === states.length
      ) {
        // Only the weakened model installs the row from unverified fields.
        assert.equal(event, "denied");
        assert.equal(journal, "");
        assert.equal(marker, 0);
        assert.deepEqual(expected, {
          ...observed,
          event: "resolve",
          marker: true,
          journal: "X",
          unreviewed: true,
        });
      } else assert.deepEqual(observed, expected, name + " state " + index);
    } finally {
      db.close();
      disk.close();
    }
  }

  // Open fresh handles each time. The prior is mandatory on all operations
  // once the reviewer has retained it, including after a paired restore.
  async function attempt(
    action: "bind" | "read" | "before" | "correct" | "withdraw" | "pin" | "resolve",
    target: Poll = "X",
    mode: "match" | "wrong" | "stop" | "revoke" | "copy" = "match",
  ) {
    const stop = Error("interrupted");
    try {
      const group = openRosterGroup(independent, plans, pin ?? { id });
      const db = openApprovalStore(path, false, stage.policy);
      try {
        const authority = group.authority(reference);
        const active = access[mode === "wrong" ? "Y" : target];
        switch (action) {
          case "pin": {
            const { bytes, digest } = group.exportCheckpoint();
            pin = await importRosterCheckpoint(bytes, plans, { id, digest });
            break;
          }
          case "before":
            inspectRosterEnrollment(db, account, authority);
            break;
          case "withdraw":
            authority.change(authority.latest(), null);
            break;
          case "correct":
            authority.update(authority.latest(), 2, corrected.policy.roster);
            break;
          case "read":
            inspectRosterPoll(db, account, authority, active, polls[target]);
            requested = target;
            break;
          case "resolve": {
            const before = group.exportCheckpoint();
            const review =
              mode === "copy"
                ? pin
                  ? { ...pin }
                  : { id, prior: group.checkpoint(), reviewedDigest: before.digest }
                : pin;
            assert(review);
            const local = new DatabaseSync(path, { readOnly: true });
            try {
              const bound = local.prepare("SELECT poll_bound FROM approvals").get()?.["poll_bound"];
              const version = local.prepare("PRAGMA data_version");
              const prior = version.get();
              recoverRosterPoll(
                {
                  checkRosterPoll(candidate, head, kind, confirm) {
                    db.checkRosterPoll(candidate, head, kind, confirm);
                    if (kind === "recover") {
                      assert.deepEqual(group.exportCheckpoint(), before);
                      if (bound === 1) assert.deepEqual(version.get(), prior);
                      compare(bound === 1 ? "confirm" : "resolve");
                      if (mode === "revoke") {
                        active.revoke(candidate, "operator");
                        compare("revoke");
                      }
                    }
                  },
                },
                account,
                group,
                review,
                active,
                polls[target],
              );
              compare("read");
            } finally {
              assert.deepEqual(group.exportCheckpoint(), before);
              local.close();
            }
            return;
          }
          case "bind":
            bindRosterPoll(
              {
                checkRosterPoll(candidate, head, kind, confirm) {
                  db.checkRosterPoll(candidate, head, kind, () => {
                    const ok = confirm();
                    if (kind === "bind") {
                      const digest = authority.latest().pollDigest;
                      assert(digest && !labels.has(digest));
                      labels.set(digest, target);
                      history.push(target);
                      requested = target;
                      compare("bind", true);
                      if (mode === "stop") throw stop;
                      if (mode === "revoke") {
                        active.revoke(candidate, "operator");
                        compare("revoke", true);
                      }
                    }
                    return ok;
                  });
                  if (kind === "bind") compare("save");
                },
              },
              account,
              authority,
              active,
              polls[target],
            );
            return;
        }
        compare(action);
      } finally {
        db.close();
        group.close();
      }
    } catch (error) {
      if (error === stop) return;
      assert(error instanceof Error && denied.test(error.message), String(error));
      compare("denied");
    }
  }

  function loseMarker() {
    const db = new DatabaseSync(path);
    try {
      db.exec("UPDATE approvals SET poll_bound=0");
    } finally {
      db.close();
    }
    compare("marker");
  }

  async function resolveTrace() {
    const target = name === "legacyTest" ? "U" : "X";
    const restored = name === "tornTest" || name === "restoredGapTest";
    await attempt("bind", target, restored ? "match" : "stop");
    if (!restored) compare("restart");
    if (name === "provenanceTest" || name === "liveOnlyTest") {
      await attempt("resolve", "X", "copy");
      if (name === "liveOnlyTest") return;
    }
    await attempt("pin");
    if (name === "provenanceTest" || name === "copiedReviewTest") {
      await attempt("resolve", "X", "copy");
      if (name === "copiedReviewTest") return;
      await attempt("resolve", "Y");
      await attempt("resolve", "X", "wrong");
      return;
    }
    if (name === "issuerGapTest") await attempt("withdraw");
    if (name === "revokedGapTest") {
      access.X.revoke(polls.X, "operator");
      compare("revoke");
    }
    if (name === "tornTest") loseMarker();
    if (name === "restoredGapTest") {
      copyFileSync(path + ".local", path);
      compare("local");
    }
    await attempt("resolve", target, name === "revokedReadTest" ? "revoke" : "match");
    if (name === "revokedReadTest") await attempt("resolve");
    if (name === "resolveTest") {
      compare("restart");
      await attempt("resolve");
      await attempt("before");
    }
  }

  try {
    compare("start");
    if (resolutions.includes(name)) await resolveTrace();
    else if (name === "accessTest") {
      await attempt("bind", "X", "wrong");
      await attempt("bind", "X", "revoke");
    } else if (name === "staleClaimTest") {
      await attempt("correct");
      await attempt("bind");
    } else {
      await attempt("bind", "X", name === "interruptedTest" ? "stop" : "match");
      if (name === "inspectionTest" || name === "interruptedTest") {
        compare("restart");
        await attempt("bind");
        if (name === "interruptedTest") await attempt("before");
        await attempt("read");
        if (name === "inspectionTest") await attempt("read", "Y");
      } else if (name === "withdrawnTest") {
        await attempt("withdraw");
        await attempt("read");
      } else if (name === "restoreTest" || name === "localOnlyTest") {
        if (name === "restoreTest") {
          loseMarker();
          await attempt("before");
        }
        copyFileSync(path + ".local", path);
        compare("local");
        await attempt("before");
        if (name === "restoreTest") {
          await attempt("correct");
          await attempt("bind", "Y");
        }
      } else {
        await attempt("pin");
        assert(pin);
        copyFileSync(path + ".local", path);
        copyFileSync(path + ".prior", independent);
        assert.throws(
          () => openRosterGroup(independent, plans, pin ?? { id }),
          /roster\.unavailable/,
        );
        // The weakened trace also loses the independently retained review.
        if (name === "fullRollbackTest") pin = undefined;
        compare("pair");
        await attempt("before");
        await attempt("bind", "Y", "stop");
      }
    }
    assert.equal(index, states.length, name);
    return index;
  } finally {
    access.X.close();
    access.Y.close();
    access.U.close();
  }
}

const dir = mkdtempSync(join(tmpdir(), "sv-roster-binding-"));
mock.method(Date, "now", () => 1_800_000_007_000);
try {
  let total = 0;
  for (const name of runs) total += await replay(dir, name);
  console.log(`Compared ${total} roster binding states across ${runs.length} traces.`);
} finally {
  mock.reset();
  rmSync(dir, { recursive: true, force: true });
}
