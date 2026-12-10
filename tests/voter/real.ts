/* Case: the main journey once more with the real protocol library against the real service,
   both in this process. Every other case fakes them. What the device keeps, the history of the
   tab and the files are still the fakes, which write down every call. */
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { servedMillis } from "../../remote/intake-time.ts";
import type { Ports, Service } from "../../remote/client/logic/ports.ts";
import type { Intent } from "../../remote/client/logic/state.ts";
import { decrypt, publish, seal, setup, tally, witness } from "../../remote/operations.ts";
import { serve, type Served } from "../../remote/server.ts";
import { B, W } from "../../remote/shared.ts";
import type { Picked } from "../../ui/session.ts";
import { localBox } from "../helpers.ts";
import type { World } from "./fakes.ts";
import { everything, test, type Bench, type Case, type Run } from "./harness.ts";

const list = (value: unknown): value is unknown[] => Array.isArray(value);
/** The pieces of an answer, as text. */
async function* pieces(body: ReadableStream<Uint8Array>): AsyncGenerator<string, void, void> {
  const decoder = new TextDecoder();
  const reader = body.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    yield decoder.decode(value, { stream: true });
  }
  yield decoder.decode();
}
/** The service of this case, asked over HTTP as a page asks it. */
function serviceAt(origin: string, world: World): Service {
  return {
    async ask(path, body) {
      const sent = body === undefined ? undefined : JSON.stringify(body);
      world.calls.push({ name: `service ${path}`, detail: sent });
      const response = await fetch(
        origin + path,
        sent === undefined
          ? {}
          : { method: "POST", headers: { "Content-Type": "application/json" }, body: sent },
      );
      const served = servedMillis(response.headers);
      const value: unknown = await response.json();
      return { status: response.status, value, served };
    },
    async record() {
      world.calls.push({ name: "service /record", detail: undefined });
      const response = await fetch(origin + "/record");
      return response.ok && response.body ? pieces(response.body) : null;
    },
  };
}
/** The same port, with every call of it written down among the calls of the world. */
function noting<Port extends object>(world: World, name: string, port: Port): Port {
  return new Proxy(port, {
    get(target, part, receiver): unknown {
      const value: unknown = Reflect.get(target, part, receiver);
      if (typeof value !== "function" || typeof part !== "string") return value;
      return (...given: unknown[]): unknown => {
        world.calls.push({ name: `${name}.${part}`, detail: null });
        return Reflect.apply(value, target, given);
      };
    },
  });
}
/** The ports of a page of this service: the real library, the real service and the clock of this machine. */
const realPorts =
  (origin: string) =>
  (world: World): Ports => ({
    ...world.ports,
    service: serviceAt(origin, world),
    clock: { now: () => Date.now() },
    box: noting(world, "box", B),
    verifier: noting(world, "verifier", W),
    count: noting(world, "count", SafeVoteCount),
  });
/** The calls among `names`, in the order they were made. */
const order = (run: Run, names: readonly string[]): string[] =>
  run.world.names().filter((name) => names.includes(name));

/**
 * The journey. Whatever has to be closed when it is over, however it ends, is added to `closers`.
 */
