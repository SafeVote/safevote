// Fault model: someone with write access to a publication target edits, removes,
// reorders or truncates what was published, one of several targets is down, or a
// caller tries to publish something other than the fixed public shape. Synthetic
// digests only. Everything is written under a temporary directory and removed.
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
import type { Commitment, Digest } from "./commitment.ts";
import {
  anchorOf,
  commitmentJson,
  decodeCommitment,
  digest,
  encodeCommitment,
  encodedLength,
  fromElectionPin,
  fromFinalManifest,
  fromLiveStatement,
  parseCommitment,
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

try {
  // The three stages, built from the digests the existing pipeline produces.
  const pin = hex("pin");
  const manifest = {
    kind: "safevote-final-1",
    pin,
    close: hex("close"),
    recordHash: hex("record"),
    commitment: sha("SafeVote/final-1\0", Buffer.from(pin + hex("close") + hex("record"), "hex")),
  };
  const statement = [
    ["sv-live-1", pin, "1", "live", "7", hex("head"), hex("nonce"), ""],
    hex("live close"),
    hex("board"),
    "5",
  ];
  const opened = fromElectionPin(pin);
  const checkpoint = fromLiveStatement(statement);
  const final = fromFinalManifest(manifest);
  assert.deepEqual(opened, {
    format: "safevote-publication-1",
    stage: "opened",
    pin,
    position: 0,
    digest: pin,
  });
  // The same message the witnesses sign in remote/witness-state.ts.
  assert.equal(checkpoint.digest, sha("SafeVote/live-1\0", JSON.stringify(statement)));
  assert.equal(checkpoint.position, 7);
  // The same commitment deploy/commitment.ts computes. Nothing is re-hashed.
  assert.equal(final.digest, manifest.commitment);
  assert.throws(
    () => fromFinalManifest({ ...manifest, recordHash: hex("another record") }),
    /manifest-commitment-mismatch/,
  );
  assert.throws(() => fromFinalManifest({ ...manifest, note: "x" }), /invalid-manifest/);
  assert.throws(() => fromLiveStatement([...statement, "extra"]), /invalid-statement/);
  assert.throws(
    () => fromLiveStatement([statement[0], statement[1], statement[2], "8"]),
    /invalid-statement/,
  );

  // Canonical bytes: fixed length, independently recomputed, reversible, domain separated.
  const position = Buffer.alloc(4);
  position.writeUInt32BE(7);
  const expected = Buffer.concat([
    Buffer.from("SafeVote/publication-1\0"),
    Buffer.from([2]),
    Buffer.from(pin, "hex"),
    position,
    Buffer.from(checkpoint.digest, "hex"),
  ]);
  assert.equal(encodedLength, 92);
  assert.deepEqual(encodeCommitment(checkpoint), expected);
  assert.equal(anchorOf(checkpoint), sha(expected));
  for (const c of [opened, checkpoint, final])
    assert.deepEqual(decodeCommitment(encodeCommitment(c)), c);
  assert.notEqual(anchorOf(opened), anchorOf({ ...opened, stage: "final" }));
  assert.throws(() => decodeCommitment(expected.subarray(1)), /invalid-encoding/);

  // Only the fixed public shape passes. A static check first, then the runtime gate.
  // @ts-expect-error An arbitrary string is not a digest.
  const unbranded: Digest = "alice@example.test";
  // @ts-expect-error A commitment has no field for anything about a voter.
  const widened: Commitment = { ...final, voter: unbranded };
  const rejected: unknown[] = [
    widened,
    { ...final, choices: [1, 0] },
    { ...final, digest: final.digest.toUpperCase() },
    { ...final, digest: final.digest.slice(2) },
    { ...final, pin: "alice@example.test" },
    { ...final, position: 1 },
    { ...checkpoint, position: 1.5 },
    { ...checkpoint, position: -1 },
    { ...checkpoint, position: "7" },
    { ...checkpoint, position: 2 ** 32 },
    { ...opened, digest: hex("not the pin") },
    { ...final, stage: "ballot" },
    { ...final, format: "safevote-publication-2" },
    { format: final.format, stage: final.stage, pin: final.pin, position: 0 },
    Object.assign(Object.create({ voter: "inherited" }), final),
    [final],
    commitmentJson(final),
    null,
  ];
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
  const r0 = await log.publish(opened);
  const r1 = await log.publish(checkpoint);
  const r2 = await log.publish(final);
  const logged = [r0, r1, r2];
  assert.deepEqual(await log.publish(checkpoint), r1);
  assert.deepEqual(
    logged.map((r) => r.index),
    [0, 1, 2],
  );
  assert.equal(r1.anchor, anchorOf(checkpoint));
  assert.equal(existsSync(log.path + ".lock"), false);
  const check = async (target: FileLog = log) => [
    reason(await target.verify(opened, r0)),
    reason(await target.verify(checkpoint, r1)),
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
  const edited = tampered("edited.ndjson", original.replace(checkpoint.digest, hex("swapped")));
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
  const other = fromLiveStatement([statement[0], hex("another close"), statement[2], "5"]);
  const rewritten = new FileLog(file("rewritten.ndjson"), { clock: () => 1700000000 });
  await rewritten.publish(opened);
  await rewritten.publish(other);
  await rewritten.publish(final);
  assert.deepEqual(await check(rewritten), ["ok", "log-entry-differs", "log-entry-differs"]);
  assert.equal(await rewritten.extends(head), false);
  assert.throws(() => parseFileLog(Buffer.from(l0 + "\n" + l0 + "\n")), /log-chain-broken/);

  // Round trip on the static directory.
  const s0 = await site.publish(opened);
  const s1 = await site.publish(checkpoint);
  const s2 = await site.publish(final);
  assert.deepEqual(await site.publish(checkpoint), s1);
  assert.equal(s1.path, recordPathOf(checkpoint));
  assert.equal(existsSync(join(site.root, ".lock")), false);
  const checkSite = async (target: StaticDirectory = site) => [
    reason(await target.verify(opened, s0)),
    reason(await target.verify(checkpoint, s1)),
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
    readFileSync(join(site.root, s1.path), "utf8").replace(checkpoint.digest, hex("swapped")),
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
  await assert.rejects(new FileLog(file("fan.ndjson")).publish(opened), /publication-target-busy/);
  rmSync(file("fan.ndjson.lock"));

  // Command line: publish to two places, re-check, check a mirror, notice a change.
  writeFileSync(file("manifest.json"), JSON.stringify(manifest));
  writeFileSync(file("certificate.json"), JSON.stringify([statement, [["1", "00"]]]));
  const targets = ["log:" + file("cli.ndjson"), "dir:" + file("cli-site")];
  const run = cli("publish", "final", file("manifest.json"), ...targets);
  assert.equal(run.stderr, "");
  assert.equal(run.status, 0);
  assert.deepEqual(found(run.stdout, /"anchor":"([0-9a-f]+)"/g), all(anchorOf(final)));
  writeFileSync(file("report.json"), run.stdout);
  assert.equal(cli("publish", "opened", pin, ...targets).status, 0);
  assert.equal(cli("publish", "checkpoint", file("certificate.json"), ...targets).status, 0);
  const verified = cli("verify", file("report.json"));
  assert.equal(verified.status, 0);
  assert.deepEqual(found(verified.stdout, /"ok":(\w+)/g), ["true", "true"]);
  const listed = cli("list", "log:" + file("cli.ndjson"));
  assert.deepEqual(found(listed.stdout, /"stage":"(\w+)"/g), ["final", "opened", "checkpoint"]);
  const listedSite = cli("list", "dir:" + file("cli-site"));
  assert.deepEqual(found(listedSite.stdout, /"stage":"(\w+)"/g), ["checkpoint", "final", "opened"]);
  cpSync(file("cli-site"), file("cli-mirror"), { recursive: true });
  assert.equal(cli("verify", file("report.json"), "dir:" + file("cli-mirror")).status, 0);
  // Another directory published at another time is a different record, with its own receipt.
  assert.equal(cli("verify", file("report.json"), "dir:" + file("mirror")).status, 1);
  assert.equal(cli("verify", file("report.json"), "dir:" + file("missing")).status, 1);
  writeFileSync(
    file("cli.ndjson"),
    readFileSync(file("cli.ndjson"), "utf8").replace(final.digest, hex("swapped")),
  );
  const refused = cli("verify", file("report.json"));
  assert.equal(refused.status, 1);
  assert.match(refused.stdout, /log-entry-changed/);
  // One target cannot be written. The other still publishes and the exit status says so.
  const partial = cli(
    "publish",
    "opened",
    pin,
    "dir:" + file("partial"),
    "log:" + file("manifest.json", "x"),
  );
  assert.equal(partial.status, 1);
  assert.deepEqual(found(partial.stdout, /"ok":(\w+)/g), ["true", "false"]);
  writeFileSync(file("bad.json"), JSON.stringify({ ...manifest, voter: "alice@example.test" }));
  const bad = cli("publish", "final", file("bad.json"), ...targets);
  assert.equal(bad.status, 1);
  assert.equal(bad.stdout, "");
  assert.equal(bad.stderr, "Publication stopped: invalid-manifest\n");
  assert.equal(cli("publish", "final", file("manifest.json")).status, 1);
  assert.equal(cli("unknown").status, 1);

  console.log(
    "Publication round trips, tamper detection on both targets, partial fan-out and fixed-shape rejection passed.",
  );
} finally {
  rmSync(dir, { recursive: true, force: true });
}
