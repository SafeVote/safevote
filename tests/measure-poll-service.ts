// Private child of measure-poll.ts. Only test packets cross the inherited IPC
// channel. Keep provisioning, the real device children and signer journals in this tree.
import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { createTestAuthorities } from "../remote/format2/authorities.ts";
import { freshTestProposal, openTestRoll } from "../remote/format2/enrollment.ts";
import type { Pins } from "../remote/format2/recording.ts";
import { electionService } from "../remote/format2/service.ts";
import { provisionTestElection } from "../remote/format2/setup.ts";
import { startVoterServer } from "../remote/format2/voter-server.ts";
import { holderDraft } from "../scripts/dev/holder-draft.ts";
import { openPollRecording, type PollBackend } from "../scripts/dev/poll-recording.ts";
import { sqlitePollBackend } from "../scripts/dev/sqlite-poll.ts";
import { AdmissionProfile } from "./measure-poll-profile.ts";
import { liveProposalRss, serialPreparation } from "./measure-proposal-child.ts";
import { pendingSlots } from "./measure-poll-slots.ts";
import { signerStorage } from "./measure-poll-storage.ts";
import { measurePreparations } from "./measure-poll-mixed.ts";
import { preparedRoll } from "./measure-poll-roll.ts";

export interface LoadFixture {
  pid: number;
  origin: string;
  pins: Pins;
  ballots: { submission: Buffer; tracker: Buffer }[];
}

async function originalPair() {
  const proposal = freshTestProposal();
  const authorities = createTestAuthorities();
  const roll = await openTestRoll(proposal, authorities);
  try {
    const election = await provisionTestElection(roll.keys, authorities, proposal);
    const { pins, history } = election;
    await roll.bind(pins.election);
    const draft = holderDraft(readFileSync("build/wasm/draft.wasm"));
    const ballots = await Promise.all(
      (["primary", "second"] as const).map(async (seat) => {
        const input = {
          ...election[seat],
          evidence: history,
          pin: Buffer.from(pins.definition, "hex"),
          code: Buffer.from(pins.election, "hex"),
        };
        const { submission, tracker } = await draft.prepare(input, "yes", (message) =>
          roll[seat].sign(message),
        );
        return { submission: Buffer.from(submission), tracker: Buffer.from(tracker) };
      }),
    );

    return { ...election, ballots, close: () => roll.close() };
  } catch (error) {
    await roll.close();
    throw error;
  }
}

