// The same virtual user-verifying authenticator drives both hosted journeys.
import type { Page } from "playwright-core";

export async function virtualPasskey(page: Page, prf = true): Promise<void> {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("WebAuthn.enable");
  await cdp.send("WebAuthn.addVirtualAuthenticator", {
    options: {
      protocol: "ctap2",
      ctap2Version: "ctap2_1",
      transport: "internal",
      hasResidentKey: true,
      hasUserVerification: true,
      isUserVerified: true,
      automaticPresenceSimulation: true,
      hasPrf: prf,
    },
  });
}

// Playwright installs navigator.credentials and a real virtual authenticator.
// Some WebKit ports omit the WebAuthn JSON helpers. This adapter handles only
// the binary fields in our registration fixture. The virtual credential must
// supply its own JSON response, which the organizer service verifies normally.
export async function installRegistrationJSON(page: Page): Promise<void> {
  await page.evaluate(() => {
    class TestRegistration {
      static bytes(value: string) {
        const base64 = value.replaceAll("-", "+").replaceAll("_", "/");
        return Uint8Array.from(atob(base64), (char) => char.charCodeAt(0));
      }
      static parseCreationOptionsFromJSON(options: PublicKeyCredentialCreationOptionsJSON) {
        return {
          ...options,
          challenge: this.bytes(options.challenge),
          user: { ...options.user, id: this.bytes(options.user.id) },
          excludeCredentials: (options.excludeCredentials ?? []).map((entry) => ({
            type: entry.type,
            transports: entry.transports,
            id: this.bytes(entry.id),
          })),
        };
      }
      static parseRequestOptionsFromJSON(): never {
        throw Error("Unexpected authentication in registration fixture");
      }
      toJSON(): never {
        throw Error("Expected Playwright to serialize the virtual credential");
      }
    }
    Object.defineProperty(globalThis, "PublicKeyCredential", {
      configurable: true,
      value: TestRegistration,
    });
  });
}
