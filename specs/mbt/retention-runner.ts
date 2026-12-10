// Replay deterministic Quint traces against either recorder and a
// separate prefix store. Lean checks the signed evidence at both boundaries.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import { openPrefix } from "../../remote/format2/prefix.ts";
import type { Pins, Recording, Reissued } from "../../remote/format2/recording.ts";
import { withRetention } from "../../remote/format2/retained-store.ts";
import type { RecordingStore } from "../../remote/format2/coordinator.ts";
import { amendedFixture } from "../../tests/amended-fixture.ts";
import { definitionLines } from "../../tests/definition-fixture.ts";
import { draftFixture } from "../../tests/draft-fixture.ts";
import { fieldsOf, item, itemsOf, parse } from "../../tests/helpers.ts";
import { readNote } from "../../tests/reference/log.ts";

function trace(dir: string, scenario: string) {
  const specs = fileURLToPath(new URL("..", import.meta.url));
  const path = join(dir, scenario + ".itf.json");
  execFileSync(
    process.execPath,
    [
      join(specs, "node_modules/@informalsystems/quint/dist/src/cli.js"),
      "test",
      "retention.qnt",
      "--backend",
      "typescript",
      "--main",
      "retention",
      "--match",
      "^" + scenario + "$",
      "--out-itf",
      path,
    ],
    { cwd: specs, timeout: 30000 },
  );
  return itemsOf(fieldsOf(parse(readFileSync(path, "utf8")))["states"]).map((state) =>
    fieldsOf(fieldsOf(state)["s"]),
  );
}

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
  readHistory: () => Promise<unknown>;
  close: () => void | Promise<void>;
}>;

async function replay(dir: string, scenario: string, open: OpenPrimary) {
  const states = trace(dir, scenario);
  const file = join(dir, scenario);
  const { primary, readHistory, close } = await open(file, pins, opening);
  const prefix = await openPrefix(file + ".prefix", pins, opening);
  const copy = new DatabaseSync(file + ".prefix", { readOnly: true });
  const chain = copy.prepare("SELECT history FROM prefix ORDER BY size");
  const released = new Set<string>();
  let index = 0;
  let wanted = "O";
  let wrote = false;
  let unavailable = false;

  async function check(phase: string, reply = "O") {
    // Read both databases directly. Calling the wrapper's head here would
    // repair a failed retention before the model asks it to catch up.
    const state = item(states, index++);
    const retained = chain.all().map((row) => label(row["history"]));
    assert.deepEqual(
      {
        primary: label(await readHistory()),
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
  const store = withRetention(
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
      async retain(history) {
        if (unavailable) throw Error("retention-offline");
        return prefix.retain(history);
      },
    },
  );

  try {
    const before = await primary.head();
    let held: Recording | Reissued | undefined;
    await check("idle");
    while (index < states.length) {
      const step = item(states, index);
      if (held) {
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
    assert(!held && released.has("A"));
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
    console.log(
      `Replayed ${failed} interrupted retention states and ${retry} historical retry states on ${backend}.`,
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
