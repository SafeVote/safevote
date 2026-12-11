// Two witnessed prefixes of one test log. A final public, noncritical row
// consumes space without changing the voter's credential, revision or ballot.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { signWithCheckpointPorts } from "../remote/format2/checkpoint.ts";
import { propose, verifyHead } from "../remote/format2/recording.ts";
import { electionService } from "../remote/format2/service.ts";
import { startVoterServer } from "../remote/format2/voter-server.ts";
import { holderTransport } from "../scripts/dev/holder-transport.ts";
import { voterTransport } from "../ui/format2-voter/transport.ts";
import { openSqliteCustody } from "../remote/format2/sqlite-custody.ts";
import { openRecordingStore } from "../remote/format2/store.ts";
import { frameAdmissions } from "./amended-fixture.ts";
import { item } from "./helpers.ts";
import type { signedRollFixture } from "./measure-poll-roll.ts";
import { encode } from "./reference/cbor.ts";
import { printCheckpoint, treeHash } from "./reference/log.ts";

function filler(index: number, size: number): Buffer {
  const id = Buffer.alloc(32);
  id.writeUInt32BE(index);
  const row = encode({ depth: 16, size: 65535 }, ["padding", 1n, 0n, id, id, [Buffer.alloc(size)]]);
  assert(row.ok);
  return Buffer.from(row.bytes);
}

export async function checkAdmissionCapacity(
  fixture: Awaited<ReturnType<typeof signedRollFixture>>,
): Promise<void> {
  const { pins, view, ballots, checkpointKeys: keys } = fixture;
  const { rules, leaves } = view;
  const { submission, tracker } = item(ballots, 0);
  const entries = [...rules.entries];
  async function witnessed() {
    const text = printCheckpoint({
      origin: keys.origin,
      size: entries.length,
      root: treeHash(entries),
      extensions: [],
    });
    const signedAt = keys.now();
    const note = await signWithCheckpointPorts({
      mode: "test",
      origin: keys.origin,
      text,
      intake: { signer: keys.intake, signedAt },
      witnesses: [{ signer: keys.witness, name: keys.name, signedAt }],
    });
    return frameAdmissions({ ...view, rules: { ...rules, entries, note: Buffer.from(note) } });
  }
  // Leave approximately 1 KiB of the 4 MiB projected payload budget.
  // SVA1 framing and the separately capped definition are outside that budget.
  let remaining =
    (4 << 20) -
    1024 -
    [rules.head, rules.lock, rules.note, ...rules.ceremony, ...entries, ...leaves.flat()].reduce(
      (sum, field) => sum + field.length,
      0,
    );
  const rowSize = 60_000;
  const overhead = filler(0, 1024).length - 1024;
  while (remaining > rowSize) {
    const row = filler(entries.length, rowSize - overhead);
    entries.push(row);
    remaining -= row.length;
  }
  const before = await witnessed();
  const candidate = await propose(pins, before, submission);
  assert.equal(candidate.tracker, tracker.toString("hex"));
  assert(remaining > overhead + 256);
  entries.push(filler(entries.length, remaining - overhead));
  const full = await witnessed();
  const head = await verifyHead(pins, full);
  assert.equal(head.size, candidate.position + 1);
  const folder = mkdtempSync(join(tmpdir(), "sv-admission-space-"));
  const writer = "supervisor";
  try {
    const authority = openSqliteCustody(join(folder, "reservation.sqlite"), pins, { writer, head });
    try {
      const store = await openRecordingStore(
        join(folder, "primary.sqlite"),
        pins,
        full,
        undefined,
        { writer, authority },
      );
      try {
        const initial = authority.snapshot();
        let calls = 0;
        const sign = async () => {
          calls++;
          throw Error("unexpected-checkpoint");
        };
        await assert.rejects(store.record(head, submission, sign), { message: "limits.exceeded" });
        const { voter } = electionService(store, sign);
        const app = await startVoterServer({ pins, voter });
        try {
          const browser = voterTransport(async (path, request) => {
            const response = await fetch(app.origin + path, {
              ...request,
              headers: { ...request.headers, origin: app.origin },
            });
            assert.equal(response.status, 422);
            assert.deepEqual(await response.clone().json(), { error: "cast-rejected" });
            return response;
          });
          await assert.rejects(browser.cast(pins, head, submission), {
            message: "invalid-response",
          });
          await assert.rejects(holderTransport(app.origin).cast(pins, head, submission), {
            message: "invalid-response",
          });
        } finally {
          await app.close();
        }
        assert.equal(await store.resume(sign), undefined);
        assert.deepEqual(authority.snapshot(), initial);
        const after = await store.head();
        assert.equal(after.size, head.size);
        assert.equal(after.root, head.root);
        assert(after.history.equals(full));
        assert.equal(calls, 0);
      } finally {
        store.close();
      }
    } finally {
      authority.close();
    }
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}
