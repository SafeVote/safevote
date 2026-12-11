// Drive the recorder's two binding transactions and first close access.
// The primary is symbolic. Lean verifies the frozen fixture, the prefix
// and reservation authority use SQLite, and no signing key is needed.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { initialClose, emptyClosePrimary } from "../../remote/format2/close-custody.ts";
import type { CloseBinding, Persistence } from "../../remote/format2/persistence.ts";
import { openPrefix } from "../../remote/format2/prefix.ts";
import { recorderClose } from "../../remote/format2/recorder-close.ts";
import { verifyHead } from "../../remote/format2/recording.ts";
import { openSqliteCustody } from "../../remote/format2/sqlite-custody.ts";
import { amendedFixture } from "../../tests/amended-fixture.ts";
import { draftFixture } from "../../tests/draft-fixture.ts";
import { item } from "../../tests/helpers.ts";
import { trace } from "./trace.ts";

const { pin: definition, election } = amendedFixture();
const { evidence: history } = draftFixture();
const pins = { definition, election };
const head = await verifyHead(pins, history);
const historyDigest = createHash("sha256").update(history).digest("hex");
const writer = "sv_first";
const ids = { A: "aa".repeat(32), B: "bb".repeat(32) };
const dir = mkdtempSync(join(tmpdir(), "sv-close-binding-"));
const prefix = await openPrefix(join(dir, "prefix"), pins, history);
const mismatch = { message: "custody-mismatch" };
let compared = 0;
let controls = 0;

function unexpected(): never {
  throw Error("unexpected operation");
}

async function replay(name: string) {
  const rows = trace(dir, "close-binding", "closeBinding", name + "Test");
  const path = join(dir, name);
  let authority = openSqliteCustody(path, pins, { writer, head });
  const intent = authority.change(authority.snapshot(), { kind: "begin-freeze", head });
  authority.change(intent, { kind: "acknowledge-freeze", head });
  const reservationId = authority.id;
  const expected = { id: ids.A, reservationId, pins, head, historyDigest };
  let primary: CloseBinding | null = null;
  let last = authority.closeBinding();
  let observed = "";
  let lost = false;
  let index = 0;
  let fault = "";

  function compare(event: string, transaction = "", used = "") {
    const chosen = authority.closeBinding();
    last = chosen;
    if (chosen) assert.deepEqual(chosen.binding, expected);
    if (primary) assert.deepEqual(primary, expected);
    const state = {
      intent: chosen ? "A" : "",
      first: chosen ? "A" : "",
      primary: primary ? "A" : "",
      ack: chosen?.acknowledged ?? false,
      status: authority.snapshot().fenced ? "fenced" : "active",
      observed,
      transaction,
      event,
      used,
      lost,
    };
    assert.deepEqual(state, item(rows, index), name + " " + String(index));
    index++;
    compared++;
  }
  function restart() {
    authority.close();
    authority = openSqliteCustody(path, pins);
    assert.equal(authority.id, reservationId);
    observed = "";
    compare("restart");
  }
  function rollback() {
    lost = authority.closeBinding()?.acknowledged === true;
    primary = null;
    compare("rollback");
  }
  function fence() {
    authority.change(authority.snapshot(), { kind: "fence" });
    compare("status");
  }
  const db: Persistence = {
    close: unexpected,
    async atomic(work) {
      let pending = primary;
      let wrote = false;
      const result = await work({
        first: unexpected,
        at: unexpected,
        existing: unexpected,
        reserve: unexpected,
        commit: unexpected,
        freeze: unexpected,
        observeWindow: unexpected,
        journal: unexpected,
        save: unexpected,
        saveClose: unexpected,
        async latest() {
          return { ...head, history };
        },
        async frozen() {
          return head;
        },
        async pending() {
          return undefined;
        },
        async bindClose(binding) {
          assert.equal(primary, null);
          assert.deepEqual(binding, expected);
          observed = "";
          compare("intent", "A");
          if (fault === "interrupt") throw Error("interrupted");
          pending = binding;
          wrote = true;
        },
        async closeRows(binding) {
          if (!pending || pending.id !== binding.id) throw Error("custody-mismatch");
          assert.deepEqual(binding, pending);
          return emptyClosePrimary();
        },
      });
      if (wrote) {
        primary = pending;
        compare("commit");
        if (fault === "after-commit") throw Error("interrupted");
        // An external observation can go stale. The recorder must re-read
        // the committed binding inside a second transaction to acknowledge.
        observed = "A";
        compare("read");
        if (fault === "rollback") rollback();
        if (fault === "fence") fence();
      }
      return result;
    },
  };
  const controller = () => recorderClose(pins, db, { writer, authority }, prefix, unexpected);
  const ledger = (which: "A" | "B") => ({
    id: ids[which],
    reservationId,
    snapshot: () => initialClose(authority.snapshot()),
    change(): never {
      throw Error("entered-close");
    },
  });
  const bind = (which: "A" | "B") => controller().bindClose(head, ledger(which));
  const use = (which: "A" | "B") =>
    controller().prepareCanvass(head, ledger(which), "rehearsal", unexpected);
  async function reject(call: Promise<unknown>, unsafe = "") {
    await assert.rejects(call, mismatch);
    assert.deepEqual(authority.closeBinding(), last);
    if (!unsafe) compare("refused");
    else {
      assert.equal(item(rows, index)["event"], unsafe);
      controls++;
    }
  }

  try {
    compare("init");
    if (name === "interrupted") {
      fault = "interrupt";
      await assert.rejects(bind("A"), /interrupted/);
      restart();
      await reject(bind("B"));
      fault = "after-commit";
      await assert.rejects(bind("A"), /interrupted/);
      restart();
      // The model next attempts a stand-alone ack. The public controller
      // exposes no such action, so stop at this second restart.
      assert.equal(index, 7);
      return;
    }
    if (name === "readRetry" || name === "cached") {
      fault = "rollback";
      await reject(bind("A"), name === "cached" ? "ack" : "");
      if (name === "cached") return;
      fault = "";
    }
    if (name === "fence") {
      fault = "fence";
      await reject(bind("A"));
    } else {
      await bind("A");
      compare("ack");
      if (name === "readRetry") {
        await assert.rejects(use("A"), /entered-close/);
        compare("close", "", "A");
      } else if (name === "rollback") {
        rollback();
        restart();
        await reject(bind("A"));
        await reject(bind("B"));
        await reject(use("A"));
      } else if (name === "rebind") {
        rollback();
        await reject(bind("A"), "intent");
        return;
      } else if (name === "substitute") {
        await reject(use("B"), "close");
        return;
      } else if (name === "unfenced") {
        fence();
        await reject(use("A"), "close");
        return;
      } else unexpected();
    }
    assert.equal(index, rows.length);
  } finally {
    authority.close();
  }
}

try {
  await prefix.freeze({ ...head, history });
  for (const name of [
    "interrupted",
    "readRetry",
    "rollback",
    "fence",
    "rebind",
    "cached",
    "substitute",
    "unfenced",
  ])
    await replay(name);
  console.log(
    "Compared",
    compared,
    "close binding states and refused",
    controls,
    "unsafe transitions.",
  );
} finally {
  prefix.close();
  rmSync(dir, { recursive: true, force: true });
}
