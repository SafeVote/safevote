// Negative controls for the organizer's private authorization and signing boundary.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { verifyHead } from "../remote/format2/recording.ts";
import { bindLifecycle, bindPlatformLifecycle } from "../remote/organizer/lifecycle.ts";
import { openPlatformClaims } from "../remote/organizer/platform-claim.ts";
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
const db = openPlatformClaims(join(dir, "claims.sqlite"), true);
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
  console.log(
    "Organizer review spent no claim. Stale and changed approvals stopped before signing; Lean refused a damaged signed amendment before release.",
  );
} finally {
  db.close();
  rmSync(dir, { recursive: true, force: true });
}
