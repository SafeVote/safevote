// node tests/generate-ceremony.ts > tests/fixtures/ceremony-three.txt
// node tests/generate-ceremony.ts --four > tests/fixtures/ceremony-four.txt
// node tests/generate-ceremony.ts --five > build/ceremony-five.txt  # fresh synthetic keys
// node tests/generate-ceremony.ts --fixed-vectors --ceremony-five > tests/fixtures/ceremony-five.txt
// node tests/generate-ceremony.ts --readiness  # ephemeral input to ReadinessRow.lean
// --shuffle-chain signs a two-stage proof and a substituted-proof alternative with the same guardians.
// --mix-file signs two v2 proof-file stages and a changed response under the real second guardian.
// Keep the public test definition's other authorities. Generate fresh guardian
// signing keys in memory unless the public fixed-vector mode is selected.
import assert from "node:assert/strict";
import { definitionLines } from "./definition-fixture.ts";
import { item } from "./helpers.ts";
import { decode, encode, type Value } from "./reference/cbor.ts";
import { G, Q, pow } from "./reference/group.ts";
import { sha256 } from "./reference/log.ts";
import { fixtureKey } from "./sig/composite.ts";
import { fixedVectors } from "./sig/fixed-vectors.ts";
import { bigEndian, fromBigEndian } from "./sig/harness.ts";

const limits = { depth: 16, size: 1 << 20 };
function bytes(value: Value) {
  const result = encode(limits, value);
  assert(result.ok);
  return result.bytes;
}
const message = (label: string, fields: Value[]) =>
  Buffer.concat([Buffer.from("sv2/" + label + "\0"), bytes(fields)]);
const digest = (label: string, ...fields: Value[]) => sha256(message(label, fields));
const scalar = (n: bigint) => bigEndian(((n % Q) + Q) % Q, 32);
const point = (n: bigint) => bigEndian(pow(G, n), 512);
const args = process.argv.slice(2);
const fixedFive =
  args.length === 2 && args[0] === "--fixed-vectors" && args[1] === "--ceremony-five";
const signerKey = fixedFive ? fixedVectors(["--ceremony-five"]).key : fixtureKey;
const key = (record: boolean) => ({
  kind: record ? "mldsa65-p384-slh192s" : "mldsa65-p384",
  ...signerKey(record),
});
const four = args.length === 1 && args[0] === "--four";
const five = fixedFive || (args.length === 1 && args[0] === "--five");
const opening = args.length === 1 && args[0] === "--open-rows";
const mixing = args.length === 1 && args[0] === "--mix-rows";
const shuffleChain = args.length === 1 && args[0] === "--shuffle-chain";
const mixFile = args.length === 1 && args[0] === "--mix-file";
const readiness = args.length === 1 && args[0] === "--readiness";
const needsElectionCode = readiness || opening || mixing || shuffleChain || mixFile;
assert(
  args.length === 0 || four || five || needsElectionCode,
  "expected --four, --five, --fixed-vectors --ceremony-five, --readiness, --open-rows, --mix-rows, --shuffle-chain, --mix-file or no flag",
);
const quadratic = four || five;
const names = ["east", "west", "north"];
if (quadratic) names.push("south");
if (five) names.push("central");
const guardians = names.map((name, index) => ({
  name,
  i: BigInt(index + 1),
  row: key(false),
  record: key(true),
}));

const template = decode(limits, item(definitionLines("tests/fixtures/revision.txt"), 0));
const array = (v: Value): v is readonly Value[] => Array.isArray(v);
assert(template.ok && array(template.value) && template.value[2] === "test");
const authorities = item(template.value, 10);
assert(array(authorities) && authorities.length === 6);
const roster = guardians.map(({ name, i, row, record }) => [
  i,
  [row.kind, row.pk],
  [record.kind, record.pk],
  name,
]);
const raw = bytes(template.value.with(10, authorities.with(5, [quadratic ? 3n : 2n, roster])));
const pin = sha256(raw);
const suite = Buffer.from(
  "78293530609732cecdf5c3e2af41b187ed3a7482fa40541eb860dffd1d20ad13",
  "hex",
);
const hd = digest("definition", suite, pin);

function signed(
  kind: string,
  fields: Value[],
  projection: Value[],
  signer: ReturnType<typeof key>,
) {
  const input = message("id", [hd, kind, 1n, fields]);
  const id = sha256(input);
  const context = Buffer.from("sv2/" + signer.kind + "/" + kind);
  const body = bytes([...fields, signer.sign(input, context).sig]);
  return { id, entry: bytes([kind, 1n, 1n, id, sha256(body), projection]), body };
}

