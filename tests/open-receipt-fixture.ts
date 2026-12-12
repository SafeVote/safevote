// Independent receipt expectations for the retained SVU1 elections. The closed
// SVT1 prefix contains ballot headers at positions 7 (West), 9 (East) and
// 10 (West's replacement). The size and root below come from the outer
// witnessed note, which also covers the shuffle, plaintext reports and count.
import assert from "node:assert/strict";
import { hash } from "node:crypto";
import { readFileSync } from "node:fs";

export interface OpenReceiptCase {
  id: string;
  pin: string;
  code: string;
  tracker: string;
  revision: number;
  record: Buffer;
  input: Buffer;
  reply: string;
}
interface Election {
  pin: string;
  code: string;
  root: string;
  original: string;
  replacement: string;
}

const exchange: Election = {
  pin: "0018670172fec58891e3dd7859e5f4653dc106e7655aa0dcaec9f5bbc187e279",
  code: "edafdb260ae0a84e21573f0ca5ff3417ed4fc9ac847d6e93635552637b3a6511",
  root: "03371c3634311751056367af9fd62a463f46cd168452b1ec1a5472b32c9e0c58",
  original: "57be8d724ab37bad226ce9d76028fe1bb08d4bee6d459660b4ac59cfe76e5aca",
  replacement: "7d735061f11fc11d178c6950f1a8eae2c0db922003ff285dcc72361ef1ee96bb",
};
const writeIn: Election = {
  pin: "02b227a5ce6e8dca75fc544e37f2b6b8638f2f5b9efe01c9e52b8d4c71e90bb0",
  code: "d36f29134538a021e3c1648348ccf7bf34b244934fdbcd3a4f31d47ddf7da8b6",
  root: "dcfed6c0acefafc37e7b061baa2432de8923a74b2ee5bbca294a7fc6e7484ed9",
  original: "63db9bde124227d2f628801a7d16d5e4c1473691929a1f2177af6cc754741ea1",
  replacement: "074635c1ed952a4d8a799b00c63f141966304135c4617e1b19ec290f7537a777",
};
function read(path: string, sha256: string) {
  const bytes = readFileSync(path);
  assert.equal(hash("sha256", bytes, "hex"), sha256, path);
  return bytes;
}

function sample(
  id: string,
  election: Election,
  record: Buffer,
  tracker: string,
  revision: number,
  expected: string,
): OpenReceiptCase {
  const selector = Buffer.alloc(36);
  Buffer.from(tracker, "hex").copy(selector);
  selector.writeUInt32BE(revision, 32);
  const reply = expected.startsWith("refuse ")
    ? expected
    : JSON.stringify({ root: election.root, size: 21, status: expected, unchecked: [] });
  return {
    id,
    pin: election.pin,
    code: election.code,
    tracker,
    revision,
    record,
    input: Buffer.concat([selector, record]),
    reply,
  };
}

export function openReceiptCases(): OpenReceiptCase[] {
  const counted = read(
    "examples/sv2/exchange/open.svu",
    "7e248d1af2a991e748285dc078f36cd6905ad967c44d96b1f6f194ba4504c16b",
  );
  const withName = read(
    "tests/fixtures/wire-open-counts/write-in.svu",
    "0a6753c894e5aa6b258ebd75428b1e16d6efa90fa7c3b827402c27b17976a93c",
  );
  const damaged = read(
    "tests/fixtures/wire-open-counts/renamed-write-in.svu",
    "423866f8ec8dde820e50425e0bd82694b8bc2610c0e476dccfe42b9c739d18d9",
  );
  return [
    sample("exchange-counted", exchange, counted, exchange.replacement, 2, "counted"),
    sample("exchange-excluded", exchange, counted, exchange.original, 1, "excluded"),
    sample("exchange-mismatch", exchange, counted, exchange.replacement, 1, "mismatch"),
    sample("exchange-missing", exchange, counted, "00".repeat(32), 1, "missing"),
    sample(
      "exchange-wrong-definition",
      { ...exchange, pin: exchange.code },
      counted,
      exchange.replacement,
      2,
      "refuse row.body-digest",
    ),
    sample(
      "exchange-wrong-election",
      { ...exchange, code: exchange.pin },
      counted,
      exchange.replacement,
      2,
      "refuse lock.code",
    ),
    sample("write-in-counted", writeIn, withName, writeIn.replacement, 2, "counted"),
    sample("write-in-excluded", writeIn, withName, writeIn.original, 1, "excluded"),
    sample(
      "write-in-damaged-count",
      writeIn,
      damaged,
      writeIn.replacement,
      2,
      "refuse tally.totals",
    ),
  ];
}
