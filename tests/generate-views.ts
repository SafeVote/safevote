// Regenerate the synthetic signed views from the repository root after make build:
// node tests/generate-views.ts > build/views.txt
// node tests/generate-views.ts --multi > build/multi.txt
// node tests/generate-views.ts --closed > build/closed.txt
// Review the generated evidence with the matching compiled Lean tests before replacing a fixture.
// Every run creates a new test election. No signing key is serialized.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { decode, encode, type Value } from "../engine/cbor.ts";
import { printCheckpoint, printNote, sha256, treeHash } from "../engine/log.ts";
import { W } from "../remote/shared.ts";
import { item } from "./helpers.ts";
import { makeComposite } from "./log/checkpoint.ts";
import { fixtureKey } from "./sig/composite.ts";

const options = process.argv.slice(2);
const closed = options.length === 1 && options[0] === "--closed";
const multi = closed || (options.length === 1 && options[0] === "--multi");
assert(options.length === 0 || multi, "expected --multi, --closed or no flag");
const limits = { depth: 16, size: 1 << 20 };
const bytes = (value: Value) => {
  const encoded = encode(limits, value);
  assert(encoded.ok);
  return encoded.bytes;
};
const preimage = (domain: string, fields: Value[]) =>
  Buffer.concat([Buffer.from("sv2/" + domain + "\0"), bytes(fields)]);
const digest = (domain: string, ...fields: Value[]) => sha256(preimage(domain, fields));
const scalar = (n: bigint) => Buffer.from(W.scalar(((n % W.Q) + W.Q) % W.Q), "hex");
const point = (n: bigint) => W.point(W.pow(W.G, n));
const rowType = "mldsa65-p384";
const recordType = "mldsa65-p384-slh192s";
const key = (record = false) => ({ ...fixtureKey(record), kind: record ? recordType : rowType });
const pair = () => ({ row: key(), record: key(true) });
const issuer = pair(),
  reviewer = pair(),
  witness = pair(),
  authority = pair();
const east = pair(),
  west = pair(),
  intake = key(),
  voter = key(),
  replacement = key();
const named = (k: typeof intake) => [k.kind, k.pk];
const keys = (x: typeof issuer) => [named(x.row), named(x.record)];
const origin = "log.example/lock",
  witnessName = "witness.example/review";

// Keep revision.txt's public contest and replace every authority. The
// multi-account election adds a reversed display order and a three-leaf roll.
const template = item(readFileSync("tests/fixtures/revision.txt", "utf8").split("\n"), 0);
const decoded = decode(limits, Buffer.from(template, "base64"));
const isArray = (v: Value): v is readonly Value[] => Array.isArray(v);
assert(decoded.ok && isArray(decoded.value) && decoded.value[2] === "test");
const definition: Value[] = [...decoded.value];
if (multi) {
  const styles = item(definition, 9);
  const policy = item(definition, 11);
  assert(isArray(styles) && isArray(policy));
  definition[9] = [...styles, ["east", ["ward"], [], ["en"], [["city", ["yes", "no"]]], []]];
  const caps = item(policy, 11);
  assert(isArray(caps) && caps[3] === 1n);
  definition[11] = policy.with(11, caps.with(3, 3n));
}
definition[10] = [
  keys(issuer),
  keys(reviewer),
  [origin, named(intake)],
  [[[witnessName, ...keys(witness)]], 1n],
  [[keys(authority)], 1n],
  [
    2n,
    [
      [1n, ...keys(east), "east"],
      [2n, ...keys(west), "west"],
    ],
  ],
];
const raw = bytes(definition);
const pin = sha256(raw);
const suite = Buffer.from(
  "78293530609732cecdf5c3e2af41b187ed3a7482fa40541eb860dffd1d20ad13",
  "hex",
);
const hd = digest("definition", suite, pin);
const oldKey = bytes(["voter-hybrid", voter.pk, []]),
  newKey = bytes(["voter-hybrid", replacement.pk, []]);
const oldId = sha256(oldKey),
  newId = sha256(newKey);
function registration(n: bigint, style: string, id: Uint8Array) {
  const handle = scalar(n);
  const tag = ["public", handle];
  const leaf = bytes([handle, id, style, "ward", "voter", digest("reg-commit", scalar(n), "test")]);
  return { handle, tag, style, leaf };
}
function additional(n: bigint, style: string) {
  const owner = key();
  const credential = bytes(["voter-hybrid", owner.pk, []]);
  const id = sha256(credential);
  return { ...registration(n, style, id), owner, credential, id };
}
const primary = registration(1234n, "west", oldId);
const { handle, leaf } = primary;
const extra = multi
  ? { quiet: additional(1235n, "west"), active: additional(1236n, "east") }
  : undefined;
