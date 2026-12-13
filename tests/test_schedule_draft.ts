// Generate test-scope authorities and authenticate the proposed extension against the original history.
import assert from "node:assert/strict";
import { runPublicVerifier } from "../clients/typescript/public-input.ts";
import { createTestAuthorities, type TestAuthorities } from "../remote/format2/authorities.ts";
import { signWithCheckpointPorts } from "../remote/format2/checkpoint-ports.ts";
import { freshTestProposal, openTestRoll } from "../remote/format2/enrollment.ts";
import {
  checkSchedule,
  frame,
  proposeSchedule,
  schedulePayload,
  setupReport,
  verifiedWindowHead,
} from "../remote/format2/recording.ts";
import { draftExtension } from "../remote/format2/schedule-draft.ts";
import { provisionTestElection, type TestSchedule } from "../remote/format2/setup.ts";
import { parse } from "./helpers.ts";

async function election(schedule?: TestSchedule) {
  const auth = createTestAuthorities({ allowScheduleExtension: true });
  const proposal = { ...freshTestProposal(), ...(schedule ? { schedule } : {}) };
  const roll = await openTestRoll(proposal, auth);
  try {
    return { auth, poll: await provisionTestElection(roll.keys, auth, proposal) };
  } finally {
    await roll.close();
  }
}

type Pair = Pick<TestAuthorities, "issuer" | "reviewer">;
function observe(pair: Pair) {
  const calls: { role: string; kind: string; scope: string; message: Buffer; signature: Buffer }[] =
    [];
  function wrapped(role: keyof Pair) {
    const signer = pair[role].record;
    return {
      row: pair[role].row,
      record: {
        publicKey: signer.publicKey,
        async sign(kind: string, message: Uint8Array, scope: string) {
          const signature = Buffer.from(await signer.sign(kind, message, scope));
          calls.push({ role, kind, scope, message: Buffer.from(message), signature });
          return signature;
        },
      },
    };
  }
  return { calls, pair: { issuer: wrapped("issuer"), reviewer: wrapped("reviewer") } };
}

const { auth, poll } = await election({
  opens: 100,
  closes: 200,
  publicUntil: 300,
  archiveUntil: 400,
});
const { history, pins } = poll;
const notice = "Cedar County resolution 42";
let attempts = 0;
const forbidden = {
  publicKey: auth.issuer.record.publicKey,
  async sign(): Promise<Uint8Array> {
    attempts++;
    throw Error("invalid draft reached signer");
  },
};
const guard: Pair = {
  issuer: { row: auth.issuer.row, record: forbidden },
  reviewer: {
    row: auth.reviewer.row,
    record: { ...forbidden, publicKey: auth.reviewer.record.publicKey },
  },
};
for (const [closes, reference, why] of [
  [150, notice, "class.unsupported"],
  [200, notice, "class.unsupported"],
  [301, notice, "definition.invalid"],
  [-1, notice, "invalid-wire"],
  [250.5, notice, "invalid-wire"],
  [250, "", "invalid-wire"],
  [250, "x".repeat(257), "invalid-wire"],
  [250, "é".repeat(129), "invalid-wire"],
  [250, "\uD800", "invalid-wire"],
  [250, "hidden\u0001notice", "encoding.shape"],
] as const) {
  await assert.rejects(draftExtension(pins, history, closes, reference, guard), { message: why });
}
const manual = await election();
await assert.rejects(draftExtension(manual.poll.pins, manual.poll.history, 21, notice, guard), {
  message: "class.unsupported",
});
await assert.rejects(
  draftExtension({ ...pins, election: manual.poll.pins.election }, history, 250, notice, guard),
);
await assert.rejects(
  draftExtension({ ...pins, definition: manual.poll.pins.definition }, history, 250, notice, guard),
);
for (const broken of [history.subarray(0, -1), Buffer.concat([history, Buffer.of(0)])]) {
  await assert.rejects(draftExtension(pins, broken, 250, notice, guard));
}
assert.equal(attempts, 0);

const valid = observe(auth);
const out = await draftExtension(pins, history, 250, notice, valid.pair);
assert.deepEqual(
  valid.calls.map(({ role, kind, scope }) => [role, kind, scope]),
  [
    ["issuer", "definition-amend", pins.election],
    ["reviewer", "definition-amend", pins.election],
  ],
);
const [issuer, reviewer] = valid.calls;
assert(issuer && reviewer);
assert.deepEqual(issuer.message, reviewer.message);
assert.notDeepEqual(issuer.signature, reviewer.signature);

const payload = schedulePayload(out.body);
const proposal = await proposeSchedule(pins, history, payload, out.definition);
const original = await verifiedWindowHead(pins, history);
assert.deepEqual(
  [proposal.position, proposal.opens, proposal.oldCloses, proposal.closes],
  [original.size, 100, 200, 250],
);
const { origin, intake, witness, name } = poll.checkpointKeys;
const signedAt = poll.checkpointKeys.now();
const checkpoint = Buffer.from(
  await signWithCheckpointPorts({
    mode: "test",
    origin,
    text: proposal.checkpoint,
    intake: { signer: intake, signedAt },
    witnesses: [{ name, signer: witness, signedAt }],
  }),
);
const installed = await checkSchedule(pins, history, payload, out.definition, checkpoint);
assert.equal(proposal.root, original.root);
assert.notEqual(installed.root, original.root);
assert.equal(installed.position, original.size);
const review = runPublicVerifier(
  ".lake/build/bin/safevote",
  ["review-schedule", "test", pins.definition, pins.election],
  installed.history,
  1 << 20,
);
assert.ifError(review.error);
assert.equal(review.status, 0, review.stdout.toString());
assert.equal(review.stderr.length, 0);
assert.deepEqual(parse(review.stdout.toString()), {
  root: installed.root,
  size: original.size + 1,
  opens: 100,
  lockedCloses: 200,
  extensions: [
    {
      position: original.size,
      state: 1,
      opens: 100,
      oldCloses: 200,
      closes: 250,
      kind: "official-act",
      reference: notice,
      evidenceSha256: null,
    },
  ],
});

const stale = (sig: Buffer) => ({
  row: auth.issuer.row,
  record: { publicKey: auth.issuer.record.publicKey, sign: async () => sig },
});
const left = stale(issuer.signature),
  right = stale(reviewer.signature);
await assert.rejects(
  draftExtension(pins, history, 251, notice, { issuer: left, reviewer: right }),
  { message: "amend.signature" },
);
await assert.rejects(
  draftExtension(pins, history, 250, notice, { issuer: right, reviewer: left }),
  { message: "amend.signature" },
);
await assert.rejects(draftExtension(pins, history, 250, notice, manual.auth), {
  message: "amend.signature",
});

const time = Buffer.alloc(8);
time.writeBigUInt64BE(250n);
const req = Buffer.concat([frame(history), frame(time), frame(Buffer.from(notice))]);
await assert.rejects(
  setupReport(pins, "prepare-schedule-extension", Buffer.concat([req, Buffer.of(0)])),
  { message: "invalid-wire" },
);
const signed = Buffer.concat([req, frame(issuer.signature), frame(reviewer.signature)]);
await assert.rejects(setupReport(pins, "assemble-schedule-extension", signed.subarray(0, -1)), {
  message: "invalid-wire",
});
await assert.rejects(
  setupReport(pins, "assemble-schedule-extension", Buffer.concat([signed, Buffer.of(0)])),
  { message: "invalid-wire" },
);
console.log(
  "Scoped extension signed, witnessed and rechecked. Invalid proposals never reached either record signer.",
);
