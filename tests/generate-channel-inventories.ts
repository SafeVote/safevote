// Independent books kept by four synthetic custodians. The key seeds are public fixture data.
// Regenerate with node tests/generate-channel-inventories.ts > tests/fixtures/channel-inventories.txt.
import { createHash, createPrivateKey, createPublicKey, sign } from "node:crypto";
import { readFileSync } from "node:fs";
import { encode, type Value } from "./reference/cbor.ts";
import { G, pow } from "./reference/group.ts";

const readPin = (name: string) =>
  readFileSync(new URL(`../examples/sv2/rehearsal/${name}.txt`, import.meta.url), "utf8").trim();
const definition = readPin("definition");
const election = readPin("election");
const root = Buffer.from("979643109c7f0609ae1f42773251e18b958e312eb648b22c642ac8ddbd082365", "hex");
const person = "4d2".padStart(64, "0");
const remoteWinner = "f1c02b157f54a1550a895abc6fbf9eb2b0539a3c2904ec903e13645356cbe42e";
const channels = ["remote", "mail", "in-person", "backup", "provisional"] as const;
type Channel = (typeof channels)[number];
const point = (n: bigint) => Buffer.from(n.toString(16).padStart(1024, "0"), "hex");
const book = (channel: Channel, serial: number): Value => {
  const id = `${channel}-${serial}`;
  // Distinct, known group elements make a wrong winner change the product.
  const mark = pow(G, BigInt(channels.indexOf(channel) * 2 + serial));
  return [
    election,
    id,
    person,
    "ward",
    "west",
    channel,
    channel + "-grant",
    "10",
    String(serial),
    String(10 + serial),
    [
      [point(G), point(mark)],
      [point(G), point(1n)],
    ],
  ];
};

const offices = channels.slice(1);
const keys = offices.map((channel) =>
  createPrivateKey({
    key: Buffer.concat([
      Buffer.from("302e020100300506032b657004220420", "hex"),
      createHash("sha256")
        .update("SafeVote private channel fixture: " + channel)
        .digest(),
    ]),
    type: "pkcs8",
    format: "der",
  }),
);

function scenario(first: number, sparse: boolean, reject: boolean) {
  const order = [...channels.slice(first), ...channels.slice(0, first)];
  const returns = (ch: Channel): number[] =>
    sparse && (ch === "backup" || ch === "provisional") ? [] : ch === "mail" ? [1, 2] : [1];
  const winner = order.find(
    (ch) => ch === "remote" || (returns(ch).length > 0 && (ch !== "provisional" || !reject)),
  );
  if (winner === undefined) throw Error("fixture needs an eligible return");
  const id = winner === "remote" ? remoteWinner : `${winner}-${Math.max(...returns(winner))}`;
  console.log(
    [String(first), sparse ? "sparse" : "full", reject ? "reject" : "accept", id].join(" "),
  );
  for (const [i, channel] of offices.entries()) {
    const decisions =
      channel === "provisional" && !sparse
        ? ["a", "b"].map((reviewer) => [
            election,
            "provisional-1",
            person,
            reviewer,
            reject ? "reject" : "accept",
            "checked",
          ])
        : [];
    const result = encode({ size: 65536, depth: 12 }, [
      "SafeVote/private-channel-close/test/1",
      definition,
      election,
      "ward",
      "west",
      "2",
      "12",
      root,
      "priority",
      order,
      channel,
      returns(channel).map((serial) => book(channel, serial)),
      decisions,
    ]);
    if (!result.ok) throw Error(result.code);
    const hash = createHash("sha256").update(result.bytes).digest();
    const key = keys[i];
    if (key === undefined) throw Error("fixture needs a custodian key");
    const publicKey = createPublicKey(key).export({ format: "der", type: "spki" }).subarray(-32);
    console.log([publicKey, hash, sign(null, hash, key)].map((b) => b.toString("hex")).join(" "));
  }
}

const args = process.argv.slice(2);
const catalogue = args.length === 1 && args[0] === "--catalogue";
if (args.length && !catalogue) throw Error("expected --catalogue or no arguments");
for (const rotation of channels.keys()) {
  scenario(rotation, false, false);
  if (catalogue || rotation === 4) {
    scenario(rotation, true, false);
    scenario(rotation, false, true);
  }
}
