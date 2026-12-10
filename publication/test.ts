// Start from signed poll records. Exercise the verification boundary, then
// edit, truncate, reorder and retry local copies under a temporary directory.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  cpSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { definitionLines } from "../tests/definition-fixture.ts";
import { treeHash } from "../tests/reference/log.ts";
import { tallyFixture } from "../tests/tally-fixture.ts";
import { witnessQuorumsFixture } from "../tests/witness-quorums-fixture.ts";
import type { Commitment, Digest } from "./commitment.ts";
import {
  anchorOf,
  commitmentJson,
  decodeCommitment,
  digest,
  encodeCommitment,
  encodedLength,
  parseCommitment,
  verifiedFinal,
} from "./commitment.ts";
import { FileLog, parseFileLog } from "./file-log.ts";
import { MultiPublisher } from "./multi.ts";
import { StaticDirectory, recordPathOf } from "./static-directory.ts";
import type { PublicationReceipt, Publisher, Verification } from "./target.ts";

const dir = mkdtempSync(join(tmpdir(), "sv-publication-"));
const file = (...names: string[]) => join(dir, ...names);
const sha = (...parts: (string | Uint8Array)[]) => {
  const h = createHash("sha256");
  for (const p of parts) h.update(p);
  return h.digest("hex");
};
const hex = (label: string) => sha("synthetic test value ", label);
const reason = (v: Verification) => (v.ok ? "ok" : v.reason);
const lines = (path: string) => readFileSync(path, "utf8").split("\n").slice(0, -1);
const all = (code: string) => [code, code, code];
const found = (text: string, pattern: RegExp) => [...text.matchAll(pattern)].map((m) => m[1]);
// Stands in for an untyped caller that hands a publisher whatever it has.
const unchecked = (value: unknown): value is Commitment => value !== undefined;
const writeIndex = (target: StaticDirectory, entries: (string | undefined)[]) =>
  writeFileSync(
    join(target.root, "index.json"),
    `{"format":"safevote-publication-index-1","entries":[${entries.join(",")}]}\n`,
  );
const cli = (...args: string[]) =>
  spawnSync(process.execPath, [fileURLToPath(new URL("cli.ts", import.meta.url)), ...args], {
    encoding: "utf8",
  });

// Reconstruct the saved summary independently from the signed pre-close entries.
function summary(
  pins: { definition: string; election: string },
  entries: Buffer[],
  record: Buffer,
) {
  const root = Buffer.from(treeHash(entries)).toString("hex");
  const row = [
    "safevote-poll-1",
    pins.definition,
    pins.election,
    entries.length,
    root,
    sha(record),
  ];
  return Buffer.from(JSON.stringify(row) + "\n");
}

