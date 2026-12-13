// Signed, public export evidence from the closed two-ballot replacement fixture.
// The generator keeps its ephemeral authority keys until it receives both file digests.
import assert from "node:assert/strict";
import { spawn, execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { readFileSync } from "node:fs";
import { createInterface } from "node:readline";
import { frame, type Pins } from "../remote/format2/recording.ts";
import { item } from "./helpers.ts";
import { build, consistencyFrom, inclusionFrom, tileSource } from "./reference/log.ts";
import { cbor, sha } from "./results-export-fixture.ts";
import type { fixtureKey } from "./sig/composite.ts";

type Bytes = Uint8Array;
type Row = { entry: Bytes; body: Bytes };
type Kind = "cvr" | "print";
const kinds: Kind[] = ["cvr", "print"];
const driver = "tests/generate-views.ts";
function word(n: number) {
  const b = Buffer.alloc(4);
  b.writeUInt32BE(n);
  return b;
}
const pair = (r: Row) => [frame(r.entry), frame(r.body)];

const unrelated = (n: number) =>
  cbor(["extension", 1n, 0n, Buffer.alloc(32, n), Buffer.alloc(32, n + 1), []]);

const changeFile = (file: Buffer) =>
  file.at(-1) === 10 ? file.subarray(0, -1) : Buffer.concat([file, Buffer.from("\n")]);

export function openTallyPacket(
  history: Bytes,
  note: Bytes,
  stages: Bytes[],
  openings: Bytes[],
  ballots: Row[],
  sum: Row,
  count: Row,
): Buffer {
  const attachments = (parts: Bytes[]) => {
    assert.equal(parts.length, 8);
    return [0, 4].flatMap((i) => [
      frame(item(parts, i)),
      frame(item(parts, i + 1)),
      word(2),
      frame(item(parts, i + 2)),
      frame(item(parts, i + 3)),
    ]);
  };
  return Buffer.concat([
    Buffer.from("SVU1"),
    word(1),
    word(1),
    word(1),
    frame(history),
    frame(note),
    ...pair(sum),
    word(2),
    word(2),
    word(ballots.length),
    ...attachments(stages),
    ...attachments(openings),
    ...ballots.flatMap(pair),
    ...pair(count),
  ]);
}

/** Called by the synthetic generator after writing the election's pins and SVU1. */
export async function signOpenExports(
  code: Bytes,
  prefix: Bytes[],
  note: (entries: Bytes[]) => Bytes,
  canvass: ReturnType<typeof fixtureKey>,
  other: ReturnType<typeof fixtureKey>,
  emit: (parts: Bytes[]) => Promise<void>,
): Promise<void> {
  const digests = readFileSync(0, "utf8").trimEnd().split("\n");
  assert.equal(digests.length, 4);
  for (const hex of digests) assert.match(hex, /^[0-9a-f]{64}$/);
  const context = Buffer.from("sv2/mldsa65-p384-slh192s/export-row");
  function signRow(kind: Kind, digest: Bytes, key: ReturnType<typeof fixtureKey>, empty = false) {
    const fields = [kind, digest];
    const message = Buffer.concat([
      Buffer.from("sv2/id\0"),
      cbor([code, "export-row", 1n, fields]),
    ]);
    const body = cbor([...fields, empty ? [] : [[0n, key.sign(message, context).sig]]]);
    return { entry: cbor(["export-row", 1n, 0n, sha(message), sha(body), fields]), body };
  }
  function proof(base: Bytes[], suffix: Bytes[], offset: number, claimedOffset = offset) {
    const entries = [...base, ...suffix],
      tree = build(entries),
      source = tileSource(tree.tiles);
    const index = base.length + offset;
    return cbor([
      BigInt(base.length + claimedOffset),
      note(entries),
      inclusionFrom(source, index, tree.size),
      consistencyFrom(source, base.length, tree.size),
    ]);
  }
  for (const [i, kind] of kinds.entries()) {
    const digest = Buffer.from(item(digests, 2 * i), "hex");
    const good = signRow(kind, digest, canvass);
    const suffix = [unrelated(73), good.entry, unrelated(75)];
    const badKey = signRow(kind, digest, other),
      empty = signRow(kind, digest, canvass, true);
    const changed = signRow(kind, Buffer.from(item(digests, 2 * i + 1), "hex"), canvass);
    await emit([
      good.entry,
      good.body,
      badKey.entry,
      badKey.body,
      empty.entry,
      empty.body,
      changed.entry,
      changed.body,
      proof(prefix, [good.entry], 0),
      proof(prefix, suffix, 1),
      proof(prefix, suffix, 1, 2),
      proof(prefix.with(0, unrelated(80)), [good.entry], 0),
    ]);
  }
}

export interface OpenExportCase {
  file: Buffer;
  entry: Buffer;
  body: Buffer;
  detached: Buffer;
  witnessed: Buffer;
  later: Buffer;
  wrongKey: Buffer;
  empty: Buffer;
  changed: Buffer;
  changedFile: Buffer;
  wrongPosition: Buffer;
  wrongPrefix: Buffer;
}
export interface OpenElection {
  pins: Pins;
  tally: Buffer;
}
export interface OpenExports extends OpenElection {
  cvr: OpenExportCase;
  print: OpenExportCase;
}

export async function openExportFixture(
  render: (kind: Kind, pins: Pins, tally: Buffer) => Buffer | Promise<Buffer>,
  fixed = false,
): Promise<OpenExports> {
  const child = spawn(
    process.execPath,
    [driver, ...(fixed ? ["--fixed-vectors"] : []), "--open-export"],
    {
      stdio: ["pipe", "pipe", "inherit"],
    },
  );
  const completed = once(child, "close");
  // Pin the entire generator reply, including both pins, the tally, all
  // signed alternative rows and the witnesses' placement proofs.
  const transcript = fixed ? createHash("sha256") : undefined;
  if (transcript) child.stdout.on("data", (chunk: Buffer) => transcript.update(chunk));
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  async function field() {
    const next = await lines.next();
    assert(!next.done, "open export generator stopped before all public fields were written");
    return Buffer.from(next.value, "base64");
  }
  try {
    const pins = {
      definition: (await field()).toString("hex"),
      election: (await field()).toString("hex"),
    };
    const tally = await field();
    const files = {
      cvr: await render("cvr", pins, tally),
      print: await render("print", pins, tally),
    };
    const altered = { cvr: changeFile(files.cvr), print: changeFile(files.print) };
    child.stdin.end(
      kinds
        .flatMap((kind) => [files[kind], altered[kind]].map((file) => sha(file).toString("hex")))
        .join("\n") + "\n",
    );
    const row = (entry: Buffer, body: Buffer) =>
      Buffer.concat([frame(tally), frame(entry), frame(body)]);
    async function evidence(kind: Kind): Promise<OpenExportCase> {
      const entry = await field(),
        body = await field(),
        detached = row(entry, body);
      const nextRow = async () => row(await field(), await field());
      const placement = async () => Buffer.concat([detached, frame(await field())]);
      return {
        file: files[kind],
        entry,
        body,
        detached,
        wrongKey: await nextRow(),
        empty: await nextRow(),
        changed: await nextRow(),
        changedFile: altered[kind],
        witnessed: await placement(),
        later: await placement(),
        wrongPosition: await placement(),
        wrongPrefix: await placement(),
      };
    }
    const cvr = await evidence("cvr"),
      print = await evidence("print");
    assert((await lines.next()).done);
    assert.equal((await completed)[0], 0);
    if (transcript)
      assert.equal(
        transcript.digest("hex"),
        "71342e84b60a77caeb83bfe2d196b3b15dc1d1770a33b75fe4c182df66371582",
      );
    return { pins, tally, cvr, print };
  } finally {
    child.stdin.destroy();
    if (child.exitCode === null) child.kill();
    await completed;
  }
}

export async function substitutedOpenTally(): Promise<OpenElection> {
  return twoStyleElection("--open-unit-substituted");
}

export async function ambiguousOpenTally(): Promise<OpenElection> {
  return twoStyleElection("--open-unit");
}

function twoStyleElection(flag: "--open-unit" | "--open-unit-substituted"): OpenElection {
  const text = execFileSync(process.execPath, [driver, flag], {
    maxBuffer: 32 << 20,
    encoding: "utf8",
  });
  const b = text
    .trimEnd()
    .split("\n")
    .map((s) => Buffer.from(s, "base64"));
  const row = (i: number) => ({ entry: item(b, i), body: item(b, i + 1) });
  return {
    pins: { definition: item(b, 0).toString("hex"), election: item(b, 1).toString("hex") },
    tally: openTallyPacket(
      item(b, 2),
      item(b, 40),
      b.slice(9, 17),
      b.slice(17, 25),
      [row(25), row(27)],
      row(36),
      row(38),
    ),
  };
}
