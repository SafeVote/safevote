// Compare the signer store and its separate SQLite checkpoint with Quint.
// The caller supplies authorization, time and signature-sized stand-ins.
// Key calls, verification of their replies and release of the note are
// orchestration events. Only the storage and grant protocol run here.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openCountSignerCheckpoint } from "../../remote/format2/count-signer-checkpoint.ts";
import { openWitnessStore } from "../../remote/format2/witness-store.ts";
import { item } from "../../tests/helpers.ts";
import { trace } from "./trace.ts";

const integer = (value: number) => ({ "#bigint": String(value) });
const dir = mkdtempSync(join(tmpdir(), "sv-checkpoint-signer-"));
const scope = "11".repeat(32);
const request = "22".repeat(32);
const other = "33".repeat(32);
const signatures = [Buffer.alloc(3405, 1), Buffer.alloc(3405, 2)];
const mismatch = { message: "witness-signer-mismatch" };
const unresolved = { message: "witness-signer-unresolved" };
const scenarios = [
  "recovery",
  "savedNote",
  "lostGrant",
  "lostWitness",
  "grantFence",
  "dispatchFence",
  "lateFence",
  "resample",
  "substitution",
  "swapped",
  "retry",
  "cachedCall",
] as const;
let compared = 0;
let controls = 0;

