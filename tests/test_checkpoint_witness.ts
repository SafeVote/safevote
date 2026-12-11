// Exercise a separate, restarted witness using independently built RFC 9162 trees.
import assert from "node:assert/strict";
import { copyFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { createCheckpointSigner } from "../remote/format2/checkpoint.ts";
import { prepareCheckpointPorts } from "../remote/format2/checkpoint-ports.ts";
import { openCountSignerCheckpoint } from "../remote/format2/count-signer-checkpoint.ts";
import { openCheckpointWitness, type WitnessProposal } from "../publication/checkpoint-witness.ts";
import { build, consistencyFrom, printCheckpoint, readNote } from "./reference/log.ts";

const origin = "log.example/tiles";
const name = "witness.example/independent";
const intakeTime = 1900000010;
const now = () => 1900000020;

async function main() {
  const dir = mkdtempSync(join(tmpdir(), "safevote-witness-"));
  try {
    const store = join(dir, "witness.sqlite");
    const pin = join(dir, "anchor.sqlite");
    const oldCopy = join(dir, "prior.sqlite");
    const intake = createCheckpointSigner();
    const witness = createCheckpointSigner();
    let calls = 0;
    let interrupted = false;
    const roster = {
      origin,
      name,
      intakeKey: intake.publicKey,
      now,
      signer: {
        publicKey: witness.publicKey,
        async sign(bytes: Uint8Array) {
          calls++;
          if (interrupted) throw Error("simulated-interruption");
          return witness.sign(bytes);
        },
      },
    };
    const entries = Array.from({ length: 258 }, (_, i) => Buffer.from(`entry ${i}`));
    const fixture = async (rows: readonly Uint8Array[], old: number) => {
      const tree = build(rows);
      const text = printCheckpoint({ origin, size: tree.size, root: tree.root, extensions: [] });
      const plan = await prepareCheckpointPorts({
        mode: "test",
        origin,
        text,
        intake: { signer: intake, signedAt: intakeTime },
        witnesses: [{ name, signer: witness, signedAt: now() }],
      });
      const proposal: WitnessProposal = {
        text,
        intakeTime,
        intakeSignature: await plan.sign(0),
        proof: consistencyFrom(tree.hashes, old, tree.size),
      };
      return { plan, proposal };
    };
    // The first process exits after releasing a genuinely signed checkpoint.
    // Only the independently retained anchor and witness file survive restart.
    const first = await fixture(entries.slice(0, 256), 0);
    const child = spawnSync(
      process.execPath,
      [
        fileURLToPath(import.meta.url),
        "--first",
        store,
        pin,
        ...[
          intake.publicKey,
          witness.publicKey,
          first.proposal.text,
          first.proposal.intakeSignature,
          await first.plan.sign(1),
        ].map((bytes) => Buffer.from(bytes).toString("hex")),
      ],
      { encoding: "utf8", timeout: 60000 },
    );
    assert.equal(child.status, 0, child.stderr);
    const anchor = openCountSignerCheckpoint(pin);
    const reopen = () => openCheckpointWitness(store, anchor, roster);
    let live = reopen();
    try {
      assert.equal(live.lastSize(), 256);
      assert(
        Buffer.from(readNote(await live.cosign(first.proposal)).text).equals(first.proposal.text),
      );
      assert.equal(calls, 0);
      live.close();
      copyFileSync(store, oldCopy);
      live = reopen();
      const next = (await fixture(entries.slice(0, 257), 256)).proposal;
      const fork = (await fixture([...entries.slice(0, 255), Buffer.from("fork")], 0)).proposal;
      const longerFork = (
        await fixture([Buffer.from("another genesis"), ...entries.slice(1, 257)], 256)
      ).proposal;
      const shorter = (await fixture(entries.slice(0, 253), 0)).proposal;
      const later = (await fixture(entries, 257)).proposal;
      const invalid = Buffer.from(next.intakeSignature);
      invalid[1] = (invalid[1] ?? 0) ^ 1;
      await assert.rejects(live.cosign({ ...next, proof: [] }), /log\.consistency/);
      await assert.rejects(live.cosign({ ...next, proof: [Buffer.alloc(32)] }), /log\.consistency/);
      await assert.rejects(live.cosign({ ...next, intakeSignature: invalid }));
      await assert.rejects(live.cosign(fork), /close\.conflict/);
      await assert.rejects(live.cosign(longerFork), /log\.consistency/);
      await assert.rejects(live.cosign(shorter), /log\.consistency/);
      assert.equal(calls, 0);
      // Signer interruption leaves a durable commitment to this exact candidate.
      interrupted = true;
      await assert.rejects(live.cosign(next), /simulated-interruption/);
      live.close();
      live = reopen();
      assert.equal(live.lastSize(), 256);
      await assert.rejects(live.cosign(later), /witness-signature-pending/);
      interrupted = false;
      const note = await live.resume();
      assert(note);
      assert.equal(live.lastSize(), 257);
      assert(Buffer.from(readNote(note).text).equals(next.text));
      assert.deepEqual(await live.cosign({ ...next, proof: [] }), note);
      await assert.rejects(live.cosign({ ...next, proof: [Buffer.alloc(32)] }));
      assert.equal(calls, 2);
      live.close();
      live = reopen();
      assert.deepEqual(await live.cosign(next), note);
      await assert.rejects(live.cosign(first.proposal), /log\.consistency/);
      assert.equal(calls, 2);
      const alternative = (
        await fixture([...entries.slice(0, 257), Buffer.from("alternate last leaf")], 257)
      ).proposal;
      const rival = reopen();
      try {
        const outcomes = await Promise.allSettled([live.cosign(later), rival.cosign(alternative)]);
        assert.equal(outcomes.filter((r) => r.status === "fulfilled").length, 1);
        for (const [i, result] of outcomes.entries()) {
          if (result.status === "fulfilled") {
            assert(
              Buffer.from(readNote(result.value).text).equals(
                i === 0 ? later.text : alternative.text,
              ),
            );
          }
        }
      } finally {
        rival.close();
      }
      assert.equal(calls, 3);
      assert.equal(live.lastSize(), 258);
      assert.throws(() => openCheckpointWitness(oldCopy, anchor, roster), /witness-state-mismatch/);
      assert.throws(
        () => openCheckpointWitness(store, anchor, { ...roster, origin: "log.example/other" }),
        /witness-state-mismatch/,
      );
    } finally {
      live.close();
      anchor.close();
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  console.log(
    "Restarted witness cosigned across a 256-leaf boundary, refused conflicting heads and recovered its pending signed request.",
  );
}

if (process.argv[2] === "--first") {
  const [store, pin, pk, member, text, logSignature, sig] = process.argv.slice(3);
  assert(store && pin && pk && member && text && logSignature && sig);
  const anchor = openCountSignerCheckpoint(pin, true);
  const live = openCheckpointWitness(
    store,
    anchor,
    {
      origin,
      name,
      intakeKey: Buffer.from(pk, "hex"),
      now,
      signer: {
        publicKey: Buffer.from(member, "hex"),
        sign: () => Promise.resolve(Buffer.from(sig, "hex")),
      },
    },
    true,
  );
  try {
    assert.equal(live.lastSize(), 0);
    assert.equal(await live.resume(), undefined);
    await live.cosign({
      text: Buffer.from(text, "hex"),
      intakeTime,
      intakeSignature: Buffer.from(logSignature, "hex"),
      proof: [],
    });
  } finally {
    live.close();
    anchor.close();
  }
} else {
  await main();
}
