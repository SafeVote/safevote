// One open-election ballot, acknowledged over HTTP and recovered from SQLite.
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createTestAuthorities } from "../remote/format2/authorities.ts";
import { freshTestProposal, prepareTestRoll } from "../remote/format2/enrollment.ts";
import { closeOpenElection } from "../remote/format2/operator.ts";
import { checkOpenRecording, verifyOpenHead } from "../remote/format2/recording.ts";
import { openTallyService } from "../remote/format2/service.ts";
import { provisionTestElection } from "../remote/format2/setup.ts";
import { openTallyStore } from "../remote/format2/store.ts";
import { rehearseOpenSum } from "../remote/format2/sum.ts";
import { startVoterServer, type VoterServer } from "../remote/format2/voter-server.ts";
import { openVoter } from "../scripts/dev/open-voter.ts";
import { fieldsOf, parse, textOf } from "./helpers.ts";
import { checkOpenCastCount } from "./open-cast-count.ts";

async function post(server: VoterServer, path: "head" | "cast", body: object, status: number) {
  const response = await fetch(server.origin + "/api/" + path, {
    method: "POST",
    headers: { Origin: server.origin, "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const bytes = Buffer.from(await response.arrayBuffer());
  assert.equal(response.status, status, "unexpected " + path + " response");
  assert.equal(response.headers.get("content-type"), "application/json; charset=utf-8");
  return { bytes, data: fieldsOf(parse(bytes.toString("utf8"))) };
}

const authorities = createTestAuthorities({ allowOpenTally: true });
const pending = await prepareTestRoll({ ...freshTestProposal(), tally: "open" }, authorities);
const roll = await pending.enroll(pending.scope, (approved) => {
  assert.deepEqual(approved, pending.scope);
  return true;
});
const directory = await mkdtemp(join(tmpdir(), "sv-open-wire-service-"));
let store: Awaited<ReturnType<typeof openTallyStore>> | undefined;
let server: VoterServer | undefined;
try {
  const { pins, history, primary, second, operators } = await provisionTestElection(
    roll.keys,
    authorities,
    pending.proposal,
  );
  assert.deepEqual(pins, { definition: pending.scope.definition, election: pending.scope.code });
  await roll.bind(pins.election);
  const initial = await verifyOpenHead(pins, history);
  assert.equal(initial.size, 7);
  const path = join(directory, "open.sqlite");
  store = await openTallyStore(path, pins, history);
  let witnessCalls = 0;
  let witnessedNote: Buffer | undefined;
  const witness = async (checkpoint: Buffer) => {
    witnessCalls++;
    witnessedNote = Buffer.from(await operators.witness(checkpoint));
    return witnessedNote;
  };
  const service = openTallyService(store, witness);
  server = await startVoterServer({ pins, voter: service.voter });
  const firstHead = await post(server, "head", pins, 200);
  assert.deepEqual(firstHead.data, { ...initial, history: history.toString("base64") });
  const device = await openVoter(pins, history, primary, 1, (message) =>
    roll.primary.sign(message),
  );
  const request = { ...pins, head: initial, submission: device.packet.toString("base64") };
  for (const changed of [{ definition: pins.election }, { election: pins.definition }]) {
    assert.deepEqual((await post(server, "head", { ...pins, ...changed }, 409)).data, {
      error: "stale-election",
    });
    assert.deepEqual((await post(server, "cast", { ...request, ...changed }, 409)).data, {
      error: "stale-election",
    });
  }
  assert.deepEqual(
    (await post(server, "cast", { ...request, head: { ...initial, size: 6 } }, 409)).data,
    { error: "stale-head" },
  );
  assert.equal(witnessCalls, 0);
  const cast = await post(server, "cast", request, 200);
  assert.equal(witnessCalls, 1);
  assert(witnessedNote);
  const recorded = await checkOpenRecording(pins, history, device.packet, witnessedNote);
  assert.deepEqual(cast.data, { history: recorded.history.toString("base64") });
  assert.deepEqual(
    [recorded.position, recorded.revision, recorded.tracker],
    [7, 1, device.tracker],
  );
  const acknowledged = Buffer.from(textOf(cast.data["history"]), "base64");
  const head = await verifyOpenHead(pins, acknowledged);
  assert.deepEqual(head, { size: 8, root: recorded.root });

  await server.close();
  server = undefined;
  store.close();
  store = undefined;
  store = await openTallyStore(path, pins);
  const reopened = openTallyService(store, witness);
  assert.equal(await reopened.recovery.resume(), undefined);
  server = await startVoterServer({ pins, voter: reopened.voter });
  assert.deepEqual((await post(server, "cast", request, 200)).bytes, cast.bytes);
  assert.equal(witnessCalls, 1);
  assert.deepEqual((await post(server, "head", pins, 200)).data, {
    ...head,
    history: acknowledged.toString("base64"),
  });
  const frozen = await store.freeze(head);
  assert.deepEqual(frozen, { ...head, history: acknowledged });
  const late = await openVoter(pins, acknowledged, second, 2, (message) =>
    roll.second.sign(message),
  );
  assert.deepEqual(
    (await post(server, "cast", { ...pins, head, submission: late.packet.toString("base64") }, 409))
      .data,
    { error: "recording-frozen" },
  );
  assert.equal(witnessCalls, 1);
  const closed = await closeOpenElection(pins, frozen.history, operators);
  const tally = await rehearseOpenSum(pins, closed);
  assert.equal(tally.counted, 1);
  const receipt = {
    pin: pins.definition,
    code: pins.election,
    tracker: device.tracker,
    revision: recorded.revision,
  };
  await checkOpenCastCount(
    pins,
    closed,
    tally,
    authorities,
    operators,
    Buffer.from(JSON.stringify(receipt)),
  );
  assert.equal(witnessCalls, 1);
  console.log(
    "The open voter service recovered the identical cast acknowledgment after restart, witnessed the cast once and verified one Yes plus its receipt at checkpoint 17.",
  );
} finally {
  await server?.close();
  store?.close();
  await roll.close();
  await rm(directory, { recursive: true, force: true });
}
