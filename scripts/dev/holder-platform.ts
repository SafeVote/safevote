// Local test host only. The platform credential activates a separate hybrid
// signing child. It does not appear in the voter roll or the signed ballot.
import { randomBytes } from "node:crypto";
import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
  type AuthenticationResponseJSON,
  type RegistrationResponseJSON,
  type PublicKeyCredentialCreationOptionsJSON,
  type PublicKeyCredentialRequestOptionsJSON,
} from "@simplewebauthn/server";
import { openTestDevice, type TestDevice } from "../../remote/format2/device.ts";

export interface PlatformPrompt {
  register(options: PublicKeyCredentialCreationOptionsJSON): Promise<RegistrationResponseJSON>;
  unlock(options: PublicKeyCredentialRequestOptionsJSON): Promise<AuthenticationResponseJSON>;
}
const refused = () => Error("device-unlock-refused");

// Caller owns a trusted loopback browser page. Both credential handles are
// ephemeral in this rehearsal. The passkey prompt receives only WebAuthn options.
export async function openPlatformTestDevice(
  origin: string,
  prompt: PlatformPrompt,
): Promise<TestDevice> {
  const url = new URL(origin);
  if (
    origin !== url.origin ||
    !["http:", "https:"].includes(url.protocol) ||
    url.hostname !== "localhost"
  )
    throw refused();
  const rpID = url.hostname;
  const registration = await generateRegistrationOptions({
    rpName: "SafeVote local test device",
    rpID,
    userID: randomBytes(32),
    userName: "Local test voter",
    attestationType: "none",
    authenticatorSelection: { authenticatorAttachment: "platform", userVerification: "required" },
  });
  const expectedChallenge = registration.challenge;
  const enrollment = await verifyRegistrationResponse({
    response: await prompt.register(registration),
    expectedChallenge,
    expectedOrigin: origin,
    expectedRPID: rpID,
    requireUserVerification: true,
  });
  if (!enrollment.verified) throw refused();
  const credential = enrollment.registrationInfo.credential;
  const device = await openTestDevice();
  let busy = false,
    closed = false;
  async function activate<T>(operation: () => Promise<T>) {
    if (closed || busy) throw refused();
    busy = true;
    try {
      const options = await generateAuthenticationOptions({
        rpID,
        userVerification: "required",
        allowCredentials: [{ id: credential.id, transports: ["internal"] }],
      });
      const challenge = options.challenge;
      try {
        const response = structuredClone(await prompt.unlock(options));
        if (response.id !== credential.id) throw refused();
        const result = await verifyAuthenticationResponse({
          response,
          expectedChallenge: challenge,
          expectedOrigin: origin,
          expectedRPID: rpID,
          credential,
          requireUserVerification: true,
        });
        if (!result.verified || !result.authenticationInfo.userVerified || closed) throw refused();
        credential.counter = result.authenticationInfo.newCounter;
      } catch {
        throw refused();
      }
      return await operation();
    } finally {
      busy = false;
    }
  }
  return Object.freeze({
    get publicKey() {
      return device.publicKey;
    },
    enroll(scope, message) {
      if (!(message instanceof Uint8Array) || !message.length || message.length > 8500)
        throw refused();
      const pins = { ...scope };
      const copy = Buffer.from(message);
      return activate(() => device.enroll(pins, copy));
    },
    bind: (code, handle) => device.bind(code, handle),
    sign(message) {
      if (!(message instanceof Uint8Array) || !message.length || message.length > 1048576)
        throw refused();
      const copy = Buffer.from(message);
      return activate(() => device.sign(copy));
    },
    close() {
      closed = true;
      return device.close();
    },
  } satisfies TestDevice);
}