async function supervise(folder: string, backend: PollBackend, count: number) {
  const fixture = count
    ? { ...(await preparedRoll(count)), close: undefined }
    : await originalPair();
  try {
    const { pins, history, checkpointKeys, votingKeyDigest, canvassKeyDigest, ballots } = fixture;
    const profile = process.argv.includes("--profile") ? new AdmissionProfile(count) : undefined;
    const serial = process.argv.includes("--serial-proposal");
    const slots = process.argv.includes("--arrivals")
      ? pendingSlots(
          count,
          undefined,
          process.argv.includes("--proposal-rss")
            ? { mode: serial ? "serial" : "parallel", rss: liveProposalRss }
            : undefined,
        )
      : undefined;
    const timing = slots ?? profile;
    const measured: PollBackend = timing
      ? {
          ...backend,
          open(scope, opening, binding) {
            const { authority } = binding;
            return backend.open(scope, opening, {
              ...binding,
              authority: {
                ...authority,
                snapshot() {
                  const state = authority.snapshot();
                  slots?.readCustody(state.pending !== null && state.winner !== null);
                  return state;
                },
                change(prior, action) {
                  const saved = authority.change(prior, action);
                  timing.observe(action.kind);
                  return saved;
                },
              },
            });
          },
        }
      : backend;
    const calls = { intake: 0, witness: 0 };
    function track(role: keyof typeof calls) {
      const signer = checkpointKeys[role];
      return {
        publicKey: signer.publicKey,
        sign(message: Uint8Array) {
          calls[role]++;
          return timing ? timing.sign(role, () => signer.sign(message)) : signer.sign(message);
        },
      };
    }
    const poll = await openPollRecording(
      folder,
      pins,
      history,
      measured,
      false,
      votingKeyDigest,
      canvassKeyDigest,
      { ...checkpointKeys, intake: track("intake"), witness: track("witness") },
    );
    try {
      const full = process.argv.includes("--mixed-full");
      const mixed =
        full || process.argv.includes("--mixed")
          ? measurePreparations(poll.witness, undefined, full ? 8 : 6)
          : undefined;
      const { voter } = electionService(
        poll.store,
        serial ? serialPreparation(poll.witness) : (mixed?.witness ?? poll.witness),
      );
      const site = await startVoterServer({
        pins,
        voter: timing
          ? {
              head: voter.head,
              cast: (head, submission) => timing.cast(() => voter.cast(head, submission)),
            }
          : voter,
      });
      try {
        assert(process.send && process.connected);
        const done = once(process, "disconnect");
        if (count || process.argv.includes("--memory"))
          process.on("message", (request: unknown) => {
            if (request === "memory") process.send?.(process.resourceUsage().maxRSS);
            else if (request === "beginMixed" && mixed) {
              assert(calls.intake === 7 && calls.witness === 7);
              mixed.begin();
              process.send?.(true);
            } else if (request === "finishMixed" && mixed) {
              assert(calls.intake === 8 && calls.witness === 8);
              process.send?.(mixed.finish());
            } else if (request === "report" && profile) process.send?.(profile.report());
            else if (request === "admissionFaults" && slots) process.send?.(slots.diagnostic());
            else if (typeof request === "number" && slots) process.send?.(slots.report(request));
            else if (
              slots &&
              request &&
              typeof request === "object" &&
              "scheduled" in request &&
              typeof request.scheduled === "number" &&
              "reads" in request
            )
              process.send?.(slots.report(request.scheduled, request.reads));
            else if (
              count &&
              request &&
              typeof request === "object" &&
              "storageFrom" in request &&
              typeof request.storageFrom === "number"
            )
              process.send?.(signerStorage(folder, request.storageFrom, count));
            else throw Error("Unknown measurement request");
          });
        process.send({
          pid: process.pid,
          origin: site.origin,
          pins,
          ballots,
        } satisfies LoadFixture);
        await done;
      } finally {
        await site.close();
      }
      assert.deepEqual(calls, { intake: count || 1, witness: count || 1 });
    } finally {
      poll.close();
    }
  } finally {
    await fixture.close?.();
  }
}

assert(process.send && process.connected, "Run tests/measure-poll.ts");
const folder = mkdtempSync(join(tmpdir(), "sv-load-"));
try {
  const postgres =
    process.argv[2] === "--postgres"
      ? await (await import("../deploy/postgres/poll-store.ts")).connectPollStore()
      : undefined;
  try {
    const count = process.argv.includes("--new") ? Number(process.argv.at(-1)) : 0;
    const file = join(folder, "primary.sqlite");
    await supervise(folder, postgres ?? sqlitePollBackend(file), count);
    if (count && !postgres) {
      const db = new DatabaseSync(file, { readOnly: true });
      try {
        const row = db
          .prepare(`SELECT count(*) AS total, count(*) FILTER (WHERE length(credential)=0 AND length(note)>0) AS witnessed,
           (SELECT count(*) FROM history) AS histories,
           (SELECT count(*) FROM election WHERE custody_id <> 'ordinary') AS guarded
           FROM slots`)
          .get();
        assert.deepEqual(
          { ...row },
          { total: count, witnessed: count, histories: count + 1, guarded: 1 },
        );
      } finally {
        db.close();
      }
    }
  } finally {
    await postgres?.close();
  }
} finally {
  rmSync(folder, { recursive: true, force: true });
}
