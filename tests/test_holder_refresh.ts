// Change the witnessed log while the voter is reading the final confirmation.
// Exercise the actual loopback transport, private draft and terminal session.
import assert from "node:assert/strict";
import { hash } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { verifyAdmissionPrefix, verifyHead, type Pins } from "../remote/format2/recording.ts";
import { startVoterServer } from "../remote/format2/voter-server.ts";
import { privateAssignment } from "../scripts/dev/assignment.ts";
import { openRehearsal, type PublicAccount } from "../scripts/dev/election.ts";
import { holderDraft } from "../scripts/dev/holder-draft.ts";
import { runHolderVote } from "../scripts/dev/holder-vote.ts";
import { amendmentPractice, draftFixture, reissuePractice } from "./draft-fixture.ts";

const scratch = mkdtempSync(join(tmpdir(), "sv-holder-refresh-"));

async function review(
  pins: Pins,
  voter: PublicAccount,
  opening: Buffer,
  advance: () => Promise<Buffer>,
  change: "replacement" | "amendment",
) {
  const folder = mkdtempSync(join(scratch, "device-"));
  const assignment = privateAssignment(pins, voter.handle, { ...voter, history: opening });
  let history = opening;
  const events: string[] = [];
  const output: string[] = [];
  const site = await startVoterServer({
    pins,
    voter: {
      async head() {
        return { ...(await verifyHead(pins, history)), history };
      },
      async cast() {
        assert.fail("stale approval reached intake");
      },
    },
  });
  site.server.on("request", (req) => events.push(req.url ?? ""));
  try {
    const attempt = runHolderVote({
      signal: AbortSignal.timeout(90000),
      origin: site.origin,
      folder,
      file: new File([Uint8Array.from(assignment)], "assignment.json"),
      expected: hash("sha256", assignment),
      device: {
        async sign() {
          events.push("key");
          assert.fail("stale approval reached key");
        },
      },
      show(line) {
        output.push(line);
      },
      async prompt(question) {
        if (question === "Choose yes, no or skip") {
          events.push("choose");
          return history === opening ? "yes" : "no";
        }
        assert.equal(question, "Type cast to approve");
        events.push("confirm");
        if (history !== opening) return "cancel";
        history = await advance();
        const verified = await verifyAdmissionPrefix(pins, opening, history);
        assert(verified.size > verified.prior.size);
        assert.equal(
          verified.replacements - verified.priorReplacements,
          change === "replacement" ? 1 : 0,
        );
        return "cast";
      },
    });
    const expected = ["/api/head", "choose", "confirm", "/api/head"];
    if (change === "replacement") {
      await assert.rejects(attempt, { message: "holder-unavailable" });
    } else {
      await attempt;
      expected.push("choose", "confirm");
      assert.deepEqual(
        output.filter((line) => line.startsWith("Question ")),
        ['Question "Measure"', 'Question "Corrected measure"'],
      );
      assert.deepEqual(
        output.filter((line) => line.startsWith("Your choice ")),
        ['Your choice "yes"', 'Your choice "no"'],
      );
    }
    assert.deepEqual(events, expected);
    assert(!output.some((line) => line.startsWith("Receipt ")));
    assert(!existsSync(join(folder, "receipt.json")));
    const db = new DatabaseSync(join(folder, "retry.sqlite"), { readOnly: true });
    try {
      assert.equal(db.prepare("SELECT pending FROM retry WHERE id=1").get()?.["pending"], null);
    } finally {
      db.close();
    }
  } finally {
    await site.close();
  }
}

try {
  const poll = await openRehearsal(join(scratch, "record.sqlite"));
  try {
    // The rehearsal admits a replacement only after a first ballot. Prepare
    // that independent packet before the terminal ever displays its ballot.
    const draft = holderDraft(readFileSync("build/wasm/draft.wasm"));
    const earlier = await draft.prepare(
      {
        pin: Buffer.from(poll.pins.definition, "hex"),
        code: Buffer.from(poll.pins.election, "hex"),
        ...poll.voter,
        evidence: poll.initial.history,
      },
      "no",
      (statement) => poll.sign(1, statement),
    );
    await review(
      poll.pins,
      poll.voter,
      poll.initial.history,
      async () => {
        const first = await poll.cast(poll.initial, earlier.submission);
        const replacement = await poll.replace({ size: first.position + 1, root: first.root });
        return replacement.view.history;
      },
      "replacement",
    );
  } finally {
    await poll.close();
  }

  // Isolate the changed credential from the separately admitted first vote.
  const reissue = reissuePractice();
  await review(
    { definition: reissue.pin.toString("hex"), election: reissue.code.toString("hex") },
    { handle: reissue.handle, credential: reissue.oldCredential },
    reissue.evidence,
    async () => reissue.nextEvidence,
    "replacement",
  );

  // An authorized credential survives the correction, but its old choice
  // must be discarded. Decline the second approval after selecting anew.
  const amended = amendmentPractice();
  const { pin, code } = draftFixture();
  await review(
    { definition: pin.toString("hex"), election: code.toString("hex") },
    amended,
    amended.evidence,
    async () => amended.next,
    "amendment",
  );
} finally {
  rmSync(scratch, { recursive: true, force: true });
}
console.log(
  "Terminal refused replaced credentials before signing and required review after amendment.",
);
