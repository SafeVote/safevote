// Both casts and the extension use the same guarded poll provisioned from the reviewed setup.
import assert from "node:assert/strict";
import { hash } from "node:crypto";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { verifyAmendedTally } from "../clients/typescript/safevote.ts";
import type { TestAuthorities } from "../remote/format2/authorities.ts";
import type { TestRoll } from "../remote/format2/enrollment.ts";
import { openPrefix } from "../remote/format2/prefix.ts";
import { draftExtension } from "../remote/format2/schedule-draft.ts";
import { electionService } from "../remote/format2/service.ts";
import type { PublicElection, TestSchedule } from "../remote/format2/setup.ts";
import { openSqliteCustody } from "../remote/format2/sqlite-custody.ts";
import { activateSQLiteWindow } from "../remote/format2/store.ts";
import { openPollRecording } from "../scripts/dev/poll-recording.ts";
import { sqlitePollBackend } from "../scripts/dev/sqlite-poll.ts";
import { fieldsOf, parse, textOf } from "./helpers.ts";
import { finishScheduleOnPage } from "./schedule-browser.ts";
import { castScheduledBallot } from "./schedule-setup-cast.ts";

export async function closeScheduledPoll(
  folder: string,
  election: PublicElection,
  roll: TestRoll,
  authorities: TestAuthorities,
  schedule: TestSchedule,
): Promise<void> {
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  const { pins } = election;
  const closes = schedule.closes + Math.floor((schedule.publicUntil - schedule.closes) / 2);
  assert(closes > schedule.closes && closes < schedule.publicUntil);
  let now = schedule.opens + Math.floor((schedule.closes - schedule.opens) / 2);
  const path = join(folder, "recording.sqlite");
  const backend = sqlitePollBackend(path, () => now);
  const open = (restart: boolean) =>
    openPollRecording(
      folder,
      pins,
      election.history,
      backend,
      restart,
      election.votingKeyDigest,
      election.canvassKeyDigest,
      { ...election.checkpointKeys, now: () => now },
    );

  const original = await open(false);
  const installed = await (async () => {
    try {
      const service = electionService(original.store, original.witness);
      const start = await service.voter.head();
      assert.deepEqual(start.history, election.history);
      const packet = await castScheduledBallot(election, roll, "primary", start.history);
      const first = await service.voter.cast(start, packet);
      assert.deepEqual([first.position, first.revision], [7, 1]);
      const prior = await service.voter.head();
      assert.deepEqual(prior.history, first.history);
      const { body, definition } = await draftExtension(
        pins,
        prior.history,
        closes,
        "Voting hours extended.",
        authorities,
      );
      assert(original.store.installSchedule);
      const change = await original.store.installSchedule(
        prior,
        body,
        definition,
        original.witness,
      );
      assert.deepEqual(
        [change.position, change.opens, change.oldCloses, change.closes],
        [8, schedule.opens, schedule.closes, closes],
      );
      return { change, definition, first };
    } finally {
      original.close();
    }
  })();

  // Activation runs on the stopped recorder. Both independent custodians must agree on the tip.
  const prefix = await openPrefix(join(folder, "prefix.sqlite"), pins);
  try {
    const authority = openSqliteCustody(join(folder, "reservation.sqlite"), pins);
    try {
      const { position, history } = installed.change;
      await activateSQLiteWindow(path, pins, { writer: backend.writer, authority }, prefix, {
        size: position + 1,
        digest: hash("sha256", history),
      });
    } finally {
      authority.close();
    }
  } finally {
    prefix.close();
  }

  now = schedule.closes + Math.floor((closes - schedule.closes) / 2);
  const active = await open(true);
  try {
    const service = electionService(active.store, active.witness);
    const prior = await service.voter.head();
    assert.deepEqual(prior.history, installed.change.history);
    const packet = await castScheduledBallot(election, roll, "second", prior.history);
    const second = await service.voter.cast(prior, packet);
    assert.deepEqual([second.position, second.revision], [9, 1]);
    assert.notEqual(second.tracker, installed.first.tracker);
    const head = await service.voter.head();
    assert.deepEqual(head.history, second.history);
    await assert.rejects(active.store.freeze(head), { message: "still-open" });
    now = closes;
    await finishScheduleOnPage({
      directory: join(folder, "operator"),
      pins,
      head,
      service,
      body: election.reissue,
      credential: election.replacement.credential,
      definition: installed.definition,
      trackers: [installed.first, second].map(({ tracker }) => Buffer.from(tracker, "hex")),
      async finish(expected) {
        const frozen = await active.store.freeze(expected);
        assert.deepEqual(frozen.history, second.history);
        return active.finish(expected, election.operators);
      },
      finalRoot(tally) {
        const reply = verifyAmendedTally(
          ".lake/build/bin/safevote",
          "test",
          Buffer.from(pins.definition, "hex"),
          Buffer.from(pins.election, "hex"),
          tally,
        );
        const report = fieldsOf(parse(Buffer.from(reply).toString()));
        assert.equal(report["counted"], 2);
        assert.equal(report["size"], 13);
        return textOf(report["root"]);
      },
    });
  } finally {
    active.close();
  }
}
