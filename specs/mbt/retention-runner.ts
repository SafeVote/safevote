// Replay deterministic Quint traces against either recorder and a
// separate prefix store. Lean checks the signed evidence at both boundaries.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { decodeDelta } from "../../remote/format2/prefix-delta.ts";
import { openPrefix } from "../../remote/format2/prefix.ts";
import type { Pins, Recording, Reissued } from "../../remote/format2/recording.ts";
import { withRetention } from "../../remote/format2/retained-store.ts";
import type { RecordingStore } from "../../remote/format2/coordinator.ts";
import { amendedFixture } from "../../tests/amended-fixture.ts";
import { definitionLines } from "../../tests/definition-fixture.ts";
import { draftFixture } from "../../tests/draft-fixture.ts";
import { fieldsOf, item, itemsOf } from "../../tests/helpers.ts";
import { readNote } from "../../tests/reference/log.ts";
import { trace } from "./trace.ts";

// O, A and AC are exact SVA1 bytes at positions 11, 12 and 13. The first
// append replaces West's credential. The second uses that credential.
const fields = definitionLines("tests/fixtures/amended-audit.txt");
const { view, prefixes, pin, election, valid } = amendedFixture(fields);
const pins = { definition: pin, election };
const opening = item(prefixes, 3);
const replaced = item(prefixes, 4);
const [, body, credential] = item(view.replacements, 0);
const { submission } = draftFixture();
function label(bytes: unknown) {
  assert(bytes instanceof Uint8Array);
  if (opening.equals(bytes)) return "O";
  if (replaced.equals(bytes)) return "A";
  if (valid.equals(bytes)) return "AC";
  throw Error("unexpected witnessed history");
}
const members = (set: unknown) => new Set(itemsOf(fieldsOf(set)["#set"]));

type OpenPrimary = (
  file: string,
  pins: Pins,
  initial: Buffer,
) => Promise<{
  primary: RecordingStore;
  readPrimary: () => Promise<{ history: unknown; frozen: boolean }>;
  reopen: () => Promise<RecordingStore>;
  restoreOpen: () => Promise<void>;
  close: () => void | Promise<void>;
}>;

