// Synthetic operator responses. Source signing never runs in the browser or the verifier.
import { createHash, randomBytes } from "node:crypto";
import { fixtureKey } from "./sig/composite.ts";
import { witnessQuorumsFixture } from "./witness-quorums-fixture.ts";

export function word(value: number, width = 8): Buffer {
  const data = Buffer.alloc(width);
  if (width === 4) data.writeUInt32BE(value);
  else data.writeBigUInt64BE(BigInt(value));
  return data;
}
export const digest = (bytes: Uint8Array): Buffer => createHash("sha256").update(bytes).digest();
export function clockPolicy(amended = false, now = 1800000022, age = 10, skew = 1): Buffer {
  return Buffer.concat([
    Buffer.from("SVR1"),
    Buffer.of(Number(amended)),
    word(now),
    word(age),
    word(skew),
  ]);
}
export function frameReview(a: Buffer, b: Buffer): Buffer {
  return Buffer.concat([word(a.length, 4), a, b]);
}

interface Sample {
  pin: string;
  election: string;
  valid: Buffer;
}
interface SourceDelivery {
  key: {
    pk: Uint8Array;
    sign(message: Uint8Array, context: Uint8Array): { sig: Uint8Array };
  };
  challenge: Uint8Array;
  pin: string;
  election: string;
  amended: boolean;
  issued: number;
  packet: Uint8Array;
}

/** Sign one test-mode SVS1 delivery for the observer's supplied challenge and pins. */
export function sourceDelivery({
  key,
  challenge,
  pin,
  election,
  amended,
  issued,
  packet,
}: SourceDelivery): {
  request: Buffer;
  reply: Buffer;
} {
  const when = word(issued);
  const message = Buffer.concat([
    Buffer.from("sv2/source/v1\0"),
    Buffer.of(0, Number(amended)),
    Buffer.from(pin, "hex"),
    Buffer.from(election, "hex"),
    digest(key.pk),
    challenge,
    when,
    word(packet.length, 4),
    digest(packet),
  ]);
  const { sig } = key.sign(message, Buffer.from("sv2/mldsa65-p384/source"));
  return {
    request: Buffer.concat([key.pk, challenge]),
    reply: Buffer.concat([Buffer.from("SVS1"), when, sig, packet]),
  };
}
export function signedReview(
  f: Sample,
  amended: boolean,
  second: Buffer,
  issued = 1800000022,
): {
  pin: string;
  election: string;
  policy: Buffer;
  left: Buffer;
  right: Buffer;
} {
  const receiving = (packet: Buffer) =>
    sourceDelivery({
      key: fixtureKey(),
      challenge: randomBytes(32),
      pin: f.pin,
      election: f.election,
      amended,
      issued,
      packet,
    });
  const a = receiving(f.valid),
    b = receiving(second);
  return {
    pin: f.pin,
    election: f.election,
    policy: Buffer.concat([clockPolicy(amended), a.request, b.request]),
    left: a.reply,
    right: b.reply,
  };
}
export function reviewFixture(): ReturnType<typeof signedReview> {
  const f = witnessQuorumsFixture();
  return signedReview(f, false, f.renewed);
}
