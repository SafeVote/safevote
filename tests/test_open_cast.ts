// Use one fresh, reviewed open election throughout: voter draft, witnessed
// recording, automatic close, signed open count and final private receipt lookup.
import assert from "node:assert/strict";
import { createTestAuthorities } from "../remote/format2/authorities.ts";
import { freshTestProposal, prepareTestRoll } from "../remote/format2/enrollment.ts";
import { closeOpenElection } from "../remote/format2/operator.ts";
import {
  proposeOpenRecording,
  checkOpenRecording,
  verifyOpenHead,
} from "../remote/format2/recording.ts";
import { provisionTestElection } from "../remote/format2/setup.ts";
import { rehearseOpenSum } from "../remote/format2/sum.ts";
import { item } from "./helpers.ts";
import { checkOpenCastCount } from "./open-cast-count.ts";
import { openRowFields } from "./open-close-history.ts";
import { openVoter } from "../scripts/dev/open-voter.ts";
import { readCheckpoint, readNote } from "./reference/log.ts";
import { fixtureKey } from "./sig/composite.ts";

const authorities = createTestAuthorities({ allowOpenTally: true });
const pending = await prepareTestRoll({ ...freshTestProposal(), tally: "open" }, authorities);
const roll = await pending.enroll(pending.scope, (scope) => {
  assert.deepEqual(scope, pending.scope);
  return true;
});
try {
  const election = await provisionTestElection(roll.keys, authorities, pending.proposal);
  const { history, pins, primary, operators } = election;
  assert.deepEqual(pins, { definition: pending.scope.definition, election: pending.scope.code });
  await roll.bind(pins.election);
  const start = await verifyOpenHead(pins, history);
  assert.equal(start.size, 7);
  const initial = Buffer.from(history);
  const yes = await openVoter(pins, history, primary, 1, (m) => roll.primary.sign(m));
  const draft = await proposeOpenRecording(pins, history, yes.packet);
  assert.deepEqual([draft.position, draft.revision, draft.tracker], [7, 1, yes.tracker]);
  const checkpoint = readCheckpoint(draft.checkpoint);
  assert.equal(checkpoint.size, 8);
  assert.equal(draft.root, start.root);
  const recordedRoot = Buffer.from(checkpoint.root).toString("hex");
  assert.notEqual(recordedRoot, start.root);
  const note = Buffer.from(await operators.witness(draft.checkpoint));
  assert.deepEqual(Buffer.from(readNote(note).text), draft.checkpoint);

  // This independent hybrid signer signs the exact message Lean handed to the enrolled voter.
  const unrelated = fixtureKey();
  assert.notDeepEqual(Buffer.from(unrelated.pk), Buffer.from(roll.primary.publicKey));
  await assert.rejects(
    openVoter(pins, history, primary, 1, async (message) =>
      Buffer.from(unrelated.sign(message, Buffer.from("sv2/mldsa65-p384/ballot-header")).sig),
    ),
    { message: "ballot.signature" },
  );
  const changed = Buffer.from(yes.packet);
  changed.writeUInt8(changed.readUInt8(changed.length - 1) ^ 1, changed.length - 1);
  await assert.rejects(proposeOpenRecording(pins, history, changed), { message: "ballot.part" });
  await assert.rejects(checkOpenRecording(pins, history, changed, note), {
    message: "ballot.part",
  });
  assert.deepEqual(history, initial);
  assert.deepEqual(await verifyOpenHead(pins, history), start);

  // A second, properly signed revision-one choice is valid against the same
  // predecessor. The witness note for Yes cannot authorize this different root.
  const no = await openVoter(pins, history, primary, 2, (m) => roll.primary.sign(m));
  const other = await proposeOpenRecording(pins, history, no.packet);
  assert.equal(other.revision, 1);
  assert.notEqual(other.tracker, yes.tracker);
  assert.equal(other.root, start.root);
  assert.notDeepEqual(readCheckpoint(other.checkpoint).root, checkpoint.root);
  await assert.rejects(checkOpenRecording(pins, history, no.packet, note), { message: "log.root" });

  const accepted = await checkOpenRecording(pins, history, yes.packet, note);
  assert.deepEqual(
    [accepted.position, accepted.revision, accepted.tracker, accepted.root],
    [7, 1, yes.tracker, recordedRoot],
  );
  const receiptFile = Buffer.from(
    JSON.stringify({
      pin: pins.definition,
      code: pins.election,
      tracker: accepted.tracker,
      revision: accepted.revision,
    }),
  );
  const signedHistory = Buffer.from(accepted.history);
  const head = await verifyOpenHead(pins, signedHistory);
  assert.deepEqual(head, { size: 8, root: recordedRoot });
  await assert.rejects(proposeOpenRecording(pins, accepted.history, no.packet), {
    message: "ballot.revision",
  });
  await assert.rejects(checkOpenRecording(pins, accepted.history, no.packet, note), {
    message: "ballot.revision",
  });
  assert.deepEqual(accepted.history, signedHistory);
  assert.deepEqual(await verifyOpenHead(pins, accepted.history), head);
  const closed = await closeOpenElection(pins, accepted.history, operators);
  const tally = await rehearseOpenSum(pins, closed);
  assert.equal(tally.counted, 1);
  assert.equal(tally.statements.length, 1);
  const [contest, kind, groups] = openRowFields(item(tally.statements, 0));
  assert.equal(contest, "city");
  assert.equal(kind, "sum");
  assert(Array.isArray(groups) && groups.length === 1);
  const group: unknown = groups[0];
  assert(Array.isArray(group));
  assert.deepEqual(group.slice(1, 3), [1n, [1n, 0n]]);
  await checkOpenCastCount(pins, closed, tally, authorities, operators, receiptFile);
} finally {
  await roll.close();
}
console.log(
  "A fresh open election recorded Yes at checkpoint 8, counted one Yes in its signed SVU1 and verified the saved receipt at checkpoint 17.",
);
