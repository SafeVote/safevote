// Negative controls for the organizer's private authorization and signing boundary.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { mock } from "node:test";
import { verifyHead, type Reissued } from "../remote/format2/recording.ts";
import { bindLifecycle, bindPlatformLifecycle } from "../remote/organizer/lifecycle.ts";
import { openPlatformClaims } from "../remote/organizer/platform-claim.ts";
import { amendedFixture } from "./amended-fixture.ts";
import { item } from "./helpers.ts";
import { cbor } from "./results-export-fixture.ts";
import { witnessedPlatformFinal } from "./test_witnessed_platform.ts";

const f = witnessedPlatformFinal();
const pins = { definition: f.pin.toString("hex"), election: f.code.toString("hex") };
const head = await verifyHead(pins, f.history);
const issuer = "https://organizer.example.test";
const account = Buffer.alloc(32, 1).toString("base64url");
let releases = 0;
const config = {
  pins,
  issuer,
  title: "Council election",
  question: "Choose a candidate",
  head: async () => ({ ...head, history: f.history }),
  registrar: {
    reference: account,
    replace: async () => {
      releases++;
      throw Error("unexpected release");
    },
  },
  operator: {
    reference: Buffer.alloc(32, 2).toString("base64url"),
    finish: async () => {
      throw Error("unexpected finish");
    },
  },
};
const now = Date.now();
const permit = {
  ...pins,
  head,
  handle: f.handle.toString("hex"),
  nonce: f.nonce.toString("hex"),
  approved: f.approved.toString("hex"),
  oldId: "d1483c077fc95cf2ca4f03cabcb7e79b436632f229627d5d8b617e04d475171d",
  newId: "ed879c2ba7531169a4010ab42dbf703e91b204e96601d2577f93fd8a72ccc4fa",
  issuedAt: now,
  expiresAt: now + 120_000,
};
const statement = Buffer.concat([
  Buffer.from("sv2/id\0"),
  cbor([
    f.code,
    "roll-amend",
    1n,
    [
      f.handle,
      Buffer.from(permit.oldId, "hex"),
      Buffer.from(permit.newId, "hex"),
      "keep-earlier",
      "device-change",
    ],
  ]),
]);
const dir = mkdtempSync(join(tmpdir(), "sv-platform-lifecycle-"));
const path = join(dir, "claims.sqlite");
let db = openPlatformClaims(path, true);
try {
  db.advanceHead(pins.election, null, head);
  let reservations = 0,
    signs = 0;
  const claims = {
    ...db,
    reserve(...args: Parameters<typeof db.reserve>) {
      const decision = db.reserve(...args);
      reservations++;
      return decision;
    },
  };
  const badBody = Buffer.from(f.amend);
  badBody.writeUInt8(badBody.readUInt8(badBody.length - 1) ^ 1, badBody.length - 1);
  const approval = {
    permit,
    claims,
    statement,
    evidence: f,
    async sign(input: Buffer) {
      signs++;
      assert.deepEqual(input, statement);
      assert(reservations > 0);
      return badBody;
    },
  };
  await assert.rejects(
    bindLifecycle({
      ...config,
      registrar: { ...config.registrar, body: f.amend, credential: f.credential },
    }),
    /invalid-replacement/,
  );
  const actor = { issuer, subject: "registrar" };
  const manage = await bindPlatformLifecycle(config, approval);
  assert.equal(
    await manage({ ...actor, issuer: "https://other.example.test" }, "replace", account),
    undefined,
  );
  const grant = await manage(actor, "replace", account);
  assert(grant?.role === "registrar" && grant.review);
  assert.equal(grant.review.effect, "keep-earlier");
  assert.deepEqual(await grant.review.head(), head);
  await assert.rejects(grant.port.replace({ ...head, size: head.size + 1 }), /stale-head/);
  assert.deepEqual([reservations, signs, releases], [0, 0, 0]);

  const altered = await bindPlatformLifecycle(config, {
    ...approval,
    statement: Buffer.from("different approved operation"),
  });
  const other = await altered(actor, "replace", account);
  assert(other?.role === "registrar");
  await assert.rejects(other.port.replace(head), /platform-replacement.unavailable/);
  assert.deepEqual([reservations, signs, releases], [0, 0, 0]);

  await assert.rejects(grant.port.replace(head), /amend.signature/);
  assert.deepEqual([reservations, signs, releases], [1, 1, 0]);

  // Restart with the original private authorization and the observed result.
  // A later honest cast advances the live head beyond the amendment itself.
  const changed = await verifyHead(pins, f.updated);
  const latest = await verifyHead(pins, f.good);
  const result: Reissued = {
    position: head.size,
    root: changed.root,
    handle: permit.handle,
    oldCredential: permit.oldId,
    newCredential: permit.newId,
    effect: "keep-earlier",
    history: f.updated,
  };
  const saved = { before: { ...head, history: f.history }, body: f.amend, result };
  db.close();
  db = openPlatformClaims(path);
  let current = { ...latest, history: f.good };
  let closes = 0;
  const outcome = { closed: Buffer.from("closed"), tally: f.record };
  const running = {
    ...config,
    head: async () => current,
    operator: {
      ...config.operator,
      async finish(expected: typeof head) {
        assert.deepEqual(expected, latest);
        closes++;
        return outcome;
      },
    },
  };
  const cold = openPlatformClaims(join(dir, "empty.sqlite"), true);
  try {
    cold.advanceHead(pins.election, null, head);
    await assert.rejects(
      bindPlatformLifecycle(running, { ...approval, claims: cold }, saved),
      /missing-reservation/,
    );
  } finally {
    cold.close();
  }
  const restarted = await bindPlatformLifecycle(running, approval, saved);
  const retry = await restarted(actor, "replace", account);
  assert(retry?.role === "registrar" && retry.review);
  assert.deepEqual(await retry.review.head(), head);
  await assert.rejects(retry.port.replace(latest), /stale-head/);
  const replayed = await retry.port.replace(head);
  assert.deepEqual(replayed, result);
  replayed.history.fill(0);
  assert.deepEqual(await retry.port.replace(head), result);
  assert.deepEqual([signs, releases], [1, 0]);
  for (const supervisor of [restarted, await bindPlatformLifecycle(running, approval)]) {
    const finish = await supervisor(actor, "finish", running.operator.reference);
    assert(finish?.role === "operator" && finish.review);
    assert.deepEqual(await finish.review.head(), latest);
    assert.deepEqual(await finish.port.finish(latest), outcome);
  }
  assert.equal(closes, 2);
  const advanced = await bindPlatformLifecycle(running, approval);
  assert.equal(await advanced(actor, "replace", account), undefined);
  await assert.rejects(
    bindPlatformLifecycle(running, approval, { ...saved, body: badBody }),
    /amend.signature/,
  );
  await assert.rejects(
    bindPlatformLifecycle(running, approval, {
      ...saved,
      result: { ...result, newCredential: permit.oldId },
    }),
    /invalid-replacement/,
  );
  await assert.rejects(
    bindPlatformLifecycle(running, approval, {
      ...saved,
      result: { ...result, history: f.good, root: latest.root },
    }),
    /invalid-replacement/,
  );
  await assert.rejects(
    bindPlatformLifecycle(running, { ...approval, statement: Buffer.from("other") }, saved),
    /platform-replacement.unavailable/,
  );
  await assert.rejects(
    bindPlatformLifecycle(
      running,
      { ...approval, permit: { ...permit, issuedAt: now - 1 } },
      saved,
    ),
    /platform-claim.unavailable/,
  );
  const later = mock.method(Date, "now", () => permit.expiresAt + 60_000);
  try {
    const expired = await bindPlatformLifecycle(running, approval, saved);
    assert.equal(await expired(actor, "replace", account), undefined);
    await assert.rejects(retry.port.replace(head), /platform-replacement.unavailable/);
    const finish = await expired(actor, "finish", running.operator.reference);
    assert(finish?.role === "operator");
    assert.deepEqual(await finish.port.finish(latest), outcome);
    assert.equal(closes, 3);
  } finally {
    later.mock.restore();
  }
  current = { ...head, history: f.history };
  await assert.rejects(retry.port.replace(head), /log.consistency/);
  assert.deepEqual([signs, releases], [1, 0]);

  // In this separate election a ballot, rather than a replacement, took
  // the next position. The operator needs no enrollment or signing authority.
  const election = amendedFixture();
  const otherPins = { definition: election.pin, election: election.election };
  const prior = item(election.prefixes, 1);
  const history = item(election.prefixes, 2);
  const reservedAt = await verifyHead(otherPins, prior);
  const live = await verifyHead(otherPins, history);
  const onlyClose = await bindPlatformLifecycle(
    {
      ...config,
      pins: otherPins,
      head: async () => ({ ...live, history }),
      operator: {
        ...config.operator,
        async finish(expected: typeof live) {
          assert.deepEqual(expected, live);
          throw Error("finish-reached");
        },
      },
    },
    {
      ...approval,
      evidence: { ...f, history: prior },
      permit: { ...permit, ...otherPins, head: reservedAt },
    },
  );
  assert.equal(await onlyClose(actor, "replace", account), undefined);
  const finish = await onlyClose(actor, "finish", config.operator.reference);
  assert(finish?.role === "operator" && finish.review);
  assert.deepEqual(await finish.review.head(), live);
  await assert.rejects(finish.port.finish(live), /finish-reached/);
  assert.deepEqual([signs, releases], [1, 0]);
  console.log(
    "Organizer recovery replayed the witnessed replacement without signing. Expiry closed registrar access and left the operator able to finish.",
  );
} finally {
  db.close();
  rmSync(dir, { recursive: true, force: true });
}
