// Exercise the same amendment as a signed definition, a read-only notice and
// a refused change to the running recorder. Every variant has its own real note.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { prepareVotingClose } from "../remote/format2/close.ts";
import { clockDecision } from "../remote/format2/recording.ts";
import { openRecordingStore } from "../remote/format2/store.ts";
import { runPublicVerifier } from "../clients/typescript/public-input.ts";
import { amendedFixture } from "./amended-fixture.ts";
import { parseDefinitionLines } from "./definition-fixture.ts";
import { fieldsOf, item, itemsOf, parse } from "./helpers.ts";
import { treeHash } from "./reference/log.ts";

for (const example of ["extension", "shortening", "uncited", "wrong-signer"]) {
  const fields = parseDefinitionLines(
    execFileSync(process.execPath, ["tests/generate-views.ts", "--schedule-example", example], {
      encoding: "utf8",
      maxBuffer: 8 << 20,
    }),
  );
  const { pin, election, prefixes, view } = amendedFixture(fields);
  const run = (history: Buffer, op: string, reason?: string, definition = pin) => {
    const r = runPublicVerifier(
      ".lake/build/bin/safevote",
      [op, "test", definition, election],
      history,
      1 << 20,
    );
    assert.ifError(r.error);
    assert.equal(r.status, reason ? 1 : 0, r.stdout.toString());
    assert.equal(r.stderr.length, 0);
    if (!reason) return parse(r.stdout.toString());
    assert.equal(r.stdout.toString(), "refuse " + reason + "\n");
    return undefined;
  };
  const pins = { definition: pin, election };
  const earlier = item(prefixes, 0);
  const later = item(prefixes, 2);
  const head = (size: number) => ({
    root: Buffer.from(treeHash(view.rules.entries.slice(0, size))).toString("hex"),
    size,
  });
  assert.deepEqual(run(earlier, "review-schedule"), {
    ...head(8),
    opens: 100,
    lockedCloses: 200,
    extensions: [],
  });
  assert.deepEqual(run(earlier, "verify-window"), {
    ...head(8),
    window: { opens: 100, closes: 200 },
  });
  if (example === "wrong-signer") {
    run(later, "review-schedule", "amend.signature");
    await assert.rejects(prepareVotingClose(pins, later), { message: "amend.signature" });
    continue;
  }
  const ballots = itemsOf(fieldsOf(run(later, "verify-admissions"))["ballots"]).map(fieldsOf);
  assert.deepEqual(
    ballots.map((b) => [b["position"], b["state"]]),
    [
      [7, 0],
      [9, 1],
    ],
  );
  run(later, "verify-window", "class.unsupported");
  if (example === "extension") {
    const extensions = [
      {
        position: 8,
        state: 1,
        opens: 100,
        oldCloses: 200,
        closes: 250,
        kind: "official-act",
        reference: "Rehearsal notice 12",
        evidenceSha256: null,
      },
    ];
    for (const size of [9, 10])
      assert.deepEqual(run(item(prefixes, size - 8), "review-schedule"), {
        ...head(size),
        opens: 100,
        lockedCloses: 200,
        extensions,
      });
    const proposed = item(extensions, 0);
    for (const [closes, allowed] of [
      [proposed.oldCloses, false],
      [proposed.closes, true],
    ] as const) {
      const decision = await clockDecision(
        { opens: proposed.opens, closes },
        199,
        225,
        "reserve",
        false,
      );
      assert.deepEqual(decision, { high: 225, allowed });
    }
    const dir = mkdtempSync(join(tmpdir(), "sv-hours-"));
    try {
      const path = join(dir, "record.sqlite");
      await assert.rejects(
        openRecordingStore(path, { definition: pin, election }, later),
        /class\.unsupported/,
      );
      assert.equal(existsSync(path), false);
    } finally {
      rmSync(dir, { force: true, recursive: true });
    }
    await assert.rejects(prepareVotingClose(pins, item(prefixes, 3)), {
      message: "class.unsupported",
    });
    run(item(prefixes, 3), "review-schedule", "class.unsupported"); // a further contest change
    run(later, "review-schedule", "row.body-digest", "00".repeat(32));
  } else {
    run(later, "review-schedule", "class.unsupported");
    await assert.rejects(prepareVotingClose(pins, later), { message: "class.unsupported" });
  }
}
console.log(
  "Verified the original and extended hours. The ordinary window check refuses the amended head, and close preparation accepts only the authorized extension.",
);
