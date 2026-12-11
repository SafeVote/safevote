// Real WebAuthn in Chromium, an ephemeral local hybrid signer, and a
// witnessed test election. The only browser traffic is a local static page.
import assert from "node:assert/strict";
import { hash, randomBytes } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AuthenticationResponseJSON, RegistrationResponseJSON } from "@simplewebauthn/server";
import { createTestAuthorities } from "../remote/format2/authorities.ts";
import { signWithCheckpointPorts } from "../remote/format2/checkpoint.ts";
import { openTestDevice, type TestDevice } from "../remote/format2/device.ts";
import { freshTestProposal } from "../remote/format2/enrollment.ts";
import { beginEnrollment } from "../remote/format2/enrollment-proof.ts";
import { checkRecording, propose, verifyHead } from "../remote/format2/recording.ts";
import { enrollmentScope, provisionTestElection } from "../remote/format2/setup.ts";
import { openApprovalStore } from "../remote/organizer/approval-store.ts";
import { privateAssignment } from "../scripts/dev/assignment.ts";
import { holderDraft } from "../scripts/dev/holder-draft.ts";
import { openPlatformTestDevice, type PlatformPrompt } from "../scripts/dev/holder-platform.ts";
import { openHolderAssignment } from "../scripts/dev/holder-retry.ts";
import { holderVerify } from "../scripts/dev/holder-verify.ts";
import { confirmedTracker } from "../ui/format2-voter/pending.ts";
import { launchChromium } from "./browser.ts";
import { item } from "./helpers.ts";

const registered = (
  key: RegistrationResponseJSON | AuthenticationResponseJSON,
): key is RegistrationResponseJSON => "attestationObject" in key.response;

