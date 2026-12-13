// Exercise setup in an empty working directory. New signing keys stay in
// memory, and the executable replays only public evidence under fresh pins.
import assert from "node:assert/strict";
import { hash } from "node:crypto";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { runPublicVerifier } from "../clients/typescript/public-input.ts";
import { decode, encode } from "./reference/cbor.ts";
import { createTestAuthorities } from "../remote/format2/authorities.ts";
import { freshTestProposal, prepareTestRoll } from "../remote/format2/enrollment.ts";
import { provisionTestElection, type TestProposal } from "../remote/format2/setup.ts";
import { mixedTestRp } from "../remote/format2/ballot-profile.ts";
import { prepareVotingClose } from "../remote/format2/close.ts";
import { operate, rehearse } from "../remote/format2/operator.ts";
import {
  checkReissue,
  proposeReissue,
  verifiedWindow,
  type Pins,
} from "../remote/format2/recording.ts";
import { setupTestElection } from "./setup-election.ts";
import { fieldsOf, item, itemsOf, parse } from "./helpers.ts";

const cli = fileURLToPath(new URL("../.lake/build/bin/safevote", import.meta.url));
function verify(pins: Pins, command: "verify-admissions" | "verify-tally", bytes: Buffer) {
  const run = runPublicVerifier(
    cli,
    [command, "test", pins.definition, pins.election],
    bytes,
    8192,
  );
  if (run.error) throw run.error;
  assert.equal(run.status, 0, run.stdout.toString().slice(0, 120));
  return fieldsOf(parse(run.stdout.toString()));
}
function empty(pins: Pins, bytes: Buffer, size: number) {
  const report = verify(pins, "verify-tally", bytes);
  assert.equal(report["counted"], 0);
  assert.equal(report["size"], size);
  assert.deepEqual(report["contests"], [{ id: "city", groups: [], unknown: [] }]);
}
function array(bytes: Buffer) {
  const decoded = decode({ depth: 16, size: 1 << 20 }, bytes);
  assert(decoded.ok);
  return itemsOf(decoded.value);
}

