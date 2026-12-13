// Synthetic private source books prepared independently of Lean's selector.
import { createHash, createPrivateKey, createPublicKey, sign } from "node:crypto";
import { readFileSync } from "node:fs";
import { encode, type Value } from "./reference/cbor.ts";

const text = (file: string) =>
  readFileSync(new URL(`../examples/sv2/rehearsal/${file}.txt`, import.meta.url), "utf8").trim();
const channels = ["remote", "mail", "in-person", "backup", "provisional"];
const offices = channels.slice(1);
const person = "4d2".padStart(64, "0");
const first = "fe5b94a651c566a8834c748ae1e1fc16468bffcc0ebdde2f60aabcbe5ecc146e";
const next = "dbaa518bfcfbca34c2393549d8d45b0293a190f45d0f159ab8011b4c2a332353";
const priorTracker = "539081ca6b6c4fd5f8cf14ff2c6e3901b77d4a8b6baf7fb00546f757daa5ece1";
const lastTracker = "f1c02b157f54a1550a895abc6fbf9eb2b0539a3c2904ec903e13645356cbe42e";
const root = Buffer.from("979643109c7f0609ae1f42773251e18b958e312eb648b22c642ac8ddbd082365", "hex");

function attest(role: string, records: Value[], order: string[] = channels) {
  const data = encode({ size: 16384, depth: 8 }, [
    "SafeVote/private-selection-evidence/test/1",
    role,
    text("definition"),
    text("election"),
    "ward",
    "west",
    "2",
    "12",
    root,
    "priority",
    "10",
    "20",
    order,
    ["a", "b"],
    records,
  ]);
  if (!data.ok) throw Error(data.code);
  const digest = createHash("sha256").update(data.bytes).digest();
  const key = createPrivateKey({
    key: Buffer.concat([
      Buffer.from("302e020100300506032b657004220420", "hex"),
      createHash("sha256")
        .update("SafeVote private authority fixture: " + role)
        .digest(),
    ]),
    format: "der",
    type: "pkcs8",
  });
  const publicKey = createPublicKey(key).export({ format: "der", type: "spki" }).subarray(-32);
  console.log(
    [publicKey, digest, sign(null, digest, key)].map((bytes) => bytes.toString("hex")).join(" "),
  );
}

const officeGrants = offices.map((channel) => [channel + "-grant", person, channel, "10", "20"]);
function books(order: string[], sparse: boolean) {
  attest("roll", [[person, "ward", "west", "eligible"]], order);
  attest(
    "grants",
    [[first, person, "remote", "10", "15"], [next, person, "remote", "15", "20"], ...officeGrants],
    order,
  );
  const present = offices.filter((ch) => !sparse || (ch !== "backup" && ch !== "provisional"));
  attest(
    "receipts",
    [
      [priorTracker, person, "remote", first, "11"],
      [lastTracker, person, "remote", next, "16"],
      ...present.flatMap((ch) =>
        (ch === "mail" ? [1, 2] : [1]).map((serial) => [
          ch + "-" + serial,
          person,
          ch,
          ch + "-grant",
          String(10 + serial),
        ]),
      ),
    ],
    order,
  );
}

const args = process.argv.slice(2);
if (args.length === 1 && (args[0] === "--channels" || args[0] === "--catalogue")) {
  const catalogue = args[0] === "--catalogue";
  const source = catalogue ? "channel-catalogue.txt" : "channel-inventories.txt";
  const lines = readFileSync(new URL("./fixtures/" + source, import.meta.url), "utf8")
    .trimEnd()
    .split("\n");
  if (lines.length !== (catalogue ? 75 : 35)) throw Error("incomplete channel scenario list");
  for (let i = 0; i < lines.length; i += 5) {
    // The custodian signs the provisional review. Roll, grants and receipts
    // depend only on channel precedence and the admissions present at close.
    const fields = /^([0-4]) (full|sparse) (?:accept|reject) \S+$/.exec(lines[i] ?? "");
    if (!fields) throw Error("invalid channel scenario");
    const rotation = Number(fields[1]);
    books([...channels.slice(rotation), ...channels.slice(0, rotation)], fields[2] === "sparse");
  }
} else if (args.length === 0) {
  books(channels, false);
  // Alternative authentic grant histories used to isolate the receipt-time check
  // and demonstrate that an authority's signature cannot legitimize overlapping grants.
  attest("grants", [
    [first, person, "remote", "15", "20"],
    [next, person, "remote", "10", "15"],
    ...officeGrants,
  ]);
  attest("grants", [
    [first, person, "remote", "10", "16"],
    [next, person, "remote", "15", "20"],
    ...officeGrants,
  ]);
} else {
  throw Error("expected --channels, --catalogue or no arguments");
}
