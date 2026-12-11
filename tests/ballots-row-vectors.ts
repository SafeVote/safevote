// Independent signed statements over an integer final-stage ciphertext layout.
import assert from "node:assert/strict";
import { definitionLines } from "./definition-fixture.ts";
import { item } from "./helpers.ts";
import { encode, type Value } from "./reference/cbor.ts";
import { G, pow } from "./reference/group.ts";
import { sha256 } from "./reference/log.ts";
import { fixtureKey } from "./sig/composite.ts";
import { bigEndian } from "./sig/harness.ts";

const code = item(definitionLines("tests/fixtures/closed.txt"), 2);
const unit = Buffer.alloc(32, 3);
const context = Buffer.from("sv2/mldsa65-p384/ballots-row");
const member = [fixtureKey(), fixtureKey()];
const record = [fixtureKey(true), fixtureKey(true)];
const outsider = fixtureKey();
function bytes(v: Value): Uint8Array {
  const result = encode({ depth: 16, size: 1 << 20 }, v);
  assert(result.ok);
  return result.bytes;
}
const message = (role: string, fs: Value[]) =>
  Buffer.concat([Buffer.from(`sv2/${role}\0`), bytes(fs)]);
const row = (r: number) =>
  [0, 1].map((t) => {
    const nonce = BigInt(11 + r * 2 + t);
    const mark = t === 0 ? 1n : BigInt((65 + r) * 256);
    return [bigEndian(pow(G, nonce), 512), bigEndian(pow(G, 12n * nonce + mark), 512)];
  });
const opened = (r: number): Value[] => [
  sha256(message("audit-id", [code, unit, row(r)])),
  [[1n], []],
  [[0n, 0n, [String.fromCharCode(65 + r)]]],
];
const shown = (b: Uint8Array) => console.log(Buffer.from(b).toString("base64"));
for (const [i, key] of member.entries()) {
  shown(key.pk);
  shown(item(record, i).pk);
}
type Variant =
  | "ok"
  | "wrong-audit"
  | "swapped"
  | "short"
  | "wrong-key"
  | "wrong-role"
  | "wrong-domain"
  | "wrong-public"
  | "wrong-id"
  | "wrong-digest"
  | "optional"
  | "version"
  | "extra"
  | "bad-marks"
  | "bad-write"
  | "damaged"
  | "other-plains"
  | "relinked";
function fixture(chunk: number, mode: Variant): void {
  let ballots = chunk === 0 ? [opened(0)] : [opened(1), opened(2)];
  if (mode === "wrong-audit")
    ballots = [opened(1).with(0, sha256(message("audit-id", [code, unit, row(2)]))), opened(2)];
  if (mode === "swapped") ballots.reverse();
  if (mode === "short") ballots.pop();
  if (mode === "extra") ballots.push(opened(0));
  if (mode === "bad-marks") ballots[0] = opened(1).with(1, []);
  if (mode === "bad-write") ballots[0] = opened(1).with(2, [[0n, 0n, ["one", "two"]]]);
  // Signatures and audit IDs authenticate the stated values; decryption is a separate check.
  if (mode === "other-plains")
    ballots[0] = opened(1)
      .with(1, [[0n], []])
      .with(2, [[0n, 0n, []]]);
  const fields = [unit, BigInt(chunk), ballots];
  const input = message("id", [code, "ballots-row", 1n, fields]);
  const index = chunk === 0 ? 0 : 1;
  const signer =
    mode === "wrong-role"
      ? item(record, index)
      : mode === "wrong-key"
        ? outsider
        : item(member, index);
  const sig = Buffer.from(
    signer.sign(input, mode === "wrong-domain" ? Buffer.from("sv2/mldsa65-p384/decision") : context)
      .sig,
  );
  if (mode === "damaged") sig[12] = (sig[12] ?? 0) ^ 1;
  const body = bytes([...fields, [BigInt(mode === "relinked" ? 1 - index : index), sig]]);
  const entry = bytes([
    "ballots-row",
    mode === "version" ? 2n : 1n,
    mode === "optional" ? 0n : 1n,
    mode === "wrong-id" ? unit : sha256(input),
    mode === "wrong-digest" ? unit : sha256(body),
    [unit, BigInt(mode === "wrong-public" ? chunk + 1 : chunk)],
  ]);
  shown(entry);
  shown(body);
}
fixture(0, "ok");
for (const mode of [
  "ok",
  "wrong-audit",
  "swapped",
  "short",
  "extra",
  "wrong-key",
  "wrong-role",
  "wrong-domain",
  "wrong-public",
  "wrong-id",
  "wrong-digest",
  "optional",
  "version",
  "bad-marks",
  "bad-write",
  "damaged",
  "other-plains",
  "relinked",
] as const)
  fixture(1, mode);