async function replay(dir: string, scenario: string, open: OpenPrimary) {
  const states = trace(dir, "retention", "retention", scenario);
  const file = join(dir, scenario);
  const { primary, readPrimary, reopen, restoreOpen, close } = await open(file, pins, opening);
  let prefix = await openPrefix(file + ".prefix", pins, opening);
  const copy = new DatabaseSync(file + ".prefix", { readOnly: true });
  const chain = copy.prepare("SELECT history FROM prefix ORDER BY size");
  const released = new Set<string>();
  let index = 0;
  let wanted = "O";
  let wrote = false;
  let unavailable = false;
  let frozenAt = "";

  async function check(phase: string, reply = "O", event = "none") {
    // Read both databases directly. Calling the wrapper's head here would
    // repair a failed retention before the model asks it to catch up.
    const state = item(states, index++);
    const { history, frozen } = await readPrimary();
    let prior: Buffer | undefined;
    const retained = chain.all().map((row) => {
      const stored = row["history"];
      assert(stored instanceof Uint8Array);
      prior = decodeDelta(prior, stored);
      return label(prior);
    });
    const saved = await prefix.state();
    assert.equal(label(saved.history), retained.at(-1));
    if (saved.frozen && !frozenAt) frozenAt = label(saved.history);
    assert.deepEqual(
      {
        primary: label(history),
        frozen,
        keptFrozen: saved.frozen,
        frozenAt,
        event,
        kept: retained.at(-1),
        phase,
        wanted,
        wrote,
        reply,
        released,
        retained: new Set(retained),
      },
      {
        ...state,
        released: members(state["released"]),
        retained: members(state["retained"]),
      },
      scenario + " state " + (index - 1),
    );
    wrote = false;
  }
  function signer(note: Buffer) {
    return async (text: Buffer) => {
      assert(!wrote);
      assert(text.equals(readNote(note).text));
      wrote = true;
      return note;
    };
  }
  async function committed<T extends Recording | Reissued>(result: T): Promise<T> {
    // The primary has committed or replayed a slot. The wrapper has not
    // yet checked whether this reply is covered by the independent copy.
    wanted = label(result.history);
    await check("pending");
    return result;
  }
  let store = withRetention(
    {
      ...primary,
      async reissue(...args) {
        return committed(await primary.reissue(...args));
      },
      async record(...args) {
        return committed(await primary.record(...args));
      },
    },
    pins,
    {
      ...prefix,
      async freeze(expected) {
        // Observe the committed primary before the independent marker.
        await check("freezing", "O", "freeze");
        if (unavailable) throw Error("retention-offline");
        await prefix.freeze(expected);
        await check("frozenReady", "O", "saved");
      },
      async retain(history) {
        if (unavailable) throw Error("retention-offline");
        return prefix.retain(history);
      },
    },
  );

  // Reopen both stores without any in-memory freeze hint from the supervisor.
  async function restart() {
    store.close();
    const saved = await prefix.state();
    prefix.close();
    prefix = await openPrefix(file + ".prefix", pins);
    // Check durability before recovery gets a chance to repair the marker.
    assert.deepEqual(await prefix.state(), saved);
    store = withRetention(await reopen(), pins, prefix);
    return store.recoverPoll(opening, body, credential, async () => {
      throw Error("unexpected-signer");
    });
  }

  try {
    const before = await primary.head();
    let held: Recording | Reissued | undefined;
    await check("idle");
    while (index < states.length) {
      const step = item(states, index);
      if (step["event"] === "freeze") {
        unavailable = item(states, index + 1)["event"] === "offline";
        if (unavailable) {
          await assert.rejects(store.freeze(before), /retention-offline/);
          await check("idle", "O", "offline");
          unavailable = false;
          assert.deepEqual(await restart(), { head: before, frozen: true });
          await check("idle", "O", "recovered");
        } else {
          assert.deepEqual(await store.freeze(before), before);
          await check("idle", "O", "success");
          assert.deepEqual(await restart(), { head: before, frozen: true });
        }
      } else if (step["event"] === "restore") {
        // This trace has no later admissions or journal. Removing the freeze
        // alone reproduces the exact open primary at the same signed head.
        await restoreOpen();
        await check("idle", "O", "restore");
        await assert.rejects(restart(), /stale-prefix/);
        await check("idle", "O", "refused");
      } else if (held) {
        // A ready response can still be lost before reaching its caller.
        const reply = step["reply"] === "O" ? "O" : label(held.history);
        if (reply !== "O") released.add(reply);
        held = undefined;
        await check("idle", reply);
      } else if (step["phase"] === "pending") {
        const target = step["wanted"];
        assert(target === "A" || target === "AC");
        unavailable = item(states, index + 1)["phase"] === "idle";
        const request =
          target === "A"
            ? store.reissue(before, body, credential, signer(item(fields, 47)))
            : store.record(await primary.head(), submission, signer(view.rules.note));
        if (unavailable) {
          await assert.rejects(request, /retention-offline/);
          unavailable = false;
          await check("idle");
        } else {
          held = await request;
          assert.equal(label(held.history), wanted);
          await check("ready");
        }
      } else {
        const current = await store.head();
        assert.equal(label(current.history), step["kept"]);
        await check("idle");
      }
    }
    assert(!held && (frozenAt === "O" || released.has("A")));
    return states.length;
  } finally {
    copy.close();
    store.close();
    prefix.close();
    await close();
  }
}

export async function replayRetention(backend: string, open: OpenPrimary): Promise<void> {
  const dir = mkdtempSync(join(tmpdir(), "sv2-retention-trace-"));
  try {
    const failed = await replay(dir, "storageFailureTest", open);
    const retry = await replay(dir, "historicalRetryTest", open);
    const interrupted = await replay(dir, "freezeFailureTest", open);
    const rollback = await replay(dir, "freezeRollbackTest", open);
    console.log(
      `Replayed ${failed} interrupted retention, ${retry} historical retry, ${interrupted} interrupted freeze and ${rollback} freeze rollback states on ${backend}.`,
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