const dir = mkdtempSync(join(tmpdir(), "sv-voter-platform-"));
const browser = await launchChromium(process.env["CHROMIUM"]);
const local = "http://localhost:8173";
const devices: TestDevice[] = [];
try {
  const page = await browser.newPage();
  await page.route("**/*", (r) =>
    r.request().url() === local + "/"
      ? r.fulfill({ contentType: "text/html", body: "<title>Local test voter</title>" })
      : r.abort(),
  );
  await page.goto(local);
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("WebAuthn.enable");
  const { authenticatorId } = await cdp.send("WebAuthn.addVirtualAuthenticator", {
    options: {
      protocol: "ctap2",
      transport: "internal",
      hasResidentKey: true,
      hasUserVerification: true,
      isUserVerified: true,
      automaticPresenceSimulation: true,
    },
  });
  let behavior: "verify" | "no-uv" | "cancel" | "replay" = "verify";
  let previous: AuthenticationResponseJSON | undefined;
  let attempts = 0;
  let assertionWithoutUV = false,
    browserCancelled = false;
  let localCredential = "";
  const prompt: PlatformPrompt = {
    async register(options) {
      const result = await page.evaluate(async (request) => {
        const key = await navigator.credentials.create({
          publicKey: PublicKeyCredential.parseCreationOptionsFromJSON(request),
        });
        if (!(key instanceof PublicKeyCredential)) throw Error("missing platform credential");
        return key.toJSON();
      }, options);
      assert(registered(result));
      localCredential = hash("sha256", result.id, "base64url");
      return result;
    },
    async unlock(options) {
      attempts++;
      assert.equal(options.userVerification, "required");
      if (behavior === "replay") {
        assert(previous);
        return previous;
      }
      const response = await page.evaluate(
        async ({ options: supplied, behavior: action }) => {
          const request = PublicKeyCredential.parseRequestOptionsFromJSON(supplied);
          // Supply a genuine, correctly signed assertion with the UV bit clear.
          // The relying party must still enforce its own required policy.
          if (action === "no-uv") request.userVerification = "discouraged";
          const abort = new AbortController();
          if (action === "cancel") setTimeout(() => abort.abort(), 25);
          let key;
          try {
            key = await navigator.credentials.get({ publicKey: request, signal: abort.signal });
          } catch (error) {
            if (action === "cancel" && error instanceof DOMException && error.name === "AbortError")
              return null;
            throw error;
          }
          if (!(key instanceof PublicKeyCredential)) throw Error("no assertion");
          return key.toJSON();
        },
        { options, behavior },
      );
      if (response === null) {
        browserCancelled = true;
        throw Error("activation cancelled");
      }
      assert(!registered(response));
      if (behavior === "no-uv") {
        const data = Buffer.from(response.response.authenticatorData, "base64url");
        assert(data.length >= 37 && (data.readUInt8(32) & 0x04) === 0);
        assertionWithoutUV = true;
      }
      previous = response;
      return response;
    },
  };
  const voter = await openPlatformTestDevice(local, prompt);
  devices.push(voter);
  for (let i = 0; i < 3; i++) devices.push(await openTestDevice());
  const authorities = createTestAuthorities(),
    proposal = freshTestProposal();
  const keys = devices.map((d) => d.publicKey);
  const scope = await enrollmentScope(proposal, authorities, keys);
  const approvals = openApprovalStore(join(dir, "approval.sqlite"));
  const registrar = randomBytes(32).toString("base64url");
  async function approveEnrollment() {
    try {
      approvals.stage("trial", registrar, scope);
      // An actual verified local registration has no authority in the roster.
      assert(localCredential && localCredential !== registrar);
      assert.throws(() => approvals.approve("trial", localCredential, scope), /approval-mismatch/);
      const claim = (s: typeof scope, c: Uint8Array) =>
        approvals.claimEnrollment("trial", registrar, s, c);
      await assert.rejects(beginEnrollment(scope, keys, claim), /enrollment-unavailable/);
      assert.equal(attempts, 0);
      approvals.approve("trial", registrar, scope);
      return await beginEnrollment(scope, keys, claim);
    } finally {
      approvals.close();
    }
  }
  const round = await approveEnrollment();
  const proofs = await Promise.all(devices.map((d, i) => d.enroll(scope, item(round.messages, i))));
  const { pins, history, primary, second, checkpointKeys } = await provisionTestElection(
    await round.complete(proofs),
    authorities,
    proposal,
  );
  await voter.bind(scope.code, primary.handle);
  async function assignment(account: typeof primary, folder: string) {
    const bytes = privateAssignment(pins, account.handle, { ...account, history });
    const code = hash("sha256", bytes),
      file = new File([Uint8Array.from(bytes)], "assignment.json");
    return { file, code, assignment: await openHolderAssignment(file, code, folder, true) };
  }
  const first = await assignment(primary, dir),
    otherDir = mkdtempSync(join(dir, "other-"));
  const other = await assignment(second, otherDir);
  other.assignment.retry.close();
  const draft = holderDraft(readFileSync("build/wasm/draft.wasm"));
  const denied = /device-unlock-refused/;
  await assert.rejects(
    draft.prepare(other.assignment.input, "yes", (message) => voter.sign(message)),
    /Invalid test signing input/,
  );
  let completedRequest: Buffer | undefined;
  const packet = await draft.prepare(first.assignment.input, "yes", async (message) => {
    behavior = "replay";
    await assert.rejects(voter.sign(message), denied);
    behavior = "no-uv";
    await cdp.send("WebAuthn.setUserVerified", { authenticatorId, isUserVerified: false });
    await assert.rejects(voter.sign(message), denied);
    await cdp.send("WebAuthn.setUserVerified", { authenticatorId, isUserVerified: true });
    assert(assertionWithoutUV);
    behavior = "verify";
    completedRequest = Buffer.from(message);
    return voter.sign(message);
  });
  const head = await verifyHead(pins, history);
  await first.assignment.retry.save({ ...packet, head });
  assert(completedRequest);
  behavior = "cancel";
  await cdp.send("WebAuthn.setAutomaticPresenceSimulation", { authenticatorId, enabled: false });
  await assert.rejects(voter.sign(completedRequest), denied);
  assert(browserCancelled, "the browser cancelled the live WebAuthn request");
  completedRequest.fill(0);
  const unchanged = await first.assignment.retry.read();
  assert(unchanged && Buffer.from(unchanged.submission).equals(Buffer.from(packet.submission)));
  first.assignment.retry.close();
  const ballot = Buffer.from(packet.submission);
  const candidate = await propose(pins, history, ballot);
  const signedAt = checkpointKeys.now();
  const note = await signWithCheckpointPorts({
    mode: "test",
    text: candidate.checkpoint,
    origin: checkpointKeys.origin,
    intake: { signer: checkpointKeys.intake, signedAt },
    witnesses: [{ name: checkpointKeys.name, signer: checkpointKeys.witness, signedAt }],
  });
  const recorded = await checkRecording(pins, history, ballot, Buffer.from(note));
  await voter.close();
  await browser.close();
  const priorAttempts = attempts;
  const recovered = await openHolderAssignment(first.file, first.code, dir, false);
  try {
    const saved = await recovered.retry.read();
    assert(saved && Buffer.from(saved.submission).equals(ballot));
    const verifier = holderVerify(readFileSync("build/wasm/format2.wasm"));
    const receipt = await verifier.checkPending(
      { ...recovered.input, evidence: recorded.history },
      saved,
      { source: "history", revision: 1 },
    );
    assert.equal(confirmedTracker(saved, receipt), Buffer.from(packet.tracker).toString("hex"));
    assert.equal(receipt.status, "exact");
    assert.equal(receipt.resolution, "seen");
    assert.equal(receipt.revision, 1);
    assert.equal(receipt.position, head.size);
    assert.equal(receipt.root, recorded.root);
    assert.equal(attempts, priorAttempts);
  } finally {
    recovered.retry.close();
  }
  console.log(
    "Verified platform activation, denied and cancelled signing, assignment binding and keyless receipt recovery.",
  );
} finally {
  await Promise.all(devices.map((d) => d.close()));
  await browser.close();
  rmSync(dir, { recursive: true, force: true });
}
