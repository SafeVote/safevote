// Exercise setup in an empty working directory. New signing keys stay in
// memory, and the executable replays only public evidence under fresh pins.
import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { runPublicVerifier } from "../clients/typescript/public-input.ts";
import { encode } from "./reference/cbor.ts";
import { prepareVotingClose } from "../remote/format2/close.ts";
import { operate, rehearse } from "../remote/format2/operator.ts";
import {
  checkReissue,
  proposeReissue,
  verifiedWindow,
  type Pins,
} from "../remote/format2/recording.ts";
import { setupTestElection } from "./setup-election.ts";
import { fieldsOf, parse } from "./helpers.ts";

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
const cwd = process.cwd();
const scratch = mkdtempSync(join(tmpdir(), "safevote-setup-"));
try {
  process.chdir(scratch);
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
