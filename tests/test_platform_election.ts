// One fresh Chromium credential, two preassigned organizer roles, one signed record.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { voterAssets } from "../scripts/dev/voter-assets.ts";
import { verifyHead } from "../remote/format2/recording.ts";
import { electionService } from "../remote/format2/service.ts";
import { openRecordingStore } from "../remote/format2/store.ts";
import { startVoterServer } from "../remote/format2/voter-server.ts";
import { bindPlatformLifecycle } from "../remote/organizer/lifecycle.ts";
import { openPlatformClaims } from "../remote/organizer/platform-claim.ts";
import { openPlatformAuthenticator } from "./platform-authenticator.ts";
import { postOperation as post, startPlatformManagement } from "./platform-management.ts";
import { confirmPlatformPage } from "./platform-operation-page.ts";
import { checkPlatformReceiptPage } from "./platform-receipt-page.ts";
import { startPlatformSession } from "./platform-session.ts";
import { checkPlatformTally } from "./platform-tally.ts";

const voterPage = process.argv[2] === "--voter-page";
assert.equal(process.argv.length, voterPage ? 3 : 2);
const dir = mkdtempSync(join(tmpdir(), "sv-platform-election-"));
const close: (() => void | Promise<void>)[] = [];
try {
  const device = await openPlatformAuthenticator();
  close.push(() => device.close());
  const session = await startPlatformSession(device.pk);
  close.push(() => session.close());
  const pins = { definition: session.pin.toString("hex"), election: session.code.toString("hex") };
  const initial = await verifyHead(pins, session.history);
  assert.equal(initial.size, 7);
  const enrollment = await device.assert(session.challenge);
  const claims = openPlatformClaims(join(dir, "claims.sqlite"), true);
  close.push(() => claims.close());
  claims.advanceHead(pins.election, null, initial);
  const store = await openRecordingStore(join(dir, "poll.sqlite"), pins, session.history);
  close.push(() => store.close());
  let witnesses = 0;
  const service = electionService(store, (input) => {
    witnesses++;
    return Promise.resolve(session.operators.witness(input));
  });
  const voter = await startVoterServer({
    pins,
    voter: service.voter,
    ...(voterPage && { assets: voterAssets() }),
  });
  close.push(() => voter.close());
  const head = () => post(voter.origin + "/api/head", pins, 200);
  const opening = { ...initial, history: session.history.toString("base64") };
  assert.deepEqual(await head(), opening);

  const registrarRef = Buffer.alloc(32, 1).toString("base64url"),
    operatorRef = Buffer.alloc(32, 2).toString("base64url");
  const issuer = "https://office.example.test";
  const issuedAt = Date.now();
  const permit = {
    ...pins,
    head: initial,
    issuedAt,
    expiresAt: issuedAt + 240_000,
    handle: session.handle.toString("hex"),
    oldId: session.oldId.toString("hex"),
    newId: session.newId.toString("hex"),
    approved: session.approved.toString("hex"),
    nonce: session.nonce.toString("hex"),
  };
  const evidence = {
    history: session.history,
    policy: session.policy,
    credential: session.credential,
    assertion: enrollment,
  };
  const labels = { title: session.title, question: session.question };
  let signings = 0;
  const resolve = await bindPlatformLifecycle(
    {
      issuer,
      pins,
      ...labels,
      head: service.voter.head,
      registrar: { reference: registrarRef, replace: service.registrar.replace },
      operator: {
        reference: operatorRef,
        finish: (expected) => service.operator.finish(expected, session.operators, "rehearsal"),
      },
    },
    {
      claims,
      permit,
      evidence,
      statement: session.statement,
      sign: (statement) => {
        assert.deepEqual(statement, session.statement);
        signings++;
        return session.signAmendment(statement);
      },
    },
  );
  const roles = await startPlatformManagement(resolve, issuer, registrarRef, operatorRef);
  close.push(() => roles.close());
  const review = await roles.registrar.operation();
  assert(review);
  assert.deepEqual(review, {
    ...pins,
    ...labels,
    head: initial,
    action: "replace",
    effect: "keep-earlier",
    target: permit.handle,
    replacement: permit.newId,
  });
  const match = (effect: string) => '"' + permit.handle + "." + permit.newId + "." + effect + '"';
  const replacement = { ...pins, head: initial };
  assert.deepEqual(await post(roles.registrar.url, replacement, 409, match("void-earlier")), {
    error: "stale-review",
  });
  assert.deepEqual([signings, witnesses], [0, 0]);
  assert.deepEqual(await head(), opening);

  const updated = await confirmPlatformPage(roles.registrar.url, registrarRef, review);
  const enrolled = await verifyHead(pins, updated);
  assert.equal(enrolled.size, 8);
  const change = { history: updated.toString("base64") };
  assert.deepEqual(
    await post(roles.registrar.url, replacement, 200, match("keep-earlier")),
    change,
  );
  assert.deepEqual([signings, witnesses], [1, 1]);
  assert.deepEqual(await head(), { ...enrolled, ...change });
  let tracker = session.tracker;
  let receipt: Buffer | undefined;
  let admitted: Awaited<ReturnType<typeof verifyHead>>;
  if (voterPage) {
    const { castPlatformOnPage } = await import("./platform-voter-page.ts");
    ({ tracker, receipt } = await castPlatformOnPage(device, session, voter.origin, updated));
    const current = await service.voter.head();
    admitted = await verifyHead(pins, current.history);
    assert.deepEqual(await head(), { ...admitted, history: current.history.toString("base64") });
    assert.equal(admitted.size, 9);
  } else {
    const { good, bad } = await session.submissions(
      await device.assert(session.tracker),
      await device.assert(Buffer.alloc(32)),
    );
    const submit = (packet: Buffer, status: number) =>
      post(
        voter.origin + "/api/cast",
        { ...pins, head: enrolled, submission: packet.toString("base64") },
        status,
      );
    assert.deepEqual(await submit(bad, 422), { error: "cast-rejected" });
    assert.deepEqual(await head(), { ...enrolled, ...change });
    assert.equal(witnesses, 1);
    const accepted = await submit(good, 200);
    assert(typeof accepted["history"] === "string");
    admitted = await verifyHead(pins, Buffer.from(accepted["history"], "base64"));
    assert.equal(admitted.size, 9);
    assert.deepEqual(await submit(good, 200), accepted);
    assert.deepEqual(await head(), { ...admitted, ...accepted });
  }
  assert.equal(witnesses, 2);

  const finish = await roles.operator.operation();
  assert(finish);
  assert.deepEqual(finish, {
    ...pins,
    ...labels,
    head: admitted,
    action: "finish",
    effect: null,
    target: null,
    replacement: null,
  });
  assert.deepEqual(await post(roles.operator.url, { ...pins, head: enrolled }, 409), {
    error: "stale-head",
  });
  const tally = await confirmPlatformPage(roles.operator.url, operatorRef, finish);
  assert.deepEqual(await post(roles.operator.url, { ...pins, head: admitted }, 200), {
    tally: tally.toString("base64"),
    counted: 1,
    totals: [1, 0],
  });
  const root = await checkPlatformTally(session.pin, session.code, tracker, tally, admitted);
  await checkPlatformReceiptPage(pins, tracker.toString("hex"), tally, root, receipt);
  console.log(
    "Chromium credential approved, cast once and counted. Native and offline checks agree on the signed result.",
  );
} finally {
  try {
    for (const stop of close.toReversed()) await stop();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
