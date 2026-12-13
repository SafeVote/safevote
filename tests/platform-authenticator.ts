import assert from "node:assert/strict";
import type { Page } from "playwright-core";
import { launchChromium } from "./browser.ts";
import { encode } from "./reference/cbor.ts";

export const platformRp = "vote.example.test";
interface TestCredential {
  id: number[];
  pk: number[];
}
export interface PlatformAuthenticator {
  page: Page;
  id: number[];
  assertions(id: number[]): number;
  automaticPresence(enabled: boolean): Promise<void>;
  pk: number[];
  assert: (challenge: Buffer) => Promise<Buffer>;
  fields: (
    challenge: number[],
    uv?: UserVerificationRequirement,
    id?: number[],
  ) => Promise<number[][]>;
  register(): Promise<TestCredential>;
  foreignOrigin(foreign: boolean): Promise<void>;
  userVerified(verified: boolean): Promise<void>;
  close: () => Promise<void>;
}

/** Each call starts a disposable, device-bound ES256 test credential in Chromium. */
export async function openPlatformAuthenticator(): Promise<PlatformAuthenticator> {
  const rp = platformRp;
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
    const assertions = new Map<string, number>();
    cdp.on("WebAuthn.credentialAsserted", ({ credential }) => {
      const id = credential.credentialId;
      assertions.set(id, (assertions.get(id) ?? 0) + 1);
    });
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
          return [
            c.response.authenticatorData,
            c.response.clientDataJSON,
            c.response.signature,
          ].map((b) => Array.from(new Uint8Array(b)));
        },
        { rp, id, challenge, uv },
      );
    return {
      page,
      id: credential.id,
      assertions: (id) => assertions.get(Buffer.from(id).toString("base64")) ?? 0,
      async automaticPresence(enabled) {
        await cdp.send("WebAuthn.setAutomaticPresenceSimulation", { authenticatorId, enabled });
      },
      pk: credential.pk,
      async assert(challenge) {
        const values = await get([...challenge]);
        const result = encode(
          { depth: 4, size: 4213 },
          values.map((bytes) => Buffer.from(bytes)),
        );
        assert(result.ok);
        return Buffer.from(result.bytes);
      },
      fields: get,
      register,
      async foreignOrigin(foreign) {
        await page.goto("https://" + (foreign ? "other." : "") + rp);
      },
      async userVerified(verified) {
        await cdp.send("WebAuthn.setUserVerified", { authenticatorId, isUserVerified: verified });
      },
      close: () => browser.close(),
    };
  } catch (error) {
    await browser.close();
    throw error;
  }
}
