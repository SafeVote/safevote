// The same signed SVB1 and witnessed seven-entry head go to the local HTTP
// intake for each clock observation. Separate stores give the accepted case
// no receipt or durable high-water mark to replay into another case.
import assert from "node:assert/strict";
import { hash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createCheckpointSigner, signWithCheckpointPorts } from "../remote/format2/checkpoint.ts";
import { propose, verifiedWindow, verifyHead, type Pins } from "../remote/format2/recording.ts";
import { electionService } from "../remote/format2/service.ts";
import { openRecordingStore } from "../remote/format2/store.ts";
import { startVoterServer } from "../remote/format2/voter-server.ts";
import { fieldsOf, textOf } from "./helpers.ts";
import { readCheckpoint, readNote } from "./reference/log.ts";
import { contestFixture } from "./two-contest-fixture.ts";

const archive = "tests/fixtures/wire-intake";
const cases = [
  { id: "before-opening", now: 99, status: 409, reply: "outside-window" },
  { id: "at-opening", now: 100, status: 200, reply: "accepted" },
  { id: "at-closing", now: 200, status: 409, reply: "outside-window" },
  { id: "after-closing", now: 201, status: 409, reply: "outside-window" },
  { id: "after-freeze", now: 201, status: 409, reply: "recording-frozen" },
] as const;

interface Evidence {
  pins: Pins;
  history: Buffer;
  request: string;
  checkpoint: Buffer;
}

async function freshEvidence(): Promise<Evidence> {
  const intake = createCheckpointSigner();
  const witness = createCheckpointSigner();
  const election = await contestFixture("scheduled-districts", undefined, {
    intakeKey: intake.publicKey,
    witnessKey: witness.publicKey,
    witness: (text) =>
      signWithCheckpointPorts({
        mode: "test",
        origin: "log.example/lock",
        text,
        intake: { signer: intake, signedAt: 100 },
        witnesses: [{ name: "witness.example/review", signer: witness, signedAt: 100 }],
      }),
  });
  const { pins, history, submissions, operators } = election;
  assert(submissions);
  const head = await verifyHead(pins, history);
  const proposal = await propose(pins, history, submissions.original);
  const checkpoint = Buffer.from(await operators.witness(proposal.checkpoint));
  const request = JSON.stringify({
    ...pins,
    head,
    submission: submissions.original.toString("base64"),
  });
  return { pins, history, request, checkpoint };
}

function loadEvidence(): Evidence {
  const request = readFileSync(join(archive, "cast.json"), "utf8");
  const fields = fieldsOf(JSON.parse(request));
  return {
    pins: { definition: textOf(fields["definition"]), election: textOf(fields["election"]) },
    history: readFileSync(join(archive, "locked.sva")),
    request,
    checkpoint: readFileSync(join(archive, "checkpoint.note")),
  };
}

async function replay(evidence: Evidence, folder: string, capture: boolean) {
  const { history, request, pins, checkpoint } = evidence;
  const initial = await verifyHead(pins, history);
  assert.equal(initial.size, 7);
  assert.deepEqual(await verifiedWindow(pins, history), { opens: 100, closes: 200 });
  const requestFields = fieldsOf(JSON.parse(request));
  assert.deepEqual(requestFields["head"], initial);
  const submission = Buffer.from(textOf(requestFields["submission"]), "base64");
  assert.equal(submission.subarray(0, 4).toString(), "SVB1");
  const proposal = await propose(pins, history, submission);
  assert.equal(proposal.position, initial.size);
  assert.equal(proposal.revision, 1);
  const checkpointText = readNote(checkpoint).text;
  assert.deepEqual(proposal.checkpoint, checkpointText);
  const recordedRoot = Buffer.from(readCheckpoint(checkpointText).root).toString("hex");
  const trials: {
    id: string;
    now: number;
    status: number;
    body: string;
    sha256: string;
    size: number;
    root: string;
  }[] = [];
  const dir = mkdtempSync(join(tmpdir(), "safevote-wire-intake-"));
  try {
    for (const { id, now, status, reply } of cases) {
      const store = await openRecordingStore(join(dir, id), pins, history, () => now);
      try {
        if (id === "after-freeze") await store.freeze(initial);
        let requests = 0;
        const { voter } = electionService(store, async (text) => {
          requests++;
          assert.deepEqual(text, checkpointText);
          return checkpoint;
        });
        const server = await startVoterServer({ pins, voter });
        try {
          const response = await fetch(server.origin + "/api/cast", {
            method: "POST",
            headers: { "Content-Type": "application/json", Origin: server.origin },
            body: request,
          });
          const body = await response.text();
          assert.equal(response.status, status, id);
          assert.equal(response.headers.get("content-type"), "application/json; charset=utf-8");
          assert.equal(requests, reply === "accepted" ? 1 : 0);
          const head = await store.head();
          assert.equal(head.size, reply === "accepted" ? initial.size + 1 : initial.size);
          if (reply === "accepted") {
            assert.equal(head.root, recordedRoot);
            assert.equal(body, JSON.stringify({ history: head.history.toString("base64") }));
            assert.deepEqual(await verifyHead(pins, head.history), {
              size: head.size,
              root: recordedRoot,
            });
          } else {
            assert.equal(body, JSON.stringify({ error: reply }));
            assert.deepEqual(head.history, history);
          }
          const bodyFile = reply + ".json";
          if (capture) {
            // Repeated refusals reference the same bytes.
            if (!trials.some((trial) => trial.body === bodyFile))
              writeFileSync(join(folder, bodyFile), body, { flag: "wx" });
          } else assert.equal(body, readFileSync(join(folder, bodyFile), "utf8"), id);
          trials.push({
            id,
            now,
            status,
            body: bodyFile,
            sha256: hash("sha256", body),
            size: head.size,
            root: head.root,
          });
        } finally {
          await server.close();
        }
      } finally {
        store.close();
      }
    }
  } finally {
    rmSync(dir, { force: true, recursive: true });
  }
  return {
    method: "POST",
    path: "/api/cast",
    schedule: { opens: 100, closes: 200 },
    initial,
    pins,
    lockedSha256: hash("sha256", history),
    requestSha256: hash("sha256", request),
    submissionSha256: hash("sha256", submission),
    checkpointSha256: hash("sha256", checkpoint),
    tracker: proposal.tracker,
    trials,
  };
}

const args = process.argv.slice(2);
assert(
  args.length === 0 || (args.length === 2 && args[0] === "--capture"),
  "usage: node tests/test_wire_intake.ts [--capture NEW_DIRECTORY]",
);
const folder = args[1] ?? archive;
const capture = args.length > 0;
if (capture) mkdirSync(folder);
const evidence = capture ? await freshEvidence() : loadEvidence();
if (capture) {
  writeFileSync(join(folder, "cast.json"), evidence.request, { flag: "wx" });
  writeFileSync(join(folder, "locked.sva"), evidence.history, { flag: "wx" });
  writeFileSync(join(folder, "checkpoint.note"), evidence.checkpoint, { flag: "wx" });
}
const observed = await replay(evidence, folder, capture);
const manifest = join(folder, "observed.json");
if (capture) writeFileSync(manifest, JSON.stringify(observed, null, 2) + "\n", { flag: "wx" });
else assert.deepEqual(observed, JSON.parse(readFileSync(manifest, "utf8")));
for (const trial of observed.trials) console.log(`${trial.id}: ${trial.status} ${trial.body}`);