async function mixedProfile() {
  const authorities = createTestAuthorities();
  const base = freshTestProposal();
  const mixed: TestProposal = { ...base, ballotProfile: "mixed-test" };
  for (const bad of [undefined, null, "hybrid", { rp: "another.example" }]) {
    await assert.rejects(
      // @ts-expect-error An untyped caller can supply an unregistered profile.
      prepareTestRoll({ ...base, ballotProfile: bad }, authorities),
      /invalid-wire/,
    );
  }
  const inherited = { ...base };
  Object.setPrototypeOf(inherited, { ballotProfile: "mixed-test" });
  await assert.rejects(prepareTestRoll(inherited, authorities), /invalid-wire/);

  for (const [approved, changed] of [
    [base, mixed],
    [mixed, base],
  ] as const) {
    const pending = await prepareTestRoll(approved, authorities);
    const roll = await pending.enroll(pending.scope, () => true);
    let calls = 0;
    // The east guardian signs the first ceremony commitment.
    const eastRow = {
      ...authorities.east.row,
      async sign(): Promise<never> {
        calls++;
        throw Error("premature-signature");
      },
    };
    try {
      await assert.rejects(
        provisionTestElection(
          roll.keys,
          {
            ...authorities,
            east: { ...authorities.east, row: eastRow },
          },
          changed,
        ),
        /enrollment\.signature/,
      );
      assert.equal(calls, 0);
    } finally {
      await roll.close();
    }
  }
  const schedule = { opens: 100, closes: 200, publicUntil: 220, archiveUntil: 250 };
  const policy = encode({ depth: 2, size: 512 }, [
    "sv2/ballot-rp",
    1n,
    "webauthn-es256",
    mixedTestRp,
    "https://" + mixedTestRp,
  ]);
  assert(policy.ok);
  const approved = "c4b4b1ed6a92a46407ea2d85049794adf50cd00a319acec92380b416714a0a6e";
  assert.equal(hash("sha256", policy.bytes), approved);
  for (const proposal of [mixed, { ...mixed, schedule }]) {
    const pending = await prepareTestRoll(proposal, authorities);
    assert.equal(pending.proposal.ballotProfile, "mixed-test");
    const roll = await pending.enroll(pending.scope, () => true);
    try {
      const election = await provisionTestElection(roll.keys, authorities, pending.proposal);
      const { pins, history } = election;
      assert.deepEqual(pins, {
        definition: pending.scope.definition,
        election: pending.scope.code,
      });
      const report = verify(pins, "verify-admissions", history);
      assert.equal(report["size"], 7);
      assert.equal(report["registrations"], 3);
      assert.equal(report["replacements"], 0);
      assert.deepEqual(
        await verifiedWindow(pins, history),
        proposal.schedule ? { opens: 100, closes: 200 } : null,
      );
      assert.equal(history.toString("ascii", 0, 4), "SVA1");
      const locked = history.subarray(20, 20 + history.readUInt32BE(16));
      assert.equal(locked.toString("ascii", 0, 4), "SVD1");
      const definition = locked.subarray(24, 24 + locked.readUInt32BE(20));
      assert.equal(hash("sha256", definition), pins.definition);
      const fields = array(definition);
      assert.deepEqual(item(itemsOf(item(fields, 11)), 8), ["voter-hybrid", "webauthn-es256"]);
      assert.deepEqual(item(fields, 12), [
        ["other", "urn:safevote:ballot-rp:v1:sha256:" + approved],
      ]);
      for (const voter of [election.primary, election.second, election.replacement])
        assert.equal(item(array(voter.credential), 0), "voter-hybrid");
    } finally {
      await roll.close();
    }
  }
}
const cwd = process.cwd();
const scratch = mkdtempSync(join(tmpdir(), "safevote-setup-"));
try {
  process.chdir(scratch);
  await mixedProfile();
  const first = await setupTestElection();
  const second = await setupTestElection();
  const { history, pins, operators, reissue, primary, replacement } = first;
  assert.notEqual(pins.definition, second.pins.definition);
  assert.notEqual(pins.election, second.pins.election);
  assert(!primary.credential.equals(second.primary.credential));
  assert(primary.handle.equals(replacement.handle));
  assert(!primary.handle.equals(first.second.handle));
  assert(!primary.credential.equals(replacement.credential));
  assert.equal(await verifiedWindow(pins, history), null);
  const start = verify(pins, "verify-admissions", history);
  assert.deepEqual(start["ballots"], []);
  assert.equal(start["registrations"], 3);
  assert.equal(start["replacements"], 0);
  assert.equal(start["size"], 7);
  await assert.rejects(
    prepareVotingClose({ ...pins, definition: second.pins.definition }, history),
    /row\.body-digest/,
  );
  await assert.rejects(
    prepareVotingClose({ ...pins, election: second.pins.election }, history),
    /lock\.code/,
  );
  for (const wrong of [primary, first.second, second.replacement]) {
    await assert.rejects(
      proposeReissue(pins, history, reissue, wrong.credential),
      /amend\.credential/,
    );
  }
  const proposal = await proposeReissue(pins, history, reissue, replacement.credential);
  assert.equal(proposal.handle, primary.handle.toString("hex"));
  assert.equal(proposal.effect, "void-earlier");
  const note = Buffer.from(await operators.witness(proposal.checkpoint));
  const changed = await checkReissue(pins, history, reissue, replacement.credential, note);
  const report = verify(pins, "verify-admissions", changed.history);
  assert.equal(start["root"], proposal.root);
  assert.notEqual(proposal.root, changed.root);
  assert.equal(report["root"], changed.root);
  assert.equal(report["replacements"], 1);
  assert.equal(report["size"], 8);
  // The response for an empty group list has no guardian shares. The
  // separate rehearsal uses another election so neither signs two closes.
  let requested = 0;
  const result = await operate(pins, changed.history, operators, (request) => {
    requested++;
    assert.equal(request.counted, 0);
    assert.deepEqual(request.contests, [{ id: "city", groups: [] }]);
    const answer = encode({ depth: 16, size: 1024 }, [["city", []]]);
    assert(answer.ok);
    return answer.bytes;
  });
  assert.equal(requested, 1);
  empty(pins, result.tally, 11);
  const other = await rehearse(second.pins, second.history, second.operators);
  empty(second.pins, other.tally, 10);
  assert.deepEqual(readdirSync(scratch), []);
} finally {
  process.chdir(cwd);
  rmSync(scratch, { recursive: true, force: true });
}
console.log(
  "Fresh test elections: distinct pins, reissue, wrong credentials refused, empty external and synthetic tallies",
);