const leaves = extra ? [leaf, extra.quiet.leaf, extra.active.leaf] : [leaf];
const size = BigInt(leaves.length);
const head = bytes([size, treeHash(leaves), [["ward", 0n, size]], scalar(54n)]);
function row(
  kind: string,
  statement: Value[],
  projection: Value[],
  signer: typeof intake | (typeof intake)[],
  scope = hd,
) {
  const msg = preimage("id", [scope, kind, 1n, statement]);
  const sign = (k: typeof intake) => k.sign(msg, Buffer.from("sv2/" + k.kind + "/" + kind)).sig;
  // Our witness and canvass each have one member, at zero-based index 0.
  const signatures = Array.isArray(signer)
    ? signer.map(sign)
    : kind === "close-row"
      ? [[0n, sign(signer)]]
      : kind === "decision"
        ? [0n, sign(signer)]
        : sign(signer);
  const body = bytes([...statement, signatures]);
  const id = sha256(msg);
  return { body, id, entry: bytes([kind, 1n, 1n, id, sha256(body), projection]) };
}

// Public synthetic guardian coefficients. Transport bytes are placeholders.
const guardians = [
  { i: 1n, keys: east, coeff: [3n, 1n] },
  { i: 2n, keys: west, coeff: [4n, 2n] },
];
const commits = guardians.map(({ i, keys: k, coeff }) => {
  const cs = coeff.map(point);
  const transport = Buffer.alloc(1665, 160 + Number(i));
  const ws = [40n + i, 50n + i];
  const c = W.num(digest("guardian", hd, i, cs, transport, ws.map(point))) % W.Q;
  const responses = coeff.map((a, j) => scalar(item(ws, j) - a * c));
  return row("ceremony-commit", [i, cs, transport, [scalar(c), responses]], [i], k.row);
});
const shares = guardians.map(({ i, keys: k }) =>
  row("ceremony-share", [i, 3n - i, sha256(Uint8Array.of(Number(i)))], [i, 3n - i], k.row),
);
const ids = (rows: typeof commits) => rows.map((r) => r.id);
const record = digest("guardian-record", hd, ids(commits), ids(shares));
const finals = guardians.map(({ i, keys: k }) =>
  row("ceremony-final", [i, record, point(7n + 3n * i), point(7n)], [i], k.record),
);
const ceremony = [...commits, ...shares, ...finals];
const ch = digest("ceremony", hd, ids(commits), ids(shares), ids(finals));
const hk = digest("keys", digest("roll", hd, sha256(head)), ch, point(7n), [
  point(10n),
  point(13n),
]);
const lock = row("lock", [pin, sha256(head), hk], [hk], [issuer.record, reviewer.record]);

// The third part either belongs to the other voter or opens a fork at
// the primary voter's second revision. Lean uses a distinct seed per part.
const ballotHash = (account: typeof primary, id: Uint8Array, revision: bigint) =>
  W.hex(digest("ballot", hk, account.tag, id, revision, account.style));
const hashes = [ballotHash(primary, oldId, 1n), ballotHash(primary, newId, 2n)];
if (extra) hashes.push(ballotHash(extra.active, extra.active.id, 1n));
const parts = execFileSync("lake", ["env", "lean", "--run", "tests/ViewParts.lean", ...hashes], {
  encoding: "utf8",
})
  .trim()
  .split("\n")
  .map((s) => Buffer.from(s, "hex"));
assert.equal(parts.length, 3);
const ballot = (
  id: Uint8Array,
  revision: bigint,
  part: Uint8Array,
  owner: typeof voter,
  account = primary,
) =>
  row(
    "ballot-header",
    [account.tag, id, 0n, revision, account.style, [["city", sha256(part)]]],
    [account.handle, id, 0n, revision],
    owner,
    hk,
  );
const first = ballot(oldId, 1n, item(parts, 0), voter);
const change = row(
  "roll-amend",
  [handle, oldId, newId, "void-earlier", "lost"],
  [handle, newId, "void-earlier"],
  [issuer.row, reviewer.row],
  hk,
);
const second = ballot(newId, 2n, item(parts, 1), replacement);
const before = [...ceremony, lock, first].map((r) => r.entry);
function note(entries: Uint8Array[]) {
  const text = printCheckpoint({
    origin,
    size: entries.length,
    root: treeHash(entries),
    extensions: [],
  });
  const time = 1800000000 + entries.length;
  return printNote({
    text,
    lines: [
      makeComposite(text, time, origin, intake.sign).line,
      makeComposite(text, time + 1, witnessName, witness.row.sign).line,
    ],
  });
}
function arrayAt(root: Value, ...path: number[]) {
  let value = root;
  for (const index of path) {
    assert(isArray(value));
    value = item(value, index);
  }
  assert(isArray(value));
  return value;
}

