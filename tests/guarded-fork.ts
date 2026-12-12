// Use the original recovery folder after the holder lost the reply to a real
// cast. A second recorder starts from that same witnessed opening and records
// another enrolled voter's ballot at the same position.
import assert from "node:assert/strict";
import { hash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import type { TestRoll } from "../remote/format2/enrollment.ts";
import { verifyHead, type Recording } from "../remote/format2/recording.ts";
import { electionService } from "../remote/format2/service.ts";
import type { PublicElection } from "../remote/format2/setup.ts";
import { openRecordingStore } from "../remote/format2/store.ts";
import { startVoterServer } from "../remote/format2/voter-server.ts";
import { privateAssignment } from "../scripts/dev/assignment.ts";
import { holderDraft } from "../scripts/dev/holder-draft.ts";
import { holderIdentities } from "../scripts/dev/holder-identities.ts";
import { openHolderAssignment } from "../scripts/dev/holder-retry.ts";
import { runHolderVote } from "../scripts/dev/holder-vote.ts";
import { fetchObserver, serveObserver } from "../scripts/dev/observer-delivery.ts";
import { readOriginalAssignmentInput } from "../ui/format2-voter/assignment.ts";
import { item } from "./helpers.ts";
import { observerFixture } from "./observer-fixture.ts";

interface Journey {
  root: string;
  folder: string;
  assignment: string;
  code: string;
  election: PublicElection;
  roll: TestRoll;
  recorded: Recording;
  submission: Buffer;
}

export async function checkGuardedFork(journey: Journey): Promise<void> {
  const { root, folder, assignment, code, election, roll, recorded, submission } = journey;
  const { pins, history, primary } = election;
  const file = new File([Uint8Array.from(readFileSync(assignment))], "assignment.json");
  const openHead = await verifyHead(pins, history);
  assert.equal(recorded.position, openHead.size);
  assert.deepEqual(await verifyHead(pins, recorded.history), {
    size: openHead.size + 1,
    root: recorded.root,
  });
  const expectedPacket = {
    head: openHead,
    submission: Uint8Array.from(submission),
    tracker: Uint8Array.from(Buffer.from(recorded.tracker, "hex")),
  };
  async function checkPacket() {
    const { retry } = await openHolderAssignment(file, code, folder, false);
    try {
      assert.deepEqual(await retry.read(), expectedPacket);
    } finally {
      retry.close();
    }
  }
  await checkPacket();
  const priorFiles = readdirSync(folder);
  const sealedRetry = readFileSync(join(folder, "retry.sqlite"));
  const bytes = privateAssignment(pins, primary.handle, {
    credential: primary.credential,
    history,
  });
  const primaryFile = new File([Uint8Array.from(bytes)], "primary.json");
  const { input } = await readOriginalAssignmentInput(primaryFile, hash("sha256", bytes));
  const draft = holderDraft(readFileSync("build/wasm/draft.wasm"));
  const signed = await draft.prepare(input, "no", (message) => roll.primary.sign(message));
  const forkStore = await openRecordingStore(join(root, "fork.sqlite"), pins, history);
  try {
    const { voter } = electionService(forkStore, async (text) =>
      Buffer.from(await election.operators.witness(text)),
    );
    const rival = await voter.cast(openHead, signed.submission);
    assert.equal(rival.position, recorded.position);
    assert.equal(rival.tracker, Buffer.from(signed.tracker).toString("hex"));
    assert.notEqual(rival.tracker, recorded.tracker);
    assert.notEqual(rival.root, recorded.root);
    assert.deepEqual(await verifyHead(pins, rival.history), {
      size: openHead.size + 1,
      root: rival.root,
    });
    const signedCopy = observerFixture(pins, recorded.history);
    const identities = holderIdentities();
    const controller = new AbortController();
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(90_000)]);
    const custodian = await serveObserver(identities.authority, signedCopy.bundle, signal);
    try {
      const service = await startVoterServer({ pins, voter });
      const requests: string[] = [];
      service.server.on("request", (req) => requests.push(req.method + " " + req.url));
      const transcript: string[] = [];
      const prompts = [
        ["Choose check, retry or stop", "check"],
        ["Choose check, retry, compare, observer or stop", "observer"],
        ["Observer code from a separate source", signedCopy.code],
      ] as const;
      let step = 0;
      try {
        const delivery = custodian.serve();
        try {
          await Promise.all([
            delivery,
            runHolderVote({
              origin: service.origin,
              file,
              expected: code,
              folder,
              device: undefined,
              signal,
              fetchObserver: () => fetchObserver(identities.voter, custodian.port, signal),
              async prompt(question) {
                const [wanted, answer] = item(prompts, step++);
                assert.equal(question, wanted);
                return answer;
              },
              show: (line) => transcript.push(line),
            }),
          ]);
        } finally {
          controller.abort();
          custodian.close();
          await delivery.catch(() => {});
        }
      } finally {
        await service.close();
      }
      assert.equal(step, prompts.length);
      assert.deepEqual(requests, ["POST /api/head"]);
      assert(transcript.includes("The observer’s signature matches the observer code you chose."));
      assert(transcript.includes("The signed records disagree."));
      assert(
        transcript.includes(
          `First difference at position ${recorded.position}. Positions start at zero.`,
        ),
      );
      assert(!transcript.some((line) => line.startsWith("Receipt ")));
      const created = readdirSync(folder).filter((name) => !priorFiles.includes(name));
      assert.equal(created.length, 1);
      const name = item(created, 0);
      assert.match(name, /^disputed-[a-f0-9-]{36}$/);
      const disputed = join(folder, name);
      assert.deepEqual(readdirSync(disputed).toSorted(), [name + ".sva", name + ".svj"]);
      assert.deepEqual(readFileSync(join(disputed, name + ".sva")), rival.history);
      assert.deepEqual(readFileSync(join(disputed, name + ".svj")), signedCopy.bundle);
      assert.deepEqual(readFileSync(join(folder, "retry.sqlite")), sealedRetry);
      await checkPacket();
    } finally {
      controller.abort();
      custodian.close();
    }
  } finally {
    forkStore.close();
  }
}