async function journey(
  bench: Bench,
  root: string,
  closers: (() => Promise<unknown>)[],
): Promise<void> {
  const start = Math.floor(Date.now() / 1000) - 1;
  const { pin, stop } = await setup(root, { start, seconds: 600, participants: 1 });
  // The service decides by its own clock, which this case moves to the close.
  let now = start + 60;
  const srv: Served = await serve(join(root, "intake"), { port: 0, clock: () => now });
  closers.push(() => new Promise((done) => srv.server.close(done)));
  const ports = realPorts(srv.origin);
  const keyFile = readFileSync(join(root, "voters/1.json"), "utf8");
  const passphrase = readFileSync(join(root, "voters/1.pass"), "utf8").trim();

  // The link opens the election once the library has checked it against the code.
  const run = bench.open({ linked: pin }, ports);
  await run.send({ type: "start" });
  assert.equal(run.on("open").code, pin);
  assert.deepEqual(order(run, ["service /election", "box.election", "show open"]), [
    "service /election",
    "box.election",
    "show open",
  ]);
  await run.send({ type: "election.confirm" });
  const unlock = (file: Picked): Intent => ({ type: "key.open", file, passphrase });
  await run.send(unlock(run.world.file("voting-key.json", keyFile)));
  const ballot = run.on("mark");
  assert.deepEqual(
    ballot.contests.map((contest) => contest.choices.length),
    [4, 3],
  );

  // The ballot is sealed, checked, opened once to see that it holds the choices, and sealed again.
  await run.send({ type: "ballot.mark", contest: 0, choice: 0 });
  await run.send({ type: "ballot.mark", contest: 1, choice: 1 });
  await run.send({ type: "ballot.review" });
  run.on("review");
  await run.send({ type: "draft.check" });
  assert.equal(run.on("mark").notice, "draft-matched");
  await run.send({ type: "ballot.review" });
  assert.deepEqual(run.on("review").marks, [0, 1]);

  // It is saved as it is sent, and the receipt is checked before it is shown.
  await run.send({ type: "ballot.cast" });
  const receipt = run.on("receipt");
  const steps = ["box.authorize", "saved.write", "service /cast", "box.receipt", "saved.remove"];
  assert.deepEqual(order(run, [...steps, "show receipt"]).slice(-6), [...steps, "show receipt"]);
  const [written] = run.world.called("saved.write");
  const [sent] = run.world.called("service /cast");
  assert.ok(written && sent && typeof sent.detail === "string");
  assert.equal(written.detail, sent.detail);
  // The tracker on the receipt is the one of the ballot that went out.
  const published: unknown = await (await fetch(srv.origin + "/election")).json();
  const packet: unknown = JSON.parse(sent.detail);
  assert.ok(list(published) && list(packet));
  const election = await B.election(pin, published[1]);
  assert.equal(receipt.tracker, W.hex(await B.tracker(election, packet[0])));
  await run.send({ type: "receipt.save" });
  const [handed] = run.world.handed;
  assert.ok(handed && handed.file.kind === "receipt");
  assert.equal(handed.file.content[3], receipt.tracker);

  // Before the close there is no record to count.
  await run.send({ type: "task.choose", task: "verify" });
  await run.send({ type: "result.check", code: pin, receipt: null, record: null });
  assert.deepEqual(run.on("check").failure, {
    intent: "result.check",
    code: "result-before-close",
    closes: stop,
  });

  // The election is closed, counted and published, and the page counts the record again.
  now = stop;
  const out = (name: string): string => join(root, name);
  localBox(srv).freeze(out("board"));
  const signatures = await Promise.all(
    [1, 2, 4].map((i) => witness(join(root, "witnesses", i + ".json"), out("board"), () => now)),
  );
  seal(pin, out("board"), out("sealed"), signatures);
  const shares = await Promise.all(
    [1, 3].map((i) => decrypt(join(root, "guardians", i + ".json"), out("sealed"), () => now)),
  );
  await tally(pin, out("sealed"), out("result"), shares);
  publish(join(root, "intake"), out("result"));
  await run.send({ type: "result.check", code: pin, receipt: null, record: null });
  const result = run.on("result");
  assert.equal(result.outcome, "counted");
  assert.deepEqual([result.voters, result.ballots], [1, 1]);
  assert.deepEqual(
    result.contests.map((contest) => contest.votes),
    [
      [1, 0, 0, 0],
      [0, 1, 0],
    ],
  );
  assert.deepEqual(order(run, ["count.recount", "show result"]).slice(-2), [
    "count.recount",
    "show result",
  ]);

  // The key is opened on another page: what the service holds is believed once it is checked.
  const later = bench.open({ linked: pin }, ports);
  await later.send({ type: "start" });
  later.on("closed");
  await later.send({ type: "receipt.recover" });
  await later.send(unlock(later.world.file("voting-key.json", keyFile)));
  const again = later.on("receipt");
  assert.deepEqual([again.origin, again.tracker], ["recovered", receipt.tracker]);
  assert.deepEqual(order(later, ["verifier.signed", "box.receipt", "show receipt"]), [
    "verifier.signed",
    "box.receipt",
    "show receipt",
  ]);

  // Neither page ever showed the passphrase or wrote it down.
  for (const one of [run, later]) {
    assert.equal(everything(one.states).includes(passphrase), false);
    assert.equal(everything(one.world.logs).includes(passphrase), false);
  }
}

export const real: readonly Case[] = [
  test("the main journey holds with the real library against the real service", async (t) => {
    const folder = mkdtempSync(join(tmpdir(), "sv-voter-"));
    const closers: (() => Promise<unknown>)[] = [];
    try {
      await journey(t, join(folder, "election"), closers);
    } finally {
      for (const close of closers) await close();
      rmSync(folder, { recursive: true, force: true });
    }
  }),
];
