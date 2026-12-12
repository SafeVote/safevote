// Output only the public fields for the isolated Lean assertion test.
import assert from "node:assert/strict";
import { launchChromium } from "./browser.ts";
import { draftFixture } from "./draft-fixture.ts";

const rp = "vote.example.test";
const browser = await launchChromium(process.env["CHROMIUM"]);
try {
  const page = await browser.newPage();
  await page.route("**/*", (r) =>
    r.fulfill({ contentType: "text/html", body: "<title>Test voter</title>" }),
  );
  await page.goto("https://" + rp);
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("WebAuthn.enable");
  const { authenticatorId } = await cdp.send("WebAuthn.addVirtualAuthenticator", {
    options: {
      protocol: "ctap2",
      transport: "internal",
      hasUserVerification: true,
      isUserVerified: true,
      automaticPresenceSimulation: true,
    },
  });
  const tracker = [...draftFixture().review.subarray(4, 36)];
  const register = () =>
    page.evaluate(async (rpId) => {
      const challenge = crypto.getRandomValues(new Uint8Array(32));
      const c = await navigator.credentials.create({
        publicKey: {
          rp: { id: rpId, name: "Test election" },
          challenge,
          user: { id: new Uint8Array([1]), name: "test", displayName: "Test voter" },
          pubKeyCredParams: [{ type: "public-key", alg: -7 }],
          authenticatorSelection: { userVerification: "required" },
          attestation: "none",
        },
      });
      if (
        !(c instanceof PublicKeyCredential) ||
        !(c.response instanceof AuthenticatorAttestationResponse) ||
        c.response.getPublicKeyAlgorithm() !== -7
      )
        throw Error("expected ES256 registration");
      const flags = new DataView(c.response.getAuthenticatorData()).getUint8(32);
      if (flags !== 0x45) throw Error("expected device-bound UP+UV registration");
      const spki = c.response.getPublicKey();
      if (!spki) throw Error("missing SPKI");
      const key = await crypto.subtle.importKey(
        "spki",
        spki,
        { name: "ECDSA", namedCurve: "P-256" },
        true,
        ["verify"],
      );
      return {
        id: [...new Uint8Array(c.rawId)],
        pk: [...new Uint8Array(await crypto.subtle.exportKey("raw", key))],
      };
    }, rp);
  const credential = await register();
  const get = (
    challenge: number[],
    uv: UserVerificationRequirement = "required",
    id = credential.id,
  ) =>
    page.evaluate(
      async (input) => {
        const c = await navigator.credentials.get({
          publicKey: {
            rpId: input.rp,
            challenge: new Uint8Array(input.challenge),
            userVerification: input.uv,
            allowCredentials: [{ type: "public-key", id: new Uint8Array(input.id) }],
          },
        });
        if (
          !(c instanceof PublicKeyCredential) ||
          !(c.response instanceof AuthenticatorAssertionResponse)
        )
          throw Error("missing assertion");
        return [c.response.authenticatorData, c.response.clientDataJSON, c.response.signature].map(
          (b) => Array.from(new Uint8Array(b)),
        );
      },
      { rp, id, challenge, uv },
    );
  if (process.argv[2] === "--witnessed" && process.argv.length === 3) {
    const { witnessedVectors } = await import("./webauthn-witnessed-vectors.ts");
    await witnessedVectors(credential.pk, get);
  } else if (process.argv[2] === "--enrollment" && process.argv.length === 3) {
    const { enrollmentVectors } = await import("./webauthn-enrollment-vectors.ts");
    await enrollmentVectors(rp, credential.pk, get);
  } else {
    assert.equal(process.argv.length, 2);
    const good = await get(tracker);
    const other = await get([...new Uint8Array(32)]);
    await page.goto("https://other." + rp);
    const foreign = await get(tracker);
    await page.goto("https://" + rp);
    const second = await register();
    const secondSig = await get(tracker, "required", second.id);
    await cdp.send("WebAuthn.setUserVerified", { authenticatorId, isUserVerified: false });
    const noUV = await get(tracker, "discouraged");
    assert.equal(noUV[0]?.[32], 1);
    assert.equal(credential.pk.length, 65);
    for (const bytes of [
      tracker,
      credential.pk,
      ...good,
      ...other,
      ...foreign,
      ...noUV,
      second.pk,
      ...secondSig,
    ])
      console.log(Buffer.from(bytes).toString("base64"));
  }
} finally {
  await browser.close();
}
