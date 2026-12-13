// Browser transport for the device-bound test profile. Lean checks the
// RP, tracker, flags and signature over the authenticator's original bytes.
const rp = "vote.example.test";

function byteStringHeader(size: number): Uint8Array {
  if (size < 24) return Uint8Array.of(0x40 + size);
  if (size < 256) return Uint8Array.of(0x58, size);
  return Uint8Array.of(0x59, size >> 8, size & 255);
}

function assertionPacket(response: AuthenticatorAssertionResponse): Uint8Array {
  const { authenticatorData, clientDataJSON, signature } = response;
  if (
    authenticatorData.byteLength !== 37 ||
    !clientDataJSON.byteLength ||
    clientDataJSON.byteLength > 4096 ||
    !signature.byteLength ||
    signature.byteLength > 72
  )
    throw Error("invalid-passkey-assertion");
  const fields = [authenticatorData, clientDataJSON, signature].flatMap((field) => [
    byteStringHeader(field.byteLength),
    new Uint8Array(field),
  ]);
  const packet = new Uint8Array(1 + fields.reduce((size, field) => size + field.byteLength, 0));
  packet[0] = 0x83;
  let offset = 1;
  for (const field of fields) {
    packet.set(field, offset);
    offset += field.length;
  }
  return packet;
}

export async function signVotingPasskey(
  rawId: Uint8Array,
  tracker: Uint8Array,
  signal: AbortSignal,
): Promise<Uint8Array> {
  signal.throwIfAborted();
  if (
    window.top !== window ||
    window.origin !== "https://" + rp ||
    window.location.origin !== window.origin ||
    !window.isSecureContext ||
    !rawId.length ||
    rawId.length > 1023 ||
    tracker.length !== 32
  )
    throw Error("invalid-passkey-request");
  const id = new Uint8Array(rawId);
  const credential = await navigator.credentials.get({
    signal,
    publicKey: {
      rpId: rp,
      challenge: new Uint8Array(tracker),
      userVerification: "required",
      allowCredentials: [{ type: "public-key", id }],
    },
  });
  signal.throwIfAborted();
  if (
    !(credential instanceof PublicKeyCredential) ||
    credential.type !== "public-key" ||
    !(credential.response instanceof AuthenticatorAssertionResponse) ||
    credential.rawId.byteLength !== id.length ||
    !new Uint8Array(credential.rawId).every((byte, i) => byte === id[i])
  )
    throw Error("invalid-passkey-assertion");
  return assertionPacket(credential.response);
}
