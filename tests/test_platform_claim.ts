// Independent registrar processes share one private SQLite file. The verifier
// callback represents a successful or refused WebAuthn replacement decision.
import assert from "node:assert/strict";
import { fork, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openPlatformClaims } from "../remote/organizer/platform-claim.ts";
import { killAtCommit } from "./recorder-crash.ts";

const hex = (n: number) => Buffer.alloc(32, n).toString("hex");
const election = hex(1);
const first = { size: 11, root: hex(2) };
const next = { size: 13, root: hex(3) };
const forked = { size: 11, root: hex(4) };
const unavailable = { message: "platform-claim.unavailable" };
const approved = Buffer.from("verified replacement");
const verified = () => Buffer.from(approved);
const unexpected = (): never => assert.fail("retry invoked the verifier a second time");
function request() {
  return {
    election,
    handle: hex(5),
    oldId: hex(6),
    nonce: hex(7),
    head: { ...first },
    input: Buffer.from("pinned evidence"),
  };
}

function initialize(path: string) {
  const store = openPlatformClaims(path, true);
  try {
    store.advanceHead(election, null, first);
    store.advanceHead(hex(8), null, first);
  } finally {
    store.close();
  }
}

function exercise(path: string) {
  initialize(path);
  const s = openPlatformClaims(path);
  const original = request();
  try {
    assert.throws(() => s.advanceHead(election, null, next), unavailable);
    for (const candidate of [first, forked, { ...first, size: 10 }, { ...first, size: 12 }])
      assert.throws(() => s.advanceHead(election, first, candidate), unavailable);
    assert.throws(() => s.advanceHead(election, forked, next), unavailable);
    assert.throws(() => s.reserve({ ...original, head: forked }, unexpected), unavailable);
    assert.throws(() => s.reserve({ ...original, head: next }, unexpected), unavailable);
    assert.throws(
      () =>
        s.reserve(original, () => {
          throw Error("unapproved assertion");
        }),
      /unapproved assertion/,
    );
    assert.throws(() => s.reserve(original, () => new Uint8Array()), unavailable);
    const caller = request();
    const decision = Buffer.from(approved);
    const returned = s.reserve(caller, (snapshot) => {
      assert.deepEqual(snapshot.input, caller.input);
      assert.deepEqual(snapshot.head, caller.head);
      // The caller and the authorizer have separate views of the pinned
      // material. Either may recycle its buffers after the call.
      caller.input.fill(0);
      assert.deepEqual(Buffer.from(snapshot.input), original.input);
      snapshot.input.fill(1);
      return decision;
    });
    assert.deepEqual(Buffer.from(returned), approved);
    decision.fill(2);
    returned.fill(3);
    assert.deepEqual(Buffer.from(s.reserve(original, unexpected)), approved);
  } finally {
    s.close();
  }

  const restarted = openPlatformClaims(path);
  try {
    assert.deepEqual(Buffer.from(restarted.reserve(original, unexpected)), approved);
    assert.throws(
      () => restarted.reserve({ ...original, input: Buffer.from("other assertion") }, unexpected),
      unavailable,
    );
    assert.throws(() => restarted.reserve({ ...original, head: next }, unexpected), unavailable);
    assert.throws(
      () => restarted.reserve({ ...original, nonce: hex(10), head: next }, unexpected),
      unavailable,
    );
    assert.throws(
      () => restarted.reserve({ ...original, election: hex(8), handle: hex(9) }, unexpected),
      unavailable,
    );
    restarted.advanceHead(election, first, next);
    assert.throws(() => restarted.reserve(original, unexpected), unavailable);
    const fresh = { ...original, oldId: hex(10), nonce: hex(11) };
    assert.throws(() => restarted.reserve(fresh, unexpected), unavailable);
    assert.throws(() => restarted.advanceHead(election, next, first), unavailable);
    assert.throws(
      () => restarted.advanceHead(election, first, { root: hex(12), size: 14 }),
      unavailable,
    );
    assert.deepEqual(Buffer.from(restarted.reserve({ ...fresh, head: next }, verified)), approved);
  } finally {
    restarted.close();
  }
}

