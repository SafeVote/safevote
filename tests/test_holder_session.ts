// Exercise the orchestration between authenticated display, fresh history,
// the one-shot key and receipt persistence. Actual Lean jobs and SQLite
// recovery have their own integration tests.
import assert from "node:assert/strict";
import { setImmediate } from "node:timers/promises";
import { readPresentation } from "../ui/draft/session.ts";
import { voterSession, type State, type HolderPorts } from "../ui/format2-voter/session.ts";
import { readObserver } from "../ui/format2-voter/observer.ts";
import type { Pending, PendingPairReport } from "../ui/format2-voter/pending.ts";
import { draftFixture } from "./draft-fixture.ts";
import { fieldsOf, parse } from "./helpers.ts";

const fixture = draftFixture();
const file = new File([], "test");
const digest = "aa".repeat(32);
const bundle = Buffer.concat([Buffer.from("SVJ1"), Buffer.from([0, 0, 0, 1, 9]), fixture.evidence]);
const signedCopy = new File([bundle], "observer.svj");
const pins = { definition: fixture.pin.toString("hex"), election: fixture.code.toString("hex") };
const view = fieldsOf(parse(fixture.presentation.toString()));
// Include both signed amendment positions in each mocked head.
const initialSize = readPresentation(fixture.presentation).size;
const roots = ["01".repeat(32), "02".repeat(32)];
const history = (n: number) => Uint8Array.of(n);
function head(n: number) {
  const root = roots[n - 1];
  assert(root);
  return { root, size: initialSize + n - 1 };
}
function screen(n: number) {
  return Buffer.from(JSON.stringify({ ...view, revision: "1", ...head(n), title: "Review " + n }));
}
function run(
  failure?:
    | "read"
    | "head"
    | "signature"
    | "receipt"
    | "stale"
    | "pause"
    | "rollback"
    | "closed"
    | "lost",
  verdict: { confirmed?: boolean } = { confirmed: true },
) {
  const events: string[] = [];
  const screens: State[] = [];
  const gate = Promise.withResolvers<void>();
  let pending: Pending | undefined;
  let comparison: PendingPairReport | undefined;
  let observations = 0;
  let fail = failure;
  let expected = 1;
  const ports: HolderPorts = {
    nowSeconds: () => 1800000000,
    async open() {
      return {
        pins,
        prior: null,
        input: {
          pin: fixture.pin,
          code: fixture.code,
          handle: fixture.handle,
          credential: fixture.credential,
          evidence: history(1),
        },
        retry: {
          async read() {
            return structuredClone(pending);
          },
          async save(item) {
            events.push("save");
            assert(!pending);
            pending = structuredClone(item);
          },
          async clear(item) {
            events.push("clear");
            assert.deepEqual(item, pending);
            pending = undefined;
          },
          close() {
            events.push("close");
          },
        },
      };
    },
    async current() {
      events.push("current");
      if (++observations === 2) {
        switch (failure) {
          case "read":
            throw Error("unavailable");
          case "head":
            return { head: head(2), history: history(1) };
          case "pause":
            await gate.promise;
            break;
          case "stale":
          case "rollback":
          case "closed":
            expected = 2;
            break;
          case undefined:
          case "signature":
          case "lost":
          case "receipt":
            break;
        }
      }
      return { head: head(expected), history: history(expected) };
    },
    async observer(selected) {
      events.push("observer");
      return readObserver(selected);
    },
    async history(selected) {
      events.push("file");
      return new Uint8Array(await selected.arrayBuffer());
    },
    async present(input, updated) {
      events.push("present");
      if (updated) {
        assert.deepEqual(input.evidence, history(1));
        assert.deepEqual(updated, history(2));
        if (fail === "rollback") throw Error("log.consistency");
      }
      if (fail === "closed" && updated)
        return Buffer.from(JSON.stringify({ ...view, ...head(2), revision: "2" }));
      return screen(expected);
    },
    client: {
      async prepare(input, choice, sign, presentation) {
        events.push("prepare");
        assert.deepEqual(input.evidence, history(expected));
        assert.deepEqual(Buffer.from(presentation ?? []), screen(expected));
        assert.equal(choice, expected === 1 ? "yes" : "no");
        const signature = await sign(fixture.review);
        assert.deepEqual(Buffer.from(signature), fixture.signature);
        return { submission: Uint8Array.of(5), tracker: new Uint8Array(32) };
      },
      async assessObserverHistory(input, packet) {
        events.push("authenticate");
        assert.deepEqual(input, structuredClone({ pin: fixture.pin, code: fixture.code }));
        const bytes = Buffer.from(packet);
        assert.equal(bytes.readBigUInt64BE(), 1800000000n);
        assert.equal(bytes.readBigUInt64BE(8), 86400n);
        assert.equal(bytes.readBigUInt64BE(16), 300n);
        if (!bytes.subarray(24).equals(Buffer.concat([Buffer.from(digest, "hex"), bundle])))
          throw Error("observer");
        return comparison?.relation === "fork" ? "outside-window" : "recent";
      },
      async checkPendingPair(input, item, second) {
        events.push("pair");
        assert(comparison);
        assert.deepEqual(input.evidence, history(expected));
        assert.deepEqual(item, pending);
        if (second[0] !== 3 && !fixture.evidence.equals(second)) throw Error("invalid-wire");
        return comparison;
      },
      async checkPending(_input, item, query) {
        events.push("verify");
        assert.deepEqual(item, pending);
        assert.deepEqual(query, { source: comparison ? "history" : "cast", revision: 1 });
        if (comparison) return { ...comparison.first, confirmed: false };
        return {
          ...verdict,
          root: digest,
          size: item.head.size + 1,
          position: item.head.size,
          revision: 1,
          status: "exact",
          resolution: "seen",
        };
      },
    },
    holder: {
      async retryRead() {
        events.push("read-again");
        return true;
      },
      async sign(statement) {
        events.push("sign");
        assert.deepEqual(Buffer.from(statement), fixture.review);
        if (fail === "signature") throw Error("unavailable");
        return fixture.signature;
      },
      async saveReceipt(bytes) {
        events.push("receipt");
        assert(pending);
        assert.deepEqual(parse(new TextDecoder().decode(bytes)), {
          pin: pins.definition,
          code: pins.election,
          tracker: "00".repeat(32),
          revision: 1,
        });
        if (fail === "receipt") {
          fail = undefined;
          throw Error("write");
        }
      },
    },
    async cast(_pins, position, bytes) {
      events.push("cast");
      assert.deepEqual(position, pending?.head);
      assert.deepEqual(bytes, pending?.submission);
      if (fail === "lost") {
        fail = undefined;
        throw Error("unavailable");
      }
      return history(2);
    },
  };
  const actions = voterSession(ports, (state) => screens.push(state));
  const state = () => screens.at(-1);
  async function start() {
    actions.open(file, digest);
    await setImmediate();
    assert.equal(state()?.phase, "choose");
    await approve("yes");
  }
  async function approve(choice: "yes" | "no") {
    actions.select(choice);
    actions.review();
    actions.prepare();
    actions.prepare();
    await setImmediate();
  }
  async function recover(pair: PendingPairReport) {
    actions.reset();
    ports.holder.sign = undefined;
    comparison = pair;
    expected = pair.first.status === "pending" ? 1 : 2;
    actions.open(file, digest);
    await setImmediate();
    assert.equal(state()?.phase, "retry");
  }
  return { start, approve, recover, actions, ports, events, gate, state, pending: () => pending };
}

