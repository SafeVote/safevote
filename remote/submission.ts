// The two intakes authenticate the same immutable snapshot before any lookup.
// The snapshot, tracker, proof check and stored bytes must describe one return.
import { B, W, type Election, type Need } from "./shared.ts";

export const envelopeLimit = 1048576;
const need: Need = B.need;

interface Authenticated {
  bytes: string;
  body: unknown;
  sig: string;
  voter: string;
  revision: number;
  id: string;
}

export async function authenticateReturn(
  election: Election | (() => Promise<Election>),
  packet: unknown,
): Promise<Authenticated> {
  const bytes = JSON.stringify(packet);
  need(typeof bytes === "string", "invalid-wire");
  need(Buffer.byteLength(bytes) <= envelopeLimit, "request-limit");
  const parsed: unknown = JSON.parse(bytes);
  const [body, sig] = W.arr(parsed, 2);
  const [voter, rev] = W.arr(body, 3);
  need(typeof voter === "string" && /^[a-f0-9]{512}$/.test(voter), "unknown-key");
  const revision = B.number(rev);
  need(typeof sig === "string" && sig.length === 512, "invalid-envelope");
  const context = typeof election === "function" ? await election() : election;
  const id = W.hex(await B.tracker(context, body));
  need(await W.signed(voter, W.raw(id, 32), sig), "invalid-voter-signature");
  return { bytes, body, sig, voter, revision, id };
}