function replay(name: (typeof scenarios)[number]) {
  const rows = trace(dir, "checkpoint-signer", "checkpointSigner", name + "Test");
  const path = join(dir, name);
  const pin = path + ".checkpoint";
  let checkpoint = openCountSignerCheckpoint(pin, true);
  let store = openWitnessStore(path, checkpoint, scope, true);
  const identity = checkpoint.snapshot()?.identity;
  let index = 0;
  let writer = "active";
  let work = "";
  let intakeCalls = 0;
  let witnessCalls = 0;
  let lost = false;
  let firstIntake = "";
  let firstWitness = "";

  function read(event: string) {
    const saved = store.snapshot();
    const anchor = checkpoint.snapshot();
    assert(anchor && anchor.identity === identity);
    const actual = saved?.signatures ?? [];
    assert.deepEqual(actual, signatures.slice(0, actual.length));
    assert.equal(saved?.pending ?? false, anchor.revision === 2 || anchor.revision === 4);
    if (saved) assert.equal(saved.requestDigest, request);
    return {
      revision: integer(anchor.revision),
      request: saved ? "Q" : "",
      signedAt: integer(saved?.signedAt ?? 0),
      intake: actual[0] ? "A" : "",
      witness: actual[1] ? "B" : "",
      writer,
      stale: false,
      work,
      event,
      intakeCalls: integer(intakeCalls),
      witnessCalls: integer(witnessCalls),
      lost,
      firstIntake,
      firstWitness,
    };
  }
  function compare(event: string) {
    assert.deepEqual(read(event), item(rows, index), name + " " + String(index));
    index++;
    compared++;
  }
  // Stop at the first difference from a deliberately unsafe model.
  function divergence(expected: ReturnType<typeof read>) {
    assert.deepEqual(item(rows, index), expected, name);
    assert.notDeepEqual(read(expected.event), expected);
    controls++;
  }
  function authorize() {
    if (writer === "fenced") throw Error("fenced");
  }
  function fence() {
    writer = "fenced";
    compare("authority");
  }
  function grant(key: number) {
    let checks = 0;
    store.grant(key, () => {
      checks++;
      authorize();
    });
    assert.equal(checks, 2);
    work = "granted";
    compare("grant");
  }
  function invoke(key: number) {
    assert.equal(work, "granted");
    if (key === 0) intakeCalls++;
    else witnessCalls++;
    work = "invoked";
    compare("invoke");
  }
  function receive(key: number) {
    work = key === 0 ? "A" : "B";
    compare("receive");
  }
  function retain(key: number) {
    const bytes = Buffer.from(item(signatures, key));
    store.retain(key, bytes);
    bytes.fill(0);
    if (key === 0) firstIntake = work;
    else firstWitness = work;
    work = "";
    compare("retain");
  }
  function restart() {
    const before = checkpoint.snapshot();
    store.close();
    checkpoint.close();
    checkpoint = openCountSignerCheckpoint(pin);
    store = openWitnessStore(path, checkpoint, scope);
    assert.deepEqual(checkpoint.snapshot(), before);
    work = "stopped";
    lost = store.snapshot()?.pending === true;
    compare("restart");
  }
  function resume() {
    // A new clock reading must not replace the first timestamp.
    const round = store.begin(request, 20);
    assert.equal(round.signedAt, 10);
    assert.deepEqual(round, store.snapshot());
    assert(!round.pending);
    work = "";
    compare("resume");
  }
  function blocked(key: number) {
    const round = store.begin(request, 20);
    assert(round.pending);
    assert.equal(round.signedAt, 10);
    assert.deepEqual(round, store.snapshot());
    assert.throws(() => store.grant(key, authorize), unresolved);
    assert.throws(() => store.retain(key, item(signatures, key)), mismatch);
  }
  function release() {
    const saved = store.snapshot();
    assert(saved && !saved.pending);
    assert.deepEqual(saved.signatures, signatures);
    if (writer === "fenced") {
      assert.throws(authorize, /fenced/);
      compare("refused");
    } else {
      authorize();
      compare("release");
    }
  }

  function execute() {
    compare("init");
    assert.equal(store.begin(request, 10).signedAt, 10);
    compare("bind");
    if (name === "dispatchFence" || name === "cachedCall") {
      // Withdraw permission on the second check, after the committed
      // grant. This handle must not be allowed to save a reply.
      let checks = 0;
      function check() {
        if (++checks === 2) {
          work = "granted";
          compare("grant");
          fence();
        }
        authorize();
      }
      assert.throws(() => store.grant(0, check), /fenced/);
      assert.equal(checks, 2);
      assert.throws(() => store.retain(0, item(signatures, 0)), mismatch);
      work = "";
      lost = true;
      if (name === "cachedCall")
        return divergence({
          ...read("invoke"),
          work: "invoked",
          intakeCalls: integer(1),
          lost: false,
        });
      return compare("refused");
    }

    grant(0);
    if (name === "lostGrant") {
      restart();
      blocked(0);
      return compare("refused");
    }
    invoke(0);
    receive(0);
    retain(0);

    if (name === "resample" || name === "swapped" || name === "substitution") {
      restart();
      if (name === "substitution") {
        assert.throws(() => store.begin(other, 10), mismatch);
        return divergence({ ...read("resume"), request: "X", work: "" });
      }
      const round = store.begin(request, name === "resample" ? 20 : 10);
      assert.equal(round.signedAt, 10);
      assert.deepEqual(round.signatures, signatures.slice(0, 1));
      work = "";
      if (name === "resample") return divergence({ ...read("resume"), signedAt: integer(20) });
      assert.throws(() => store.retain(0, item(signatures, 1)), mismatch);
      return divergence({ ...read("resume"), intake: "B" });
    }
    if (name === "grantFence") {
      fence();
      assert.throws(() => store.grant(1, authorize), /fenced/);
      return compare("refused");
    }
    if (name === "recovery") {
      restart();
      resume();
    }
    grant(1);
    invoke(1);
    if (name === "retry") {
      restart();
      blocked(1);
      assert.deepEqual(item(rows, -1)["witnessCalls"], integer(2));
      return divergence({ ...read("resume"), work: "granted" });
    }
    if (name === "lateFence") fence();
    receive(1);
    if (name === "lostWitness") {
      restart();
      blocked(1);
      return compare("refused");
    }
    retain(1);
    release();
    if (name === "savedNote") {
      restart();
      resume();
      assert.throws(() => store.grant(0, authorize), mismatch);
      compare("refused");
      release();
    }
  }

  try {
    const before = controls;
    execute();
    if (controls === before) assert.equal(index, rows.length, name);
  } finally {
    store.close();
    checkpoint.close();
  }
}

try {
  for (const name of scenarios) replay(name);
  console.log(
    "Compared",
    compared,
    "checkpoint signer states across",
    scenarios.length,
    "traces and blocked",
    controls,
    "unsafe transitions.",
  );
} finally {
  rmSync(dir, { recursive: true, force: true });
}