// An exact match in an inspection report does not authorize a receipt.
// Keep the signed packet when the verdict is missing or explicitly negative.
for (const verdict of [{}, { confirmed: false }]) {
  const test = run(undefined, verdict);
  await test.start();
  assert.equal(test.state()?.phase, "retry");
  assert(test.pending());
  assert(test.events.includes("verify"));
  assert(!test.events.includes("receipt"));
  assert(!test.events.includes("clear"));
}

const success = [
  "current",
  "present",
  "prepare",
  "current",
  "sign",
  "save",
  "cast",
  "verify",
  "receipt",
  "clear",
  "close",
];
for (const failure of [undefined, "read", "lost", "receipt"] as const) {
  const test = run(failure);
  await test.start();
  if (failure === "lost" || failure === "receipt") {
    assert.equal(test.state()?.phase, "retry");
    assert(test.pending());
    assert(!test.events.includes("clear"));
    test.actions.retry();
    await setImmediate();
  }
  assert.equal(test.state()?.phase, "recorded");
  const expected = success.slice();
  if (failure === "read") expected.splice(4, 0, "read-again", "current");
  if (failure === "lost") expected.splice(6, 0, "cast");
  if (failure === "receipt") expected.splice(6, 0, "cast", "verify", "receipt");
  assert.deepEqual(test.events, expected);
  assert.equal(test.pending(), undefined);
}
{
  const test = run("stale");
  await test.start();
  assert.equal(test.state()?.phase, "choose");
  assert.equal(test.state()?.title, "Review 2");
  assert.equal(test.state()?.choice, "unset");
  assert.deepEqual(test.events, ["current", "present", "prepare", "current", "present"]);
  await test.approve("no");
  assert.equal(test.state()?.phase, "recorded");
  assert.deepEqual(test.events.slice(5), success.slice(2));
}
for (const failure of ["head", "signature", "rollback", "closed", "pause"] as const) {
  const test = run(failure);
  await test.start();
  if (failure === "pause") {
    test.actions.reset();
    test.gate.resolve();
    await setImmediate();
    assert.equal(test.state()?.phase, "start");
  } else assert.equal(test.state()?.phase, "error");
  assert.equal(test.events.filter((e) => e === "sign").length, failure === "signature" ? 1 : 0);
  assert(!test.events.some((e) => ["cast", "save", "clear", "read-again"].includes(e)));
}
// Only a successful read of the original assignment's empty slot can report
// that nothing is available to recover. No key or service participates.
for (const outcome of ["empty", "unreadable", "mismatch"] as const) {
  const test = run();
  test.ports.holder.sign = undefined;
  const assignment = await test.ports.open(file, digest);
  test.ports.open = async () => {
    if (outcome === "mismatch") throw Error("assignment-mismatch");
    return assignment;
  };
  if (outcome === "unreadable")
    assignment.retry.read = async () => {
      throw Error("retry-unavailable");
    };
  const initial = test.state();
  test.actions.open(file, digest);
  await setImmediate();
  assert.deepEqual(test.state(), {
    ...initial,
    phase: outcome === "mismatch" ? "mismatch" : "error",
    ...(outcome === "empty" && { emptyRecovery: true }),
  });
  test.actions.retry();
  test.actions.checkRecording();
  test.actions.prepare();
  test.actions.receipt();
  await setImmediate();
  assert.deepEqual(test.events, outcome === "mismatch" ? [] : ["close"]);
  assert.equal(test.actions.admission(), undefined);
  test.actions.reset();
  assert.deepEqual(test.state(), initial);
}
// Reopen the interrupted vote without a key. A local file may corroborate
// or contradict the service, but cannot authorize a receipt or a new cast.
for (const [fork, authenticated] of [
  [false, false],
  [true, false],
  [false, true],
  [true, true],
] as const) {
  const test = run("lost");
  await test.start();
  const saved = structuredClone(test.pending());
  assert(saved);
  const slot = { position: saved.head.size, revision: 1 };
  await test.recover({
    first: fork
      ? { ...slot, ...head(2), status: "occupied", resolution: "changed" }
      : { ...slot, ...head(1), status: "pending", resolution: "unresolved" },
    second: { ...slot, size: slot.position + 1, root: digest, status: "exact", resolution: "seen" },
    relation: fork ? "fork" : "first-shorter",
    firstDifference: fork ? slot.position : null,
  });
  const start = test.events.length;
  const other = new File([Uint8Array.of(3)], "observer.sva");
  test.actions.compareHistory(other);
  test.actions.compareObserver(signedCopy, digest);
  assert.equal(test.events.length, start);
  test.actions.checkRecording();
  await setImmediate();
  const first = test.state();
  assert(first);
  if (fork) assert.equal(first.conflict, "changed");
  else assert.equal(first.recordingCheck, "pending");
  test.actions.compareHistory(new File([Uint8Array.of(4)], "invalid.sva"));
  await setImmediate();
  assert.deepEqual(test.state(), { ...first, comparison: "unavailable" });
  assert.deepEqual(test.pending(), saved);
  if (authenticated) {
    test.actions.compareObserver(signedCopy, "bb".repeat(32));
    await setImmediate();
    assert.deepEqual(test.state(), {
      ...first,
      observer: "unavailable",
      comparison: "unavailable",
    });
    test.actions.compareObserver(signedCopy, digest);
  } else test.actions.compareHistory(other);
  await setImmediate();
  assert.deepEqual(test.state(), {
    ...first,
    ...(authenticated && { observer: fork ? "outside-window" : "recent" }),
    phase: "conflict",
    comparison: {
      relation: fork ? "fork" : "first-shorter",
      firstDifference: fork ? slot.position : null,
      second: "exact",
    },
  });
  assert.deepEqual(test.actions.disputedHistory(), fork ? history(2) : undefined);
  if (fork) {
    test.actions.compareHistory(other);
    test.actions.compareObserver(signedCopy, digest);
  }
  test.actions.retry();
  test.actions.checkRecording();
  test.actions.receipt();
  test.actions.saveCheckpoints();
  await setImmediate();
  assert.equal(test.actions.admission(), undefined);
  assert.deepEqual(test.pending(), saved);
  assert.deepEqual(test.events.slice(start), [
    "current",
    "verify",
    ...(fork ? ["close"] : []),
    "file",
    "pair",
    ...(authenticated ? ["observer", "authenticate", "observer", "authenticate"] : ["file"]),
    "pair",
    ...(fork ? [] : ["close"]),
  ]);
}
console.log(
  "Holder session checked fresh review, durable submission and receipts, and keyless comparisons that preserve the saved ballot.",
);