// Independent known answers for this test election only. The public
// fixture uses K = g^7, so each expected mark can be checked directly.
// Keep definition order even though the two styles rotate the display.
function products(westPart: Uint8Array, eastPart: Uint8Array) {
  const order = arrayAt(definition, 8, 0, 9).map((option) => item(arrayAt(option), 0));
  assert.deepEqual(order, ["yes", "no"]);
  assert.deepEqual(arrayAt(definition, 9, 0, 4), [["city", ["no", "yes"]]]);
  assert.deepEqual(arrayAt(definition, 9, 1, 4), [["city", ["yes", "no"]]]);

  function columns(part: Uint8Array, marks: bigint[]) {
    const decodedPart = decode(limits, part);
    assert(decodedPart.ok);
    const contest = arrayAt(decodedPart.value);
    assert.equal(contest[0], "city");
    const ciphertexts = arrayAt(contest, 1);
    assert.equal(ciphertexts.length, order.length);
    return ciphertexts.map((cipher, i) => {
      const coords = arrayAt(cipher);
      assert.equal(coords.length, 2);
      const [alpha, beta] = coords.map((field) => {
        assert(field instanceof Uint8Array && field.length === 512);
        return BigInt("0x" + Buffer.from(field).toString("hex"));
      });
      assert(alpha && beta);
      assert.equal(beta, (alpha ** 7n * W.G ** item(marks, i)) % W.P);
      return { alpha, beta };
    });
  }
  const westVote = columns(westPart, [0n, 1n]);
  const eastVote = columns(eastPart, [1n, 0n]);
  return westVote.flatMap((w, i) => {
    const e = item(eastVote, i);
    const alpha = (w.alpha * e.alpha) % W.P;
    const beta = (w.beta * e.beta) % W.P;
    assert.equal(beta, (alpha ** 7n * W.G) % W.P); // one mark per column
    return [W.point(alpha), W.point(beta)];
  });
}