try {
  const t = tallyFixture();
  const pins = { definition: t.pin, election: t.election };
  const entries = definitionLines("tests/fixtures/tally.txt").slice(9, 20);
  const retained = summary(pins, entries, t.valid);
  const alternate = summary(pins, entries, t.empty);
  const w = witnessQuorumsFixture();
  const witnessPins = { definition: w.pin, election: w.election };
  const history = definitionLines("tests/fixtures/witness-quorums.txt").slice(5, 13);
  const witnessed = summary(witnessPins, history, w.valid);
  const renewed = summary(witnessPins, history, w.renewed);
  const [first, second, final, other] = await Promise.all([
    verifiedFinal(witnessPins, witnessed, w.valid),
    verifiedFinal(witnessPins, renewed, w.renewed),
    verifiedFinal(pins, retained, t.valid),
    verifiedFinal(pins, alternate, t.empty),
  ]);
  assert.deepEqual(final, { format: "safevote-final-2", ...pins, summary: sha(retained) });
  assert.notEqual(final.summary, sha(retained.subarray(0, -1)));
  assert.notEqual(anchorOf(final), anchorOf(other));
  assert.notEqual(anchorOf(first), anchorOf(second));

  // Changing a caller's buffers while verification runs cannot change what is published.
  const current = { ...pins };
  const saved = Buffer.from(retained);
  const packet = Buffer.from(t.valid);
  const pending = verifiedFinal(current, saved, packet);
  current.definition = t.election;
  current.election = t.pin;
  saved.fill(0);
  packet.fill(0);
  assert.deepEqual(await pending, final);

  const badWitness = summary(witnessPins, history, w.invalidExtra);
  await assert.rejects(verifiedFinal(witnessPins, badWitness, w.invalidExtra), /log\.signature/);
  await assert.rejects(verifiedFinal(pins, retained, t.empty), /archive-mismatch/);
  await assert.rejects(
    verifiedFinal(pins, summary(pins, entries.slice(0, -1), t.valid), t.valid),
    /stale-head/,
  );
  await assert.rejects(
    verifiedFinal(pins, summary(pins, entries, t.wrongTotal), t.wrongTotal),
    /tally\.combine/,
  );

  // Independent canonical bytes and anchor, including the domain terminator.
  const expected = Buffer.concat([
    Buffer.from("SafeVote/final-2\0"),
    Buffer.from(t.pin + t.election + sha(retained), "hex"),
  ]);
  assert.equal(encodedLength, 113);
  assert.deepEqual(encodeCommitment(final), expected);
  assert.equal(anchorOf(final), sha(expected));
  assert.equal(anchorOf(final), "8623370ac211951e440ef8aaf5c3c86c9b8513f7b91172733e992105d7fed817");
  assert.equal(
    commitmentJson(final),
    JSON.stringify({ format: "safevote-final-2", ...pins, summary: sha(retained) }),
  );
  for (const c of [first, second, final, other])
    assert.deepEqual(decodeCommitment(encodeCommitment(c)), c);
  const wrongDomain = Buffer.from(expected);
  wrongDomain[16] = 1;
  for (const bytes of [expected.subarray(1), Buffer.concat([expected, Buffer.of(0)]), wrongDomain])
    assert.throws(() => decodeCommitment(bytes), /invalid-encoding/);

  // Only the fixed public shape passes. A static check first, then the runtime gate.
  // @ts-expect-error An arbitrary string is not a digest.
  const unbranded: Digest = "alice@example.test";
  // @ts-expect-error A commitment has no field for anything about a voter.
  const widened: Commitment = { ...final, voter: unbranded };
  const rejected: unknown[] = [
    widened,
    { ...final, choices: [1, 0] },
    { ...final, position: 1 },
    { ...final, stage: "final" },
    { ...final, format: "safevote-final-1" },
    { format: final.format, ...pins },
    Object.assign(Object.create({ voter: "inherited" }), final),
    [final],
    commitmentJson(final),
    null,
  ];
  for (const name of ["definition", "election", "summary"] as const) {
    for (const value of [
      final[name].toUpperCase(),
      final[name].slice(2),
      "alice@example.test",
      null,
      0,
    ])
      rejected.push({ ...final, [name]: value });
  }
  const log = new FileLog(file("log.ndjson"), { clock: () => 1700000000 });
  const site = new StaticDirectory(file("site"), { clock: () => 1700000000 });
  const both = new MultiPublisher([log, site]);
  await Promise.all(
    rejected.filter(unchecked).map(async (value) => {
      assert.throws(() => parseCommitment(value), /invalid-commitment/);
      assert.throws(() => encodeCommitment(value), /invalid-commitment/);
      await assert.rejects(log.publish(value), /invalid-commitment/);
      await assert.rejects(site.publish(value), /invalid-commitment/);
      await assert.rejects(both.publish(value), /invalid-commitment/);
    }),
  );
  assert.equal(rejected.filter(unchecked).length, rejected.length);
  assert.equal(existsSync(log.path), false);
  assert.equal(existsSync(join(site.root, "index.json")), false);

  // Round trip on the log. A retry returns the first entry.
  const r0 = await log.publish(first);
  const r1 = await log.publish(second);
  const r2 = await log.publish(final);
  const logged = [r0, r1, r2];
  assert.deepEqual(await log.publish(second), r1);
  assert.deepEqual(
    logged.map((r) => r.index),
    [0, 1, 2],
  );
  assert.equal(r1.anchor, anchorOf(second));
  assert.equal(existsSync(log.path + ".lock"), false);
  const check = async (target: FileLog = log) => [
    reason(await target.verify(first, r0)),
    reason(await target.verify(second, r1)),
    reason(await target.verify(final, r2)),
  ];
  assert.deepEqual(await check(), ["ok", "ok", "ok"]);
  assert.equal((await log.list()).length, 3);
  assert.equal(reason(await log.verify(final, r1)), "receipt-for-another-commitment");
  assert.equal(reason(await log.verify(final, { ...r2, index: 1 })), "log-entry-differs");
  const head = await log.head();
  assert.deepEqual(head, { size: 3, head: r2.entryHash });
  assert.equal(await log.extends(head), true);

  // Tamper with copies of the log.
  const original = readFileSync(log.path, "utf8");
  const [l0, l1, l2] = lines(log.path);
  assert.ok(l0 && l1 && l2);
  const tampered = (name: string, bytes: string) => {
    writeFileSync(file(name), bytes);
    return new FileLog(file(name));
  };
  const edited = tampered("edited.ndjson", original.replace(second.summary, hex("swapped")));
  assert.deepEqual(await check(edited), all("log-entry-changed"));
  await assert.rejects(edited.list(), /log-entry-changed/);
  await assert.rejects(edited.publish(final), /log-entry-changed/);
  const respaced = tampered("respaced.ndjson", original.replace('"index":1', '"index": 1'));
  assert.deepEqual(await check(respaced), all("log-entry-invalid"));
  const removed = tampered("removed.ndjson", [l0, l2, ""].join("\n"));
  assert.deepEqual(await check(removed), all("log-chain-broken"));
  const reordered = tampered("reordered.ndjson", [l0, l2, l1, ""].join("\n"));
  assert.deepEqual(await check(reordered), all("log-chain-broken"));
  // Whole lines cut from the end still form a valid chain. The receipt and the remembered head notice.
  const truncated = tampered("truncated.ndjson", [l0, l1, ""].join("\n"));
  assert.deepEqual(await check(truncated), ["ok", "ok", "log-entry-missing"]);
  assert.equal(await truncated.extends(head), false);
  const torn = tampered("torn.ndjson", original.slice(0, -40));
  assert.deepEqual(await check(torn), all("log-truncated"));
  // A complete, internally valid rewrite with a different middle entry.
  const rewritten = new FileLog(file("rewritten.ndjson"), { clock: () => 1700000000 });
  await rewritten.publish(first);
  await rewritten.publish(other);
  await rewritten.publish(final);
  assert.deepEqual(await check(rewritten), ["ok", "log-entry-differs", "log-entry-differs"]);
  assert.equal(await rewritten.extends(head), false);
  assert.throws(() => parseFileLog(Buffer.from(l0 + "\n" + l0 + "\n")), /log-chain-broken/);

  // Round trip on the static directory.
  const s0 = await site.publish(first);
  const s1 = await site.publish(second);
  const s2 = await site.publish(final);
  assert.deepEqual(await site.publish(second), s1);
  assert.equal(s1.path, recordPathOf(second));
  assert.equal(s2.path, "commitments/" + t.election + "/" + sha(expected) + ".json");
  assert.equal(existsSync(join(site.root, ".lock")), false);
  const checkSite = async (target: StaticDirectory = site) => [
    reason(await target.verify(first, s0)),
    reason(await target.verify(second, s1)),
    reason(await target.verify(final, s2)),
  ];
  assert.deepEqual(await checkSite(), ["ok", "ok", "ok"]);
  assert.equal((await site.list()).length, 3);
  assert.equal(reason(await site.verify(final, s1)), "receipt-for-another-commitment");
  const indexBytes = readFileSync(join(site.root, "index.json"), "utf8");
  const rows = indexBytes.match(/\{"path":[^}]*\}/g) ?? [];
  assert.equal(rows.length, 3);
  const published = readdirSync(site.root, { recursive: true, encoding: "utf8" }).join("\n");
  assert.doesNotMatch(published, /\.tmp|\.lock/);

  // Tamper with copies of the directory.
  const mirror = (name: string) => {
    cpSync(site.root, file(name), { recursive: true });
    return new StaticDirectory(file(name));
  };
  assert.deepEqual(await checkSite(mirror("mirror")), ["ok", "ok", "ok"]);
  const changed = mirror("changed");
  const record = join(changed.root, s1.path);
  rmSync(record);
  writeFileSync(
    record,
    readFileSync(join(site.root, s1.path), "utf8").replace("1700000000", "1700000001"),
  );
  assert.deepEqual(await checkSite(changed), ["ok", "record-changed", "ok"]);
  await assert.rejects(changed.list(), /index-entry-differs/);
  rmSync(record);
  writeFileSync(
    record,
    readFileSync(join(site.root, s1.path), "utf8").replace(second.summary, hex("swapped")),
  );
  assert.deepEqual(await checkSite(changed), ["ok", "record-changed", "ok"]);
  const missing = mirror("missing");
  rmSync(join(missing.root, s2.path));
  assert.deepEqual(await checkSite(missing), ["ok", "ok", "record-missing"]);
  await assert.rejects(missing.list(), /record-missing/);
  writeIndex(site, rows);
  assert.equal(readFileSync(join(site.root, "index.json"), "utf8"), indexBytes);
  const shuffled = mirror("shuffled");
  writeIndex(shuffled, [rows[1], rows[0], rows[2]]);
  assert.deepEqual(await checkSite(shuffled), all("index-not-canonical"));
  const shortened = mirror("shortened");
  const kept = rows.filter((row) => !row.includes(s2.path));
  writeIndex(shortened, kept);
  assert.deepEqual(await checkSite(shortened), ["ok", "ok", "index-entry-missing"]);
  await assert.rejects(shortened.list(), /index-entry-missing/);
  const cut = mirror("cut");
  writeFileSync(join(cut.root, "index.json"), indexBytes.slice(0, -30));
  assert.deepEqual(await checkSite(cut), all("index-invalid"));
  // A crash after the record and before the index is repaired by the retry.
  const crashed = mirror("crashed");
  writeIndex(crashed, kept);
  assert.deepEqual(await crashed.publish(final), { ...s2, location: crashed.root });
  assert.equal((await crashed.list()).length, 3);

  // Fan-out: one unreachable target and one dishonest target do not hide the others.
  const down: Publisher = {
    name: "unreachable",
    kind: "test",
    publish: () => Promise.reject(new Error("connect to /private/secret/path failed")),
  };
  const busy: Publisher = {
    name: "busy",
    kind: "test",
    publish: () => Promise.reject(new Error("publication-target-busy")),
  };
  const lying: Publisher = {
    name: "lying",
    kind: "test",
    publish: (): Promise<PublicationReceipt> =>
      Promise.resolve({ ...s0, anchor: digest(hex("something else")) }),
  };
  const fan = new MultiPublisher([
    new FileLog(file("fan.ndjson"), { name: "log" }),
    down,
    new StaticDirectory(file("fan-site"), { name: "site" }),
    busy,
    lying,
  ]);
  const report = await fan.publish(final);
  assert.equal(report.anchor, anchorOf(final));
  assert.deepEqual([report.published, report.failed], [2, 3]);
  assert.deepEqual(
    report.results.map((r) => [r.target, r.ok ? "published" : r.reason]),
    [
      ["log", "published"],
      ["unreachable", "target-failed"],
      ["site", "published"],
      ["busy", "publication-target-busy"],
      ["lying", "target-returned-another-anchor"],
    ],
  );
  assert.doesNotMatch(JSON.stringify(report), /secret/);
  assert.throws(() => new MultiPublisher([]), /no-publication-target/);
  assert.throws(() => new MultiPublisher([down, down]), /duplicate-target-name/);
  // An abandoned lock stops a writer. It is never broken automatically.
  writeFileSync(file("fan.ndjson.lock"), "");
  await assert.rejects(new FileLog(file("fan.ndjson")).publish(first), /publication-target-busy/);
  rmSync(file("fan.ndjson.lock"));

  // Verify against explicitly selected copies. A report never selects its own targets.
  const inputs = (name: string, pair: typeof pins, retainedBytes: Buffer, recordBytes: Buffer) => {
    const path = file(name + ".summary");
    const recordPath = file(name + ".svt1");
    writeFileSync(path, retainedBytes);
    writeFileSync(recordPath, recordBytes);
    return [pair.definition, pair.election, path, recordPath] as const;
  };
  const approved = inputs("approved", pins, retained, t.valid);
  const different = inputs("different", pins, alternate, t.empty);
  const logSpec = "log:" + file("cli.ndjson");
  const dirSpec = "dir:" + file("cli-site");
  const targets = [logSpec, dirSpec];
  const alias = "log:" + file("cli.ndjson") + "/../cli.ndjson";
  assert.equal(cli("publish", ...approved, logSpec, alias).status, 1);
  assert.equal(existsSync(file("cli.ndjson")), false);
  const run = cli("publish", ...approved, ...targets);
  assert.equal(run.stderr, "");
  assert.equal(run.status, 0);
  assert.deepEqual(found(run.stdout, /"anchor":"([0-9a-f]+)"/g), all(anchorOf(final)));
  const reportPath = file("report.json");
  writeFileSync(reportPath, run.stdout);
  const verify = (...specs: string[]) => cli("verify", ...approved, reportPath, ...specs);
  const verified = verify(...targets);
  assert.equal(verified.status, 0, verified.stderr);
  assert.deepEqual(found(verified.stdout, /"ok":(\w+)/g), ["true", "true"]);
  assert.equal(verify().status, 1);
  assert.equal(verify(dirSpec).status, 1);
  assert.equal(verify(dirSpec, logSpec).status, 1);
  assert.equal(verify(logSpec, logSpec).status, 1);
  assert.equal(cli("verify", ...different, reportPath, ...targets).status, 1);
  writeFileSync(file("edited-report.json"), run.stdout.replace(anchorOf(final), anchorOf(other)));
  assert.equal(cli("verify", ...approved, file("edited-report.json"), ...targets).status, 1);

  // Malformed reports must stop before even the successful receipts are checked.
  function rejectReport(
    reportText: string,
    field: string | RegExp,
    replacement: string,
    ...specs: string[]
  ) {
    const badReport = reportText.replace(field, replacement);
    assert.notEqual(badReport, reportText);
    const path = file("invalid-report.json");
    writeFileSync(path, badReport);
    const refusal = cli("verify", ...approved, path, ...specs);
    assert.equal(refusal.status, 1);
    assert.equal(refusal.stdout, "");
    assert.match(refusal.stderr, /invalid-report/);
  }
  rejectReport(run.stdout, '"published":2', '"published":1', ...targets);
  rejectReport(run.stdout, '"failed":0', '"failed":1', ...targets);

  // Treat receipt locations as labels. Only the two explicit paths can select files.
  const movedReport = run.stdout
    .replaceAll(file("cli-site"), file("absent-site"))
    .replaceAll(file("cli.ndjson"), file("absent.ndjson"));
  writeFileSync(file("moved.json"), movedReport);
  assert.notEqual(movedReport, run.stdout);
  assert.equal(cli("verify", ...approved, file("moved.json"), ...targets).status, 0);

  // A retry returns the original receipts. The lists still contain just one entry.
  const retry = cli("publish", ...approved, ...targets);
  assert.equal(retry.status, 0);
  assert.equal(retry.stdout, run.stdout);
  for (const target of targets) {
    const listed = cli("list", target);
    assert.equal(listed.status, 0);
    assert.deepEqual(found(listed.stdout, /"anchor":"([0-9a-f]+)"/g), [anchorOf(final)]);
    assert.ok(listed.stdout.includes(commitmentJson(final)));
  }
  cpSync(file("cli-site"), file("cli-mirror"), { recursive: true });
  const copy = "dir:" + file("cli-mirror");
  assert.equal(verify(logSpec, copy).status, 0);
  // Even a matching summary digest cannot authorize a corrupted witness signature.
  const wrongDefinition = { ...pins, definition: t.election };
  const wrongElection = { ...pins, election: t.pin };
  const rejectedInputs = [
    inputs("bad-witness", witnessPins, badWitness, w.invalidExtra),
    inputs(
      "wrong-definition",
      wrongDefinition,
      summary(wrongDefinition, entries, t.valid),
      t.valid,
    ),
    inputs("wrong-election", wrongElection, summary(wrongElection, entries, t.valid), t.valid),
    inputs("wrong-head", pins, summary(pins, entries.slice(0, -1), t.valid), t.valid),
    inputs("missing-lf", pins, retained.subarray(0, -1), t.valid),
    inputs("other-tally", pins, retained, t.empty),
    [t.pin.toUpperCase(), t.election, approved[2], approved[3]],
  ];
  const untouched = file("untouched");
  for (const args of rejectedInputs) {
    const bad = cli(
      "publish",
      ...args,
      "log:" + join(untouched, "log"),
      "dir:" + join(untouched, "site"),
    );
    assert.equal(bad.status, 1);
    assert.equal(bad.stdout, "");
    assert.equal(existsSync(untouched), false);
    assert.equal(cli("verify", ...args, reportPath, logSpec, copy).status, 1);
  }

  // An independently published directory has its own timestamp and receipt.
  assert.equal(verify(logSpec, "dir:" + file("mirror")).status, 1);
  assert.equal(verify(logSpec, "dir:" + file("missing")).status, 1);
  writeFileSync(
    file("cli.ndjson"),
    readFileSync(file("cli.ndjson"), "utf8").replace(final.summary, hex("swapped")),
  );
  const refused = verify(...targets);
  assert.equal(refused.status, 1);
  assert.match(refused.stdout, /log-entry-changed/);

  // One unwritable target leaves the other receipt available to check.
  const partialSite = "dir:" + file("partial");
  const partial = cli("publish", ...approved, partialSite, "log:" + join(approved[2], "x"));
  assert.equal(partial.status, 1);
  assert.deepEqual(found(partial.stdout, /"ok":(\w+)/g), ["true", "false"]);
  writeFileSync(file("partial.json"), partial.stdout);
  const partialCheck = cli("verify", ...approved, file("partial.json"), partialSite);
  assert.equal(partialCheck.status, 1);
  assert.deepEqual(found(partialCheck.stdout, /"ok":(\w+)/g), ["true"]);
  rejectReport(partial.stdout, '"ok":false', '"ok":false,"receipt":{}', partialSite);
  rejectReport(partial.stdout, /"reason":"[^"]+"/, '"reason":""', partialSite);

  assert.equal(cli("publish", ...approved).status, 1);
  assert.equal(cli("unknown").status, 1);

  console.log("Verified signed publications, local retries, tamper detection and partial fan-out.");
} finally {
  rmSync(dir, { recursive: true, force: true });
}