type Contest = "transition" | "nonce" | "retry";
function raceRequest(contest: Contest, side: string) {
  const r = request();
  if (side === "left" || contest === "retry") return r;
  return contest === "nonce"
    ? { ...r, election: hex(8), handle: hex(9) }
    : { ...r, nonce: hex(10) };
}
function worker(path: string, contest: Contest, side: string) {
  const store = openPlatformClaims(path);
  assert(typeof process.send === "function");
  process.once("message", (trigger: unknown) => {
    assert.equal(trigger, "go");
    let calls = 0;
    let outcome = "refused";
    try {
      const result = store.reserve(raceRequest(contest, side), () => {
        calls++;
        return Buffer.from(side);
      });
      outcome = Buffer.from(result).toString();
    } catch (error) {
      assert(error instanceof Error && error.message === unavailable.message);
    } finally {
      store.close();
    }
    assert(typeof process.send === "function");
    process.send(outcome + "/" + calls);
    process.disconnect();
  });
  process.send("ready");
}
async function race(path: string, contest: Contest) {
  initialize(path);
  const sides = ["left", "right"];
  const children = sides.map((side) =>
    fork(import.meta.filename, ["worker", path, contest, side], { execArgv: [] }),
  );
  try {
    let ready = 0;
    const replies = await Promise.all(
      children.map(
        (child) =>
          new Promise<string>((resolve, reject) => {
            child.once("error", reject);
            child.once("exit", () => reject(Error("worker exited before replying")));
            child.on("message", (reply: unknown) => {
              if (reply === "ready") {
                if (++ready === children.length) for (const peer of children) peer.send("go");
              } else if (typeof reply === "string") resolve(reply);
              else reject(Error("invalid registrar worker reply"));
            });
          }),
      ),
    );
    const winner = sides.find((side) => replies.includes(side + "/1"));
    assert(winner);
    const loser = winner === "left" ? "right" : "left";
    assert.deepEqual(
      replies.toSorted(),
      [winner + "/1", contest === "retry" ? winner + "/0" : "refused/0"].toSorted(),
    );
    const reopened = openPlatformClaims(path);
    try {
      assert.equal(
        Buffer.from(reopened.reserve(raceRequest(contest, winner), unexpected)).toString(),
        winner,
      );
      if (contest !== "retry")
        assert.throws(() => reopened.reserve(raceRequest(contest, loser), unexpected), unavailable);
    } finally {
      reopened.close();
    }
  } finally {
    for (const child of children) child.kill();
  }
}

function interrupted(path: string, phase: "before" | "after") {
  initialize(path);
  const child = spawnSync(process.execPath, [import.meta.filename, "crash", path, phase], {
    encoding: "utf8",
    timeout: 30000,
  });
  assert.ifError(child.error);
  assert.equal(child.signal, "SIGKILL", child.stderr);
  assert.equal(child.stdout, phase);
  const store = openPlatformClaims(path);
  try {
    let calls = 0;
    const decision = store.reserve(request(), () => {
      calls++;
      return Buffer.from("new decision");
    });
    assert.equal(calls, phase === "before" ? 1 : 0);
    assert.deepEqual(
      Buffer.from(decision),
      phase === "before" ? Buffer.from("new decision") : approved,
    );
    assert.throws(() => store.reserve({ ...request(), nonce: hex(8) }, unexpected), unavailable);
  } finally {
    store.close();
  }
}

const [, , mode, path, action, side] = process.argv;
if (mode === "worker") {
  assert(path && (action === "transition" || action === "nonce" || action === "retry") && side);
  worker(path, action, side);
} else if (mode === "crash") {
  assert(path && (action === "before" || action === "after"));
  const store = openPlatformClaims(path);
  killAtCommit(action, () => action);
  store.reserve(request(), verified);
  assert.fail("disposable claimant survived its commit boundary");
} else {
  const dir = mkdtempSync(join(tmpdir(), "sv-platform-claim-"));
  try {
    exercise(join(dir, "restart.sqlite"));
    for (const scenario of ["transition", "nonce", "retry"] as const)
      await race(join(dir, scenario + ".sqlite"), scenario);
    for (const phase of ["before", "after"] as const)
      interrupted(join(dir, phase + ".sqlite"), phase);
    console.log(
      "Registrar reservations survived restart and interrupted commits; concurrent replacements preserved the nonce and account transition.",
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
