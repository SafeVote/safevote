/* Reference distributed key ceremony. Each operator keeps its own secret inputs.
   Keep the authenticated public roster fixed throughout the exchange. */
import { constants, privateDecrypt, publicEncrypt, createPublicKey } from "node:crypto";
import { B, W, privateKey, publicKey } from "./shared.ts";
const { Q, P, G, chunks, group, coin, pow, word, point, raw, hex, num, scalar, cipher, member } = W;
const { need, hash, challenge, shareKey, response } = B;
const index = (i) => need([1, 2, 3].includes(i), "invalid-guardian");

export async function contribute(epoch, i) {
  index(i);
  const secrets = [coin(), coin()],
    transport = privateKey(),
    commitments = [];
  for (const [j, x] of secrets.entries()) {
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
    commitments.push([chunks(k), response(c, w, x)]);
  }
  return {
    local: { i, epoch, secrets: secrets.map(scalar), transport },
    announcement: { i, epoch, commitments, transport: publicKey(transport) },
  };
}
function rosterCheck(local, peers) {
  need(
    peers.length === 3 &&
      new Set(peers.map((p) => p.transport)).size === 3 &&
      peers.every((p, j) => p.i === j + 1 && p.epoch === local.epoch) &&
      publicKey(local.transport) === peers[local.i - 1].transport,
    "wrong-guardian-roster",
  );
}
const params = async (key, peers, i, j) => ({
  key,
  oaepHash: "sha256",
  padding: constants.RSA_PKCS1_OAEP_PADDING,
  oaepLabel: await hash("exchange", B.json(peers), word(i), word(j)),
});
export async function distribute(local, peers) {
  rosterCheck(local, peers);
  const [a, b] = local.secrets.map((h) => num(raw(h, 32)));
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
export async function receive(local, peers, inbox) {
  rosterCheck(local, peers);
  const j = local.i;
  need(inbox.length === 3);
  let secret = 0n;
  for (const [i, encrypted] of inbox.entries()) {
    const x = num(
      privateDecrypt(await params(local.transport, peers, i + 1, j), raw(encrypted, 256)),
    );
    const [a, b] = peers[i].commitments.map(([k]) => group(k));
    need(x < Q && pow(G, x) === (a * pow(b, BigInt(j))) % P, "invalid-contribution");
    secret = (secret + x) % Q;
  }
  need(secret !== 0n, "degenerate-share");
  return { id: j, secret: scalar(secret) };
}
export async function release(e, aggregate, guardian) {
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
  const factors = [];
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
