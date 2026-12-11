// The terminal starts a fresh worker for every private presentation and review.
// Only the voter device receives the statement. Intake checks the finished proofs.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { mock } from "node:test";
import { Worker } from "node:worker_threads";
import { openRehearsal } from "../scripts/dev/election.ts";
import { holderDraft } from "../scripts/dev/holder-draft.ts";
import { readPresentation } from "../ui/draft/session.ts";
import { amendmentPractice, draftFixture } from "./draft-fixture.ts";

const unexpected = async () => assert.fail("refused assignment reached signer");
const path = "build/wasm/draft.wasm";
const binary = readFileSync(path);
const client = holderDraft(binary);
binary.fill(0);
const dir = mkdtempSync(join(tmpdir(), "sv-holder-draft-"));
try {
  const poll = await openRehearsal(join(dir, "record.sqlite"));
  try {
    const pins = {
      pin: Buffer.from(poll.pins.definition, "hex"),
      code: Buffer.from(poll.pins.election, "hex"),
    };
    const input = { ...pins, ...poll.voter, evidence: poll.initial.history };
    const shown = await client.present(input);
    const { root, size, ballot } = readPresentation(shown);
    assert.equal(root, poll.initial.root);
    assert.equal(size, poll.initial.size);
    assert.equal(ballot.revision, "1");
    assert.deepEqual(await client.present(input, input.evidence), shown);

    await assert.rejects(
      client.prepare({ ...input, handle: Buffer.alloc(32) }, "yes", unexpected),
      /ballot\.handle/,
    );
    await assert.rejects(client.present(input, new Uint8Array()), /invalid-wire/);
    await assert.rejects(
      client.prepare({ ...input, code: Buffer.alloc(32) }, "yes", unexpected),
      /lock\.code/,
    );

    // Interrupt only once the checked seed has reached the real worker.
    const controller = new AbortController();
    const interrupted = holderDraft(readFileSync(path), controller.signal);
    const cancelled = { name: "AbortError" };
    // oxlint-disable-next-line typescript/unbound-method -- Forward the worker as the original receiver.
    const post = Worker.prototype.postMessage;
    const dispatch = mock.method(
      Worker.prototype,
      "postMessage",
      function (this: Worker, ...args: Parameters<typeof post>) {
        post.apply(this, args);
        controller.abort();
      },
    );
    try {
      await assert.rejects(interrupted.prepare(input, "yes", unexpected, shown), cancelled);
      assert.equal(dispatch.mock.callCount(), 1);
    } finally {
      mock.reset();
    }
    await assert.rejects(interrupted.present(input), cancelled);
    await assert.rejects(interrupted.present(input, input.evidence), cancelled);
    await assert.rejects(interrupted.prepare(input, "yes", unexpected), cancelled);

    // A signer already in flight can return a valid answer after cancellation.
    // The discarded worker must never produce a submission or invoke it again.
    const laterAbort = new AbortController();
    const late = holderDraft(readFileSync(path), laterAbort.signal);
    let calls = 0;
    await assert.rejects(
      late.prepare(
        input,
        "yes",
        async (message) => {
          calls++;
          const signing = poll.sign(1, message);
          laterAbort.abort();
          return signing;
        },
        shown,
      ),
      cancelled,
    );
    assert.equal(calls, 1);
    await assert.rejects(late.prepare(input, "yes", unexpected, shown), cancelled);

    // Terminate a real worker while the signer holds the review. The
    // transferred buffers are detached. The signer's borrowed statement
    // remains live until its promise settles, even after the worker exits.
    let terminateSelected: (() => Promise<number>) | undefined;
    let borrowed: Uint8Array | undefined;
    let transferred = 0;
    const watch = mock.method(
      Worker.prototype,
      "postMessage",
      function (this: Worker, ...args: Parameters<typeof post>) {
        post.apply(this, args);
        const job: unknown = args[0];
        const transfer = args[1];
        if (!job || typeof job !== "object" || !("kind" in job) || job.kind !== "select") return;
        assert(Array.isArray(transfer));
        terminateSelected = () => this.terminate();
        for (const buffer of transfer) {
          assert(buffer instanceof ArrayBuffer && buffer.detached);
          transferred++;
        }
      },
    );
    try {
      await assert.rejects(
        client.prepare(
          input,
          "yes",
          async (statement) => {
            borrowed = statement;
            assert(terminateSelected);
            await terminateSelected();
            assert(statement.some((byte) => byte !== 0));
            return poll.sign(1, statement);
          },
          shown,
        ),
        /session.consumed/,
      );
      assert.equal(transferred, 9); // Seven fields, the presentation and the module.
      assert(borrowed && borrowed.every((byte) => byte === 0));
    } finally {
      watch.mock.restore();
    }

    // Declining consumes the review. A signature from a different review of
    // the very same selection cannot finish its independently randomized proof.
    const declined = Error("declined");
    let savedSignature: Uint8Array | undefined;
    await assert.rejects(
      client.prepare(input, "yes", async (message) => {
        savedSignature = await poll.sign(1, message);
        throw declined;
      }),
      (error: unknown) => error === declined,
    );
    const old = savedSignature;
    assert(old);
    await assert.rejects(
      client.prepare(input, "yes", async () => old),
      /ballot\.signature/,
    );

    const working = structuredClone(input);
    const viewed = shown.slice();
    let signed = "";
    const preparing = client.prepare(
      working,
      "yes",
      async (message) => {
        signed = createHash("sha256").update(message).digest("hex");
        return poll.sign(1, message);
      },
      viewed,
    );
    viewed.fill(0);
    for (const field of Object.values(working)) field.fill(0);
    const first = await preparing;
    assert.equal(Buffer.from(first.tracker).toString("hex"), signed);
    const recorded = await poll.cast(poll.initial, first.submission);
    assert.equal(recorded.tracker, signed);
    assert.equal(recorded.position, size);
    assert.equal(recorded.revision, 1);

    // A restart restores no authorization from the previous review. A new
    // witnessed history requires the corresponding current public credential.
    const restored = holderDraft(readFileSync(path));
    const change = await poll.replace({ size: recorded.position + 1, root: recorded.root });
    await assert.rejects(restored.present(input, change.view.history), /row\.body-digest/);
    await assert.rejects(
      restored.prepare({ ...input, evidence: change.view.history }, "no", unexpected),
      /row\.body-digest/,
    );
    const next = { ...pins, ...change.voter, evidence: change.view.history };
    // Both presentations are genuine for this election, but only one is
    // current under the replacement assignment. Never sign the stale one.
    await assert.rejects(restored.prepare(next, "no", unexpected, shown), /ballot\.state/);
    const current = await restored.present(next);
    const replacement = readPresentation(current);
    assert.equal(replacement.ballot.revision, "2");
    assert.equal(replacement.root, change.view.root);
    const second = await restored.prepare(next, "no", (message) => poll.sign(2, message), current);
    const receipt = await poll.cast(change.view, second.submission);
    assert.equal(receipt.revision, 2);
    assert.equal(receipt.tracker, Buffer.from(second.tracker).toString("hex"));
  } finally {
    await poll.close();
  }
} finally {
  rmSync(dir, { recursive: true, force: true });
}

// An unused credential remains valid on each side of an amendment. Only
// forward refresh may restore the ballot, even when both signatures verify.
const { pin, code } = draftFixture();
const { next, ...account } = amendmentPractice();
const earlier = { pin, code, ...account };
const later = { ...earlier, evidence: next };
assert.deepEqual(await client.present(earlier, next), await client.present(later));
await assert.rejects(client.present(later, earlier.evidence), /log\.consistency/);
console.log("holder draft assignment, refresh, cancellation, fresh proofs and replacement passed");
