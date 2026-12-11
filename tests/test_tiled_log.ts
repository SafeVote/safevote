// At every append, independently rebuild all tiles and entry bundles. Verify
// the checkpoint signature with the pinned test key before comparing its root.
import assert from "node:assert/strict";
import { generateKeyPairSync, sign, verify } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createCheckpointSigner } from "../remote/format2/checkpoint.ts";
import { prepareCheckpointPorts } from "../remote/format2/checkpoint-ports.ts";
import { openCountSignerCheckpoint } from "../remote/format2/count-signer-checkpoint.ts";
import { openCheckpointWitness } from "../publication/checkpoint-witness.ts";
import { openTiledLog } from "../publication/tiled-log.ts";
import {
  build,
  consistencyFrom,
  entriesPath,
  printNote,
  readCheckpoint,
  readNote,
  tilePath,
} from "./reference/log.ts";
import { item } from "./helpers.ts";

const root = await mkdtemp(join(tmpdir(), "safevote-public-log-"));
const directory = join(root, "public");
const origin = "test.example/vote";
const keys = generateKeyPairSync("ed25519");
const entries: Buffer[] = [];
let down = false;
let issued = 0;
const options = {
  directory,
  journal: join(root, "state.sqlite"),
  origin,
  async signCheckpoint(text: Buffer) {
    if (down) throw Error("signer unavailable");
    issued++;
    return Buffer.from(
      printNote({
        text: Uint8Array.from(text),
        lines: [
          { name: origin, id: Buffer.alloc(4, 7), signature: sign(null, text, keys.privateKey) },
        ],
      }),
    );
  },
};
let publisher = await openTiledLog(options);
try {
  assert.deepEqual(publisher.head(), {
    size: 0,
    root: Buffer.from(build([]).root).toString("hex"),
    note: Buffer.alloc(0),
  });
  assert.deepEqual(publisher.proofFrom(0), []);
  assert.throws(() => publisher.proofFrom(1), /log.consistency/);
  for (let i = 0; i < 259; i++) {
    const entry = i === 0 ? Buffer.alloc(0) : Buffer.from("public test row " + i);
    if (i === 127) {
      const before = await readFile(join(directory, "checkpoint"));
      down = true;
      await assert.rejects(publisher.append(i, entry), /signer unavailable/);
      assert.deepEqual(await readFile(join(directory, "checkpoint")), before);
      publisher.close();
      publisher = await openTiledLog(options);
      await assert.rejects(publisher.append(i, Buffer.of(0)), /log.conflict/);
      down = false;
      assert.equal((await publisher.resume()).size, i + 1);
    }
    const reported = await publisher.append(i, entry);
    entries.push(entry);
    const ref = build(entries);
    const note = readNote(await readFile(join(directory, "checkpoint")));
    assert(verify(null, note.text, keys.publicKey, item(note.lines, 0).signature));
    const head = readCheckpoint(note.text);
    assert.equal(head.origin, origin);
    assert.equal(head.size, ref.size);
    assert.equal(reported.size, ref.size);
    assert.equal(reported.root, Buffer.from(ref.root).toString("hex"));
    assert.deepEqual(Buffer.from(head.root), Buffer.from(ref.root));
    for (const tile of ref.tiles) {
      const path = tilePath(tile.level, tile.index, tile.hashes.length / 32);
      assert.deepEqual(await readFile(join(directory, path)), Buffer.from(tile.hashes));
    }
    for (const bundle of ref.bundles)
      assert.deepEqual(
        await readFile(join(directory, entriesPath(bundle.index, bundle.width))),
        Buffer.from(bundle.data),
      );
    if (i === 256) {
      publisher.close();
      publisher = await openTiledLog(options);
      for (const prior of [0, 1, 3, 127, 128, 129, 255, 256, 257]) {
        const proof = publisher.proofFrom(prior);
        assert.deepEqual(
          proof,
          consistencyFrom(ref.hashes, prior, ref.size).map((bytes) => Buffer.from(bytes)),
        );
      }
    }
  }
  assert.equal(issued, entries.length);
  const advanced = publisher.head();
  assert.equal((await publisher.append(0, item(entries, 0))).size, 1);
  assert.deepEqual(await readFile(join(directory, "checkpoint")), advanced.note);
  await assert.rejects(publisher.append(0, Buffer.of(1)), /log.conflict/);
  await assert.rejects(publisher.append(advanced.size + 1, Buffer.of(0)), /log.consistency/);
  assert.throws(() => publisher.proofFrom(advanced.size + 1), /log.consistency/);
  await assert.rejects(openTiledLog({ ...options, origin: "another.example" }), /log.scope/);

  const partial = join(directory, entriesPath(1, 3));
  const correct = await readFile(partial);
  await writeFile(partial, Buffer.concat([correct, Buffer.of(0, 0)]));
  await assert.rejects(publisher.append(advanced.size, Buffer.of(1)), /log.tile/);
  assert.deepEqual(await readFile(join(directory, "checkpoint")), advanced.note);
  await writeFile(partial, correct);
  assert.equal((await publisher.resume()).size, advanced.size + 1);
  const anchor = openCountSignerCheckpoint(join(root, "anchor.sqlite"), true);
  const intake = createCheckpointSigner(),
    signer = createCheckpointSigner();
  const name = "witness.example/test";
  const roster = { origin, intakeKey: intake.publicKey, name, signer, now: () => 1900000020 };
  const witnessPath = join(root, "witness.sqlite");
  let witness = openCheckpointWitness(witnessPath, anchor, roster, true);
  let interrupt = false;
  const certified = await openTiledLog({
    directory: join(root, "hybrid-log"),
    journal: join(root, "hybrid-state.sqlite"),
    origin,
    async signCheckpoint(text, proofFrom) {
      const retained = await witness.resume();
      if (retained && Buffer.from(readNote(retained).text).equals(text)) return retained;
      const intakeTime = 1900000010;
      const plan = await prepareCheckpointPorts({
        mode: "test",
        origin,
        text,
        intake: { signer: intake, signedAt: intakeTime },
        witnesses: [{ name, signer, signedAt: roster.now() }],
      });
      const note = await witness.cosign({
        text,
        intakeTime,
        intakeSignature: await plan.sign(0),
        proof: proofFrom(witness.lastSize()),
      });
      if (interrupt) throw Error("lost witness reply");
      return note;
    },
  });
  try {
    const first = await certified.append(0, Buffer.of(1));
    assert.equal(readNote(first.note).lines.length, 2);
    witness.close();
    witness = openCheckpointWitness(witnessPath, anchor, roster);
    assert.equal(witness.lastSize(), 1);
    interrupt = true;
    await assert.rejects(certified.append(1, Buffer.of(2)), /lost witness reply/);
    assert.equal(certified.head().size, 1);
    assert.equal(witness.lastSize(), 2);
    witness.close();
    witness = openCheckpointWitness(witnessPath, anchor, roster);
    const second = await certified.resume();
    assert.equal(second.size, 2);
    assert.deepEqual(second.note, await witness.resume());
    assert.deepEqual(await readFile(join(root, "hybrid-log", "checkpoint")), second.note);
  } finally {
    certified.close();
    witness.close();
    anchor.close();
  }
} finally {
  publisher.close();
  await rm(root, { recursive: true, force: true });
}
console.log(
  "Each of 259 signed heads, all its published tiles and bundles, recovery and cross-tile proofs matched full replay.",
);
