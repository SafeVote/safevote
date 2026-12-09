/* Reference distributed key ceremony. Each operator keeps its own secret inputs.
   Keep the authenticated public roster fixed throughout the exchange. */
import { constants, privateDecrypt, publicEncrypt, createPublicKey } from "node:crypto";
import { B, W, privateKey, publicKey } from "./shared.ts";
import type { Aggregate, Election, FactorWire, KnowledgeWire, Need, Share } from "./shared.ts";
const { Q, P, G, chunks, group, coin, pow, word, point, raw, num, scalar, cipher, member } = W;
const { hash, challenge, shareKey, response } = B;
const need: Need = B.need;

/** A guardian's two public polynomial coefficients, each with a proof of knowledge. */
export type Commitments = [constant: KnowledgeWire, slope: KnowledgeWire];
/** What one guardian keeps private between the ceremony rounds. */
export interface GuardianLocal {
  i: number;
  epoch: string;
  secrets: [constant: string, slope: string];
  /** PEM private key that peers encrypt this guardian's contributions to. */
  transport: string;
}
/** What one guardian publishes to the roster. */
export interface GuardianAnnouncement {
  i: number;
  epoch: string;
  commitments: Commitments;
  /** Hex modulus of the transport key. */
  transport: string;
}
/** A guardian's final share of the election secret. */
export interface GuardianKey {
  id: number;
  secret: string;
}

const index = (i: number): void => need([1, 2, 3].includes(i), "invalid-guardian");

export async function contribute(
  epoch: string,
  i: number,
): Promise<{ local: GuardianLocal; announcement: GuardianAnnouncement }> {
  index(i);
  const constant = coin(),
    slope = coin(),
    transport = privateKey();
  const commitment = async (j: number, x: bigint): Promise<KnowledgeWire> => {
    const k = pow(G, x),
      w = coin();
    const c = await challenge(
      "knowledge",
      raw(epoch, 32),
      word(i),
      word(j),
      point(k),
      point(pow(G, w)),
    );
    return [chunks(k), response(c, w, x)];
  };
  const commitments: Commitments = [await commitment(0, constant), await commitment(1, slope)];
  return {
    local: { i, epoch, secrets: [scalar(constant), scalar(slope)], transport },
    announcement: { i, epoch, commitments, transport: publicKey(transport) },
  };
}
function rosterCheck(local: GuardianLocal, peers: readonly GuardianAnnouncement[]): void {
  need(
    peers.length === 3 &&
      new Set(peers.map((p) => p.transport)).size === 3 &&
      peers.every((p, j) => p.i === j + 1 && p.epoch === local.epoch) &&
      publicKey(local.transport) === peers[local.i - 1]?.transport,
    "wrong-guardian-roster",
  );
}
const params = async <Key>(
  key: Key,
  peers: readonly GuardianAnnouncement[],
  i: number,
  j: number,
) => ({
  key,
  oaepHash: "sha256",
  padding: constants.RSA_PKCS1_OAEP_PADDING,
  oaepLabel: await hash("exchange", B.json(peers), word(i), word(j)),
});
export async function distribute(
  local: GuardianLocal,
  peers: readonly GuardianAnnouncement[],
): Promise<string[]> {
  rosterCheck(local, peers);
  const a = num(raw(local.secrets[0], 32)),
    b = num(raw(local.secrets[1], 32));
  return Promise.all(
    peers.map(async ({ i: j, transport }) => {
      const key = createPublicKey({
        format: "jwk",
        key: { kty: "RSA", e: "AQAB", n: Buffer.from(transport, "hex").toString("base64url") },
      });
      return publicEncrypt(
        await params(key, peers, local.i, j),
        raw(scalar((a + b * BigInt(j)) % Q), 32),
      ).toString("hex");
    }),
  );
}
export async function receive(
  local: GuardianLocal,
  peers: readonly GuardianAnnouncement[],
  inbox: readonly string[],
): Promise<GuardianKey> {
  rosterCheck(local, peers);
  const j = local.i;
  need(inbox.length === 3);
  let secret = 0n;
  for (const [i, peer] of peers.entries()) {
    const x = num(
      privateDecrypt(await params(local.transport, peers, i + 1, j), raw(inbox[i], 256)),
    );
    const a = group(peer.commitments[0][0]),
      b = group(peer.commitments[1][0]);
    need(x < Q && pow(G, x) === (a * pow(b, BigInt(j))) % P, "invalid-contribution");
    secret = (secret + x) % Q;
  }
  need(secret !== 0n, "degenerate-share");
  return { id: j, secret: scalar(secret) };
}
export async function release(
  e: Election,
  aggregate: Aggregate,
  guardian: GuardianKey,
): Promise<Share> {
  const i = guardian.id,
    x = num(raw(guardian.secret, 32)),
    key = shareKey(e, i);
  index(i);
  need(
    aggregate.electionPin === e.pin &&
      aggregate.check === "witnessed-aggregate" &&
      aggregate.aggregate.length === e.width &&
      x > 0n &&
      x < Q &&
      pow(G, x) === key,
    "wrong-guardian-key",
  );
  const factors: FactorWire[] = [];
  for (const [j, ct] of aggregate.aggregate.entries()) {
    const [a, b] = cipher(ct),
      w = coin(),
      d = pow(a, x);
    need(member(a) && member(b));
    const c = await challenge(
      "share",
      raw(aggregate.close, 32),
      word(i),
      word(j),
      point(key),
      point(a),
      point(b),
      point(d),
      point(pow(G, w)),
      point(pow(a, w)),
    );
    factors.push([chunks(d), response(c, w, x)]);
  }
  return [String(i), factors];
}
