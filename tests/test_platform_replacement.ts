// A real WebAuthn assertion and the witnessed registration are replayed in Lean.
// The registrar independently pins the head, scopes the permit and approves the
// exact unsigned amendment both before and after reopening its private store.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { mock } from "node:test";
import { openPlatformClaims } from "../remote/organizer/platform-claim.ts";
import {
  issuePlatformPermit,
  reservePlatformReplacement,
  type PlatformPermit,
} from "../remote/organizer/platform-replacement.ts";
import { expectedPlatformGrant, platformGrantFixture } from "./test_platform_grant.ts";

const fixture = platformGrantFixture();
const grant = expectedPlatformGrant(fixture);
const expected = Buffer.from(grant.statement, "hex");
const trustedHead = { size: grant.size, root: grant.root };
const target = {
  definition: fixture.pin.toString("hex"),
  election: fixture.code.toString("hex"),
  approved: fixture.approved.toString("hex"),
  handle: grant.handle,
  oldId: grant.oldId,
  newId: grant.newId,
  head: { ...trustedHead },
};
let now = 1_800_000_000_000;
const clock = mock.method(Date, "now", () => now);
const dir = mkdtempSync(join(tmpdir(), "sv-platform-replacement-"));
const path = join(dir, "claims.sqlite");
const mismatch = { message: "platform-replacement.unavailable" };
const unavailable = { message: "platform-claim.unavailable" };
const unexpected = (): never => assert.fail("unverified statement reached the approver");

try {
  const issued = issuePlatformPermit(target);
  const another = issuePlatformPermit(target);
  assert.match(issued.nonce, /^[0-9a-f]{64}$/);
  assert.notEqual(issued.nonce, another.nonce);
  assert.equal(issued.issuedAt, now);
  assert.equal(issued.expiresAt, now + 5 * 60_000);
  assert.deepEqual(issued.head, trustedHead);
  target.head.root = "ff".repeat(32);
  assert.deepEqual(issued.head, trustedHead);
  const permit: PlatformPermit = { ...issued, nonce: grant.nonce, expiresAt: now + 60_000 };
  const evidence = {
    history: fixture.history,
    policy: fixture.policy,
    credential: fixture.credential,
    assertion: fixture.assertion,
  };
  const damaged = Buffer.from(evidence.assertion);
  damaged[damaged.length - 1] = damaged.readUInt8(damaged.length - 1) ^ 1;

  const store = openPlatformClaims(path, true);
  try {
    store.advanceHead(permit.election, null, trustedHead);
    // Use a different issue time for the refused attempts. The later success
    // must claim the nonce anew: it cannot reuse a decision cached for these bytes.
    const earlier = { ...permit, issuedAt: permit.issuedAt - 1, expiresAt: permit.expiresAt - 1 };
    const reserve = (p: PlatformPermit) =>
      reservePlatformReplacement(store, p, evidence, unexpected);
    await assert.rejects(
      reservePlatformReplacement(store, earlier, { ...evidence, assertion: damaged }, unexpected),
      /credential\.webauthn/,
    );
    // The hardware signature is valid only for the nonce embedded in the
    // independently generated fixture, even with the same registrar target.
    await assert.rejects(reserve(issued), /credential\.webauthn/);
    for (const field of ["oldId", "newId"] as const)
      await assert.rejects(reserve({ ...earlier, [field]: "42".repeat(32) }), mismatch);
    await assert.rejects(
      reserve({ ...earlier, head: { ...trustedHead, size: trustedHead.size + 1 } }),
      mismatch,
    );
    await assert.rejects(
      reserve({ ...earlier, head: { ...trustedHead, root: "42".repeat(32) } }),
      mismatch,
    );
    await assert.rejects(reserve({ ...earlier, expiresAt: now }), mismatch);
    await assert.rejects(reserve({ ...earlier, issuedAt: now + 1 }), mismatch);
    await assert.rejects(reserve({ ...earlier, expiresAt: now + 300_001 }), mismatch);
    let reviews = 0;
    const deny = (statement: Uint8Array) => {
      reviews++;
      assert.deepEqual(Buffer.from(statement), expected);
      return false;
    };
    await assert.rejects(reservePlatformReplacement(store, earlier, evidence, deny), mismatch);
    await assert.rejects(
      reservePlatformReplacement(store, earlier, evidence, () => {
        now = earlier.expiresAt;
        return true;
      }),
      mismatch,
    );
    now = permit.issuedAt;
    const answer = await reservePlatformReplacement(store, permit, evidence, (statement) => {
      reviews++;
      assert.deepEqual(Buffer.from(statement), expected);
      statement.fill(0);
      return true;
    });
    assert.deepEqual(Buffer.from(answer), expected);
    answer.fill(0);
    await assert.rejects(reservePlatformReplacement(store, permit, evidence, deny), mismatch);
    assert.equal(reviews, 3);
  } finally {
    store.close();
  }

  const restarted = openPlatformClaims(path);
  try {
    let reviews = 0;
    const allow = (statement: Uint8Array) => {
      reviews++;
      assert.deepEqual(Buffer.from(statement), expected);
      return true;
    };
    const recover = () => reservePlatformReplacement(restarted, permit, evidence, allow);
    assert.deepEqual(Buffer.from(await recover()), expected);
    assert.equal(reviews, 1);
    now = permit.expiresAt;
    await assert.rejects(recover(), mismatch);
    assert.equal(reviews, 1);
    now = permit.issuedAt + 1;
    restarted.advanceHead(permit.election, trustedHead, {
      size: trustedHead.size + 1,
      root: "77".repeat(32),
    });
    await assert.rejects(recover(), unavailable);
  } finally {
    restarted.close();
  }
  console.log(
    "Verified a witnessed platform replacement, exact registrar consent and restart recovery; refused stale, expired, mismatched and unapproved grants.",
  );
} finally {
  clock.mock.restore();
  rmSync(dir, { recursive: true, force: true });
}