// Public test polynomials have coefficients [i+2, i] or [i+2, i, i+4].
// Transport bytes and wrapped-share digests stand in for a private exchange.
type Guardian = (typeof guardians)[number];
function commit({ i, row }: Guardian, degreeTwo: boolean, offset: bigint, omitResponse = false) {
  const coefficients = degreeTwo ? [i + 2n, i, i + 4n] : [i + 2n, i];
  const commitments = coefficients.map(point);
  const transport = Buffer.alloc(1665, 160 + Number(i));
  const nonces = coefficients.map((_, j) => offset + 10n * BigInt(j) + i);
  const c = fromBigEndian(digest("guardian", hd, i, commitments, transport, nonces.map(point))) % Q;
  const responses = coefficients.map((a, j) => scalar(item(nonces, j) - a * c));
  const proof = [scalar(c), omitResponse ? responses.slice(0, -1) : responses];
  return signed("ceremony-commit", [i, commitments, transport, proof], [i], row);
}
const commits = guardians.map((guardian) => commit(guardian, quadratic, 40n));
// The recipient test reconstructs a fixed-width mock envelope for each
// directed pair in every ceremony.
function wrappedDigest(i: bigint, j: bigint, last = 0x2a) {
  const envelope = Buffer.alloc(1713, 0x2a);
  envelope.set([Number(i), Number(j)]);
  envelope[envelope.length - 1] = last;
  return sha256(envelope);
}
const shares = guardians.flatMap(({ i, row }) =>
  guardians
    .filter(({ i: j }) => i !== j)
    .map(({ i: j }) => signed("ceremony-share", [i, j, wrappedDigest(i, j)], [i, j], row)),
);
const ids = (rows: typeof commits) => rows.map((r) => r.id);
const record = digest("guardian-record", hd, ids(commits), ids(shares));
function polynomial(x: bigint) {
  if (five) return 25n + 15n * x + 35n * x * x;
  if (four) return 18n + 10n * x + 26n * x * x;
  return 12n + 6n * x;
}
function final(guardian: Guardian, share: bigint) {
  const { i } = guardian;
  return signed(
    "ceremony-final",
    [i, record, point(share), point(polynomial(0n))],
    [i],
    guardian.record,
  );
}
const finals = guardians.map((guardian) => final(guardian, polynomial(guardian.i)));
const ceremony = digest("ceremony", hd, ids(commits), ids(shares), ids(finals));
const rows = [...commits, ...shares, ...finals];
// The last guardian signs the preceding guardian's share key. In the
// four-guardian case, guardian one also signs a proof for only two coefficients.
const wrong = final(item(guardians, -1), polynomial(item(guardians, -2).i));
const first = item(guardians, 0);
const short = four && commit(first, false, 70n);
// A second valid delivery for 1 → 2 changes only the envelope's last byte.
// Its identifier is absent from the guardian record signed above.
const alternate =
  four && signed("ceremony-share", [1n, 2n, wrappedDigest(1n, 2n, 0x2b)], [1n, 2n], first.row);
// In the five-guardian case, change just the signer of the first commitment,
// then just the response count and sign the shortened proof with the right key.
const otherSigner = five && commit({ ...first, row: item(guardians, 1).row }, true, 40n);
const missingResponse = five && commit(first, true, 40n, true);
for (const field of [
  raw,
  pin,
  record,
  ceremony,
  ...rows.map((r) => r.entry),
  ...rows.map((r) => r.body),
  ...(needsElectionCode ? [] : [wrong.entry, wrong.body]),
  ...(short ? [short.entry, short.body] : []),
  ...(alternate ? [alternate.entry, alternate.body] : []),
  ...(otherSigner ? [otherSigner.entry, otherSigner.body] : []),
  ...(missingResponse ? [missingResponse.entry, missingResponse.body] : []),
])
  console.log(Buffer.from(field).toString("base64"));

if (needsElectionCode) {
  const rollHead = Buffer.alloc(32, 7);
  const shareKeys = guardians.map(({ i }) => point(polynomial(i)));
  const code = digest(
    "keys",
    digest("roll", hd, rollHead),
    ceremony,
    point(polynomial(0n)),
    shareKeys,
  );
  async function generator() {
    if (mixFile) return (await import("./mix-file-fixture.ts")).mixFileVectors;
    if (shuffleChain) return (await import("./mix-row-vectors.ts")).shuffleChainVectors;
    if (mixing) return (await import("./mix-row-vectors.ts")).mixRowVectors;
    if (opening) return (await import("./open-row-vectors.ts")).openRowVectors;
    return (await import("./readiness-vectors.ts")).readinessVectors;
  }
  const makeVectors = await generator();
  const vectors = await makeVectors(
    code,
    guardians.map(({ row }) => row),
    polynomial,
  );
  for (const field of [rollHead, code, ...vectors])
    console.log(Buffer.from(field).toString("base64"));
}
