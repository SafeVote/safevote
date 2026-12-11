// Independently check general voting quorums, then exercise the narrower
// local producer against the same frozen election and actual signer store.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { hash } from "node:crypto";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runPublicVerifier } from "../clients/typescript/public-input.ts";
import { prepareCanvassClose, prepareVotingClose } from "../remote/format2/close.ts";
import { openCountSignerCheckpoint } from "../remote/format2/count-signer-checkpoint.ts";
import { frame, verifyHead } from "../remote/format2/recording.ts";
import { openVotingSigner } from "../remote/format2/voting-signer.ts";
import { parseDefinitionLines } from "./definition-fixture.ts";
import { item } from "./helpers.ts";
import { recorder } from "./recorder-crash.ts";

async function roster(dir: string, threshold: 1 | 2) {
  const fields = parseDefinitionLines(
    execFileSync(
      process.execPath,
      ["tests/generate-views.ts", "--voting-key-roster", String(threshold)],
      {
        encoding: "utf8",
      },
    ),
  );
  assert.equal(fields.length, 13);
  const pins = {
    definition: item(fields, 0).toString("hex"),
    election: item(fields, 1).toString("hex"),
  };
  const history = item(fields, 2);
  const frozen = { ...(await verifyHead(pins, history)), history };
  const statement = await prepareVotingClose(pins, history);
  const signed = (n: number) => ({ entry: item(fields, n), body: item(fields, n + 1) });
  const first = signed(7),
    second = signed(9),
    joint = signed(11);
  // Both public keys really are enrolled. The second signature alone is
  // valid at threshold one, and both together satisfy threshold two.
  await prepareCanvassClose(pins, history, joint);
  for (const row of [first, second]) {
    const check = prepareCanvassClose(pins, history, row);
    if (threshold === 1) await check;
    else await assert.rejects(check, { message: "close.quorum" });
  }

  const path = join(dir, "threshold-" + threshold);
  const db = await recorder(path, pins, frozen);
  const checkpoint = openCountSignerCheckpoint(path + ".checkpoint", true);
  const file = path + ".slot";
  const { authority, ledger } = db;
  let calls = 0;
  try {
    await db.bind(frozen, ledger);
    const writer = authority.snapshot().writer;
    const open = (keyDigest: string) =>
      openVotingSigner(
        file,
        checkpoint,
        { authority, ledger, writer, pins, frozen, mode: "rehearsal", keyDigest },
        async (request) => {
          calls++;
          assert.deepEqual(request, statement);
          return first;
        },
        true,
      );

    // Witness record keys 0 and 1, witness row key 0 and canvass record key 0.
    const keys = fields.slice(3, 7).map((key) => hash("sha256", key));
    assert.equal(new Set(keys).size, 4);
    function check(input: Buffer, refusal?: string, mode = "test") {
      const result = runPublicVerifier(
        ".lake/build/bin/safevote",
        ["prepare-enrolled-voting-close", mode, pins.definition, pins.election],
        input,
      );
      assert.ifError(result.error);
      assert.equal(result.signal, null);
      assert.equal(result.stderr.length, 0);
      assert.equal(result.status, refusal ? 1 : 0);
      const response = refusal
        ? "refuse " + refusal
        : JSON.stringify({ statement: statement.toString("base64") });
      assert.equal(result.stdout.toString(), response + "\n");
    }
    for (const [i, key] of keys.entries()) {
      const allowed = threshold === 1 && i === 0;
      const input = Buffer.concat([Buffer.from(key, "hex"), frame(history)]);
      check(input, allowed ? undefined : "row.signature");
      if (allowed) {
        check(input, "invalid-arguments", "live");
        check(input.subarray(0, 31), "invalid-wire");
        check(input.subarray(0, -1), "invalid-wire");
        check(Buffer.concat([input, Buffer.of(0)]), "invalid-wire");
        continue;
      }
      await assert.rejects(open(key), { message: "row.signature" });
      assert(!existsSync(file));
      assert.equal(checkpoint.snapshot(), null);
      assert.equal(ledger.snapshot().serial, 0);
      assert.equal(calls, 0);
    }
    if (threshold === 1) {
      const signer = await open(item(keys, 0));
      try {
        const canvass = await db.prepare(frozen, ledger, "rehearsal", signer.sign);
        assert.deepEqual(canvass, await prepareCanvassClose(pins, history, first));
        assert.equal(calls, 1);
      } finally {
        signer.close();
      }
    }
  } finally {
    checkpoint.close();
    db.close();
  }
}

const dir = mkdtempSync(join(tmpdir(), "sv-voting-roster-"));
try {
  await roster(dir, 1);
  await roster(dir, 2);
  console.log(
    "Two signed voting rosters verified. Only record key zero at threshold one reached the signer.",
  );
} finally {
  rmSync(dir, { recursive: true, force: true });
}
