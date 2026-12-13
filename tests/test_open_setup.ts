// Keep the approved election pins from fresh enrollment through an unwitnessed draft and its final witnessed SVU1.
import assert from "node:assert/strict";
import { verifyOpenTally } from "../clients/typescript/safevote.ts";
import { createTestAuthorities } from "../remote/format2/authorities.ts";
import { prepareVotingClose } from "../remote/format2/close.ts";
import { freshTestProposal, prepareTestRoll } from "../remote/format2/enrollment.ts";
import { finishOpenCount, openCountPacket } from "../remote/format2/open-operator.ts";
import { produceOpenSums } from "../remote/format2/open-sum.ts";
import { closeOpenElection } from "../remote/format2/operator.ts";
import { verifyOpenHead } from "../remote/format2/recording.ts";
import { provisionTestElection, type TestProposal } from "../remote/format2/setup.ts";
import { prepareSum } from "../remote/format2/sum.ts";
import { itemsOf, parse } from "./helpers.ts";
import { decode } from "./reference/cbor.ts";
import { openCountPrefix } from "./open-count-prefix.ts";
import { cbor } from "./results-export-fixture.ts";

const authorities = createTestAuthorities();
const manual = freshTestProposal();
const proposal: TestProposal = { ...manual, tally: "open" };
for (const incompatible of [
  { ...proposal, ballotProfile: "mixed-test" },
  { ...proposal, schedule: { opens: 100, closes: 200, publicUntil: 300, archiveUntil: 400 } },
] as const) {
  await assert.rejects(prepareTestRoll(incompatible, authorities), { message: "invalid-wire" });
}

const approval = await prepareTestRoll(proposal, authorities);
const { scope } = approval;
assert.equal(approval.proposal.tally, "open");
const roll = await approval.enroll(scope, (reviewed) => {
  assert.deepEqual(reviewed, scope);
  return true;
});
try {
  const election = await provisionTestElection(roll.keys, authorities, approval.proposal);
  const { pins, history, operators } = election;
  assert.deepEqual(pins, { definition: scope.definition, election: scope.code });
  for (const account of [election.primary, election.second, election.replacement]) {
    const credential = decode({ depth: 16, size: 1 << 20 }, account.credential);
    assert(credential.ok);
    assert.equal(itemsOf(credential.value)[0], "voter-hybrid");
  }
  await roll.bind(pins.election);
  const head = await verifyOpenHead(pins, history);
  assert.equal(head.size, 7);
  assert.match(head.root, /^[0-9a-f]{64}$/);
  await assert.rejects(verifyOpenHead({ ...pins, definition: pins.election }, history), {
    message: "row.body-digest",
  });
  await assert.rejects(verifyOpenHead({ ...pins, election: pins.definition }, history), {
    message: "lock.code",
  });
  await assert.rejects(prepareVotingClose(pins, history), { message: "class.unsupported" });

  const closed = await closeOpenElection(pins, history, operators);
  assert.equal(closed.toString("ascii", 0, 4), "SVT1");
  await assert.rejects(prepareSum(pins, closed), { message: "class.unsupported" });
  let requested = 0;
  const sums = await produceOpenSums(pins, closed, operators, (request) => {
    requested++;
    assert.equal(request.counted, 0);
    assert.deepEqual(request.contests, [{ id: "city", groups: [] }]);
    return cbor([["city", []]]);
  });
  assert.equal(requested, 1);
  assert.equal(sums.length, 1);
  const result = await finishOpenCount(pins, openCountPacket(closed, sums, []), operators);
  assert.equal(result.toString("ascii", 0, 4), "SVU1");
  const final = openCountPrefix(result);
  assert.deepEqual(final.closed, closed);
  assert.deepEqual(final.units, []);
  assert.deepEqual(
    final.sums.map(({ entry, body }) => ({ entry, body })),
    sums,
  );
  assert.equal(final.rows.length, 1);
  const replay = (definition: string, code: string) =>
    Buffer.from(
      verifyOpenTally(
        ".lake/build/bin/safevote",
        "test",
        Buffer.from(definition, "hex"),
        Buffer.from(code, "hex"),
        result,
      ),
    ).toString();
  assert.deepEqual(parse(replay(scope.definition, scope.code)), {
    counted: 0,
    contests: [{ id: "city", totals: [0, 0], writeIns: [] }],
  });
  assert.equal(replay(scope.code, scope.code), "refuse row.body-digest");
  assert.equal(replay(scope.definition, scope.definition), "refuse lock.code");
} finally {
  await roll.close();
}

// A second enrollment with fresh devices cannot consume the first set of approved pins.
const fresh = await prepareTestRoll(proposal, authorities);
try {
  assert.notDeepEqual(fresh.scope, scope);
  await assert.rejects(
    fresh.enroll(scope, () => assert.fail("claimed stale approval")),
    { message: "unverified-enrollment" },
  );
} finally {
  await fresh.close();
}

// Dropping the approved open tally changes the pinned definition before any ceremony signature.
const changed = await prepareTestRoll(proposal, authorities);
const replacement = await changed.enroll(changed.scope, () => true);
try {
  const guarded = {
    ...authorities,
    east: {
      ...authorities.east,
      row: {
        ...authorities.east.row,
        sign() {
          return assert.fail("signed a changed proposal");
        },
      },
    },
  };
  await assert.rejects(provisionTestElection(replacement.keys, guarded, manual), {
    message: "enrollment.signature",
  });
} finally {
  await replacement.close();
}
console.log(
  "Fresh open election retained the reviewed pins through two signed closes, an external empty guardian response and a witnessed zero-turnout count. Stale approvals, changed rules and incompatible profiles were refused.",
);