const fingerprints = (stream: Uint8Array[]) => {
  const hash = createHash("shake256", { outputLength: 48 });
  hash.update("sv2/fingerprint\0");
  for (const block of stream) hash.update(block);
  return [["shake256-48", hash.digest()]];
};
const common = [raw, pin, hk, head, leaf, newKey];
const bodies = ceremony.map((r) => r.body);
const evidence = [item(parts, 1), change.body, first.body, oldKey, item(parts, 0)];
let fields: Uint8Array[];
if (extra) {
  // West votes, replaces the key, East votes, West votes again. The
  // middle registration is authenticated but has no ballot or change.
  const { quiet, active } = extra;
  const third = ballot(active.id, 1n, item(parts, 2), active.owner, active);
  const after = [...before, change.entry, third.entry, second.entry];
  fields = [
    ...common,
    note(after),
    lock.body,
    second.body,
    ...after,
    ...bodies,
    ...evidence,
    quiet.leaf,
    quiet.credential,
    active.leaf,
    active.credential,
    third.body,
    item(parts, 2),
  ];
  assert.equal(fields.length, 37);
  if (closed) {
    // §8.1 stream: no length frames, every named object follows the body
    // that references it. The lock covers the *original* roll credentials.
    type Signed = ReturnType<typeof row>;
    const pairBytes = (r: Signed) => [r.entry, r.body];
    const votingStream = [
      ...ceremony.flatMap(pairBytes),
      ...pairBytes(lock),
      raw,
      head,
      leaf,
      oldKey,
      quiet.leaf,
      quiet.credential,
      active.leaf,
      active.credential,
      ...pairBytes(first),
      item(parts, 0),
      ...pairBytes(change),
      newKey,
      ...pairBytes(third),
      item(parts, 2),
      ...pairBytes(second),
      item(parts, 1),
    ];
    function close(
      kind: "voting" | "canvass",
      entries: Uint8Array[],
      additionalHashes: Value[],
      signer = kind === "voting" ? witness.record : authority.record,
      root = treeHash(entries),
    ) {
      const projection = [kind, BigInt(entries.length), root];
      return row("close-row", [...projection, additionalHashes], projection, signer, hk);
    }
    function decision(
      target: Uint8Array,
      tracker: Uint8Array[],
      status: string,
      reason: string,
      signer = authority.row,
    ) {
      const projection = [target, tracker, status];
      return row("decision", [...projection, reason], projection, signer, hk);
    }
    // West's new ballot is cured. East withdraws. The old West ballot
    // remains void and the middle account has no remote ballot.
    const decisions = [
      decision(handle, [second.id], "rejected", "reason.affidavit"),
      decision(handle, [second.id], "cured", "reason.affidavit"),
      decision(active.handle, [], "not-counted", "reason.withdrawn"),
    ];
    const throughDecisions = (voting: Signed) => [voting, ...decisions];
    const prefix = (voting: Signed) => [...after, ...throughDecisions(voting).map((r) => r.entry)];
    const fullNote = (voting: Signed, canvass: Signed) => note([...prefix(voting), canvass.entry]);
    const voting = close("voting", after, []);
    const canvass = close("canvass", prefix(voting), []);
    const tail = [...throughDecisions(voting), canvass];
    // 37 full checkpoint, 38–42 entries, 43–47 bodies. Fields 0–36 still
    // carry the exact pre-close evidence used by the multi-account test.
    fields.push(fullNote(voting, canvass), ...tail.map((r) => r.entry), ...tail.map((r) => r.body));

    // 48–52: a second version with both fingerprints. Reuse the decisions.
    const v = close("voting", after, fingerprints(votingStream));
    const stream = [...votingStream, ...throughDecisions(v).flatMap(pairBytes)];
    const c = close("canvass", prefix(v), fingerprints(stream));
    fields.push(fullNote(v, c), ...pairBytes(v), ...pairBytes(c));

    // 53–55: an otherwise valid signed record. The canvass fingerprint
    // omits all rows from the voting close onward, yet the root is correct.
    const wrong = close("canvass", prefix(v), fingerprints(votingStream));
    fields.push(fullNote(v, wrong), ...pairBytes(wrong));
    // 56–67: alternate signed entry/body pairs for individual refusal tests.
    const invalid = [
      close("voting", after, [], witness.record, treeHash(after.slice(0, -1))),
      close("voting", after, [], authority.record),
      decision(handle, [second.id], "rejected", "reason.affidavit", witness.row),
      decision(handle, [third.id], "rejected", "reason.affidavit"),
      decision(handle, [], "rejected", "reason.affidavit"),
      decision(handle, [second.id], "rejected", "reason.unknown"),
    ];
    fields.push(...invalid.flatMap(pairBytes));
    assert.equal(fields.length, 68);

    // Witness each malformed layout separately. An earlier note over a
    // different root would mask the intended lifecycle refusal. Every
    // unaffected close is signed over the exact entries that precede it.
    const missingVoting = close("canvass", after, []);
    const reversed = close("voting", [...after, missingVoting.entry], []);
    const early = close("voting", after.slice(0, -1), []);
    const late = [...after.slice(0, -1), early.entry, second.entry];
    const lateCanvass = close("canvass", late, []);
    const trailing = decision(active.handle, [], "accepted", "reason.eligible");
    const endAt = (rows: Signed[]) => {
      const prior = [...after, ...rows.map((r) => r.entry)];
      const end = close("canvass", prior, []);
      return { checkpoint: note([...prior, end.entry]), end };
    };
    const failures = [
      endAt([voting, item(invalid, 3)]), // another handle's tracker
      endAt([voting, item(invalid, 2)]), // witness signed as canvass member
      endAt([item(invalid, 0)]), // incorrect voting root
      endAt([item(invalid, 1)]), // canvass member signed as witness
    ];
    // 68–76 checkpoints in order: missing voting, missing canvass, reversed,
    // late ballot, trailing decision, wrong target, signer, root and quorum.
    fields.push(
      note([...after, missingVoting.entry]),
      note([...after, voting.entry]),
      note([...after, missingVoting.entry, reversed.entry]),
      note([...late, lateCanvass.entry]),
      note([...prefix(voting), canvass.entry, trailing.entry]),
      ...failures.map((f) => f.checkpoint),
    );
    // 77–94 entry/body pairs. The late vote itself remains field 19.
    fields.push(
      ...[
        missingVoting,
        reversed,
        early,
        lateCanvass,
        trailing,
        ...failures.map((f) => f.end),
      ].flatMap(pairBytes),
    );
    assert.equal(fields.length, 95);

    // 95–97: close the same admitted log with no decisions. Under auto,
    // West's new ballot and East's original ballot count. The voided
    // West ballot stays out. 98–101: yes α, yes β, no α, no β.
    const both = endAt([voting]);
    fields.push(
      both.checkpoint,
      ...pairBytes(both.end),
      ...products(item(parts, 1), item(parts, 2)),
    );
    assert.equal(fields.length, 102);
  }
} else {
  // First 30 fields follow revision.txt. Append the earlier checkpoint,
  // a conflicting checkpoint and the alternate last entry, body and part.
  const fork = ballot(newId, 2n, item(parts, 2), replacement);
  const after = [...before, change.entry, second.entry];
  const diverged = [...before, change.entry, fork.entry];
  fields = [
    ...common,
    note(after),
    lock.body,
    second.body,
    ...after,
    ...bodies,
    ...evidence,
    note(before),
    note(diverged),
    fork.entry,
    fork.body,
    item(parts, 2),
  ];
  assert.equal(fields.length, 35);
}
for (const field of fields) console.log(Buffer.from(field).toString("base64"));
