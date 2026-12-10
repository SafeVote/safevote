/* Model-based test of the local intake. Simulated runs of specs/intake.qnt are replayed against
   `openIntake` on a temporary SQLite file, with real encrypted returns and the real Lean check.
   After every step the model's reply and durable state must equal what the code returned and
   what SQLite holds. Traces are generated here from fixed seeds and are not kept. */
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import type { ChildProcess, SpawnOptions } from "node:child_process";
import { EventEmitter } from "node:events";
import { cpSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { availableParallelism, tmpdir } from "node:os";
import { join } from "node:path";
import { performance } from "node:perf_hooks";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import { openIntake } from "../../remote/intake.ts";
import { setup } from "../../remote/operations.ts";
import { B, W, read } from "../../remote/shared.ts";
import type {
  Credential,
  Election,
  Envelope,
  ProposedClose,
  Receipt,
} from "../../remote/shared.ts";

const specs = fileURLToPath(new URL("..", import.meta.url));
const quint = join(specs, "node_modules", "@informalsystems", "quint", "dist", "src", "cli.js");
/** Each simulator run: where it starts, the relation it walks, its seed and how many traces. */
const runs = [
  { init: "initAtOpening", step: "explore", seed: "0x5afe", traces: 240 },
  { init: "init", step: "stepSkew", seed: "0xb0c5", traces: 60 },
] as const;
const steps = 20;
// The `intake` instance in intake.qnt: the window is opens <= time < stops and these keys are listed.
const opens = 1,
  stops = 3,
  listed = ["alice", "bob"];
/** The second that the model calls 0. */
const origin = 1_700_000_000;
/** The choice each model ballot marks. Fresh randomness alone already makes the envelopes differ. */
const marks = new Map([
  ["x", 0],
  ["y", 1],
]);
const flaws = ["Sound", "Unsigned", "BadProof"] as const;

type Flaw = (typeof flaws)[number];
type Packet = { voter: string; revision: number; ballot: string; flaw: Flaw };
type Row = { slot: number; time: number; voter: string; revision: number; ballot: string };
/** What the model says a step returned. */
type Reply =
  | { kind: "quiet" | "verifying" | "none" }
  | { kind: "refused"; code: string }
  | { kind: "receipt" | "latest"; row: Row }
  | { kind: "exported"; rows: Row[] };
/** What the code returned for the same step. */
type Observed =
  | { kind: "quiet" | "verifying" | "none" }
  | { kind: "refused"; code: string }
  | { kind: "receipt"; ticket: Receipt }
  | { kind: "latest"; packet: unknown; ticket: unknown }
  | { kind: "exported"; file: string; summary: ProposedClose };
type Prepared = { wire: Envelope; text: string; tracker: string };
type Fixture = {
  root: string;
  poll: string;
  pin: string;
  e: Election;
  credentials: Map<string, Credential>;
  prepared: Map<string, Prepared>;
};
/** A verifier process whose exit the intake has not yet been told about. */
type Held = { release(): void };
type Flight = { held: Held; settled: Promise<Observed> };
type Tally = { traces: number; steps: number; replies: Map<string, number> };

// Informal Trace Format values, read without trusting their shape.
const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const isList = (value: unknown): value is unknown[] => Array.isArray(value);
function fields(value: unknown): Record<string, unknown> {
  assert(isRecord(value), "expected a record");
  return value;
}
function list(value: unknown): unknown[] {
  assert(isList(value), "expected a list");
  return value;
}
function str(value: unknown): string {
  assert(typeof value === "string", "expected a string");
  return value;
}
function int(value: unknown): number {
  const digits = fields(value)["#bigint"];
  assert(typeof digits === "string", "expected an integer");
  return Number(digits);
}
function variant(value: unknown): { tag: string; value: unknown } {
  const { tag, value: inner } = fields(value);
  return { tag: str(tag), value: inner };
}
/** A state variable by its name, whatever instance prefix the simulator gave it. */
function variable(state: Record<string, unknown>, name: string): unknown {
  for (const [key, value] of Object.entries(state))
    if (key === name || key.endsWith("::" + name)) return value;
  throw Error("the trace has no variable " + name);
}
function rowOf(value: unknown): Row {
  const row = fields(value);
  return {
    slot: int(row["slot"]),
    time: int(row["time"]),
    voter: str(row["voter"]),
    revision: int(row["revision"]),
    ballot: str(row["ballot"]),
  };
}
function packetOf(value: unknown): Packet {
  const packet = fields(value),
    tag = variant(packet["flaw"]).tag,
    flaw = flaws.find((known) => known === tag);
  assert(flaw, "unknown flaw " + tag);
  return {
    voter: str(packet["voter"]),
    revision: int(packet["revision"]),
    ballot: str(packet["ballot"]),
    flaw,
  };
}
function replyOf(value: unknown): Reply {
  const reply = variant(value);
  switch (reply.tag) {
    case "Quiet":
      return { kind: "quiet" };
    case "Verifying":
      return { kind: "verifying" };
    case "NoReturn":
      return { kind: "none" };
    case "Refused":
      return { kind: "refused", code: str(reply.value) };
    case "Receipt":
      return { kind: "receipt", row: rowOf(reply.value) };
    case "Latest":
      return { kind: "latest", row: rowOf(reply.value) };
    case "Exported":
      return { kind: "exported", rows: list(reply.value).map(rowOf) };
    default:
      throw Error("unknown reply " + reply.tag);
  }
}
/** A trace value in a form short enough to print. */
function plain(value: unknown): unknown {
  if (isList(value)) return value.map(plain);
  if (!isRecord(value)) return value;
  if (typeof value["#bigint"] === "string") return Number(value["#bigint"]);
  if (isList(value["#set"])) return value["#set"].map(plain);
  if (isList(value["#tup"])) return value["#tup"].map(plain);
  if (typeof value["tag"] === "string" && "value" in value) {
    const inner = plain(value["value"]);
    return isList(inner) && inner.length === 0 ? value["tag"] : { [value["tag"]]: inner };
  }
  return Object.fromEntries(Object.entries(value).map(([key, inner]) => [key, plain(inner)]));
}
const label = (reply: Reply | Observed): string =>
  reply.kind === "refused" ? "refused " + reply.code : reply.kind;
const refusal = (error: unknown): Observed => ({
  kind: "refused",
  code: error instanceof Error ? error.message : String(error),
});
const ascending = (a: number, b: number): number => a - b;
const flip = (hex: string): string => (hex.startsWith("f") ? "0" : "f") + hex.slice(1);

/** Set while one `accept` call runs its first part: called if that call starts the verifier. */
let verifierStarted: ((held: Held) => void) | undefined;
/* The intake awaits the verifier process, and which of two waiting requests is answered first is
   decided by the operating system. The model chooses that order, so the test holds back each
   verifier's `close` event until the trace commits that request. The process itself runs
   unchanged, and no intake code is replaced. */
function gateVerifier(): void {
  const builtin = process.getBuiltinModule("node:child_process"),
    start = builtin.spawn;
  const gated = (command: string, args: readonly string[], options: SpawnOptions): ChildProcess => {
    const child = start(command, args, options),
      waiting: unknown[][] = [];
    let open = false;
    Object.defineProperty(child, "emit", {
      value(event: string | symbol, ...rest: unknown[]): boolean {
        if (event !== "close" || open)
          return EventEmitter.prototype.emit.call(child, event, ...rest);
        waiting.push(rest);
        return true;
      },
    });
    const announce = verifierStarted;
    verifierStarted = undefined;
    if (!announce) throw Error("a verifier started outside a receive step");
    announce({
      release(): void {
        open = true;
        for (const rest of waiting.splice(0))
          EventEmitter.prototype.emit.call(child, "close", ...rest);
      },
    });
    return child;
  };
  Object.defineProperty(builtin, "spawn", { value: gated });
  syncBuiltinESMExports();
}

/** One rehearsal election per process. Every trace starts from a copy of its empty intake. */
async function fixture(root: string): Promise<Fixture> {
  const poll = join(root, "poll");
  const { pin } = await setup(poll, {
    start: origin + opens,
    seconds: stops - opens,
    participants: listed.length,
    manifest: { title: "Model", contests: [["Measure", ["Yes", "No"]]] },
  });
  const box = await openIntake(join(poll, "intake"));
  box.close();
  return { root, poll, pin, e: box.e, credentials: new Map(), prepared: new Map() };
}
async function credential(f: Fixture, name: string): Promise<Credential> {
  const known = f.credentials.get(name);
  if (known) return known;
  const seat = listed.indexOf(name) + 1;
  // A name the model does not list gets a fresh key: it signs correctly and is not on the roll.
  const pass =
    seat > 0
      ? readFileSync(join(f.poll, "voters", `${seat}.pass`), "utf8").trim()
      : W.hex(B.random(12));
  const made = await B.unlock(
    seat > 0 ? read(join(f.poll, "voters", `${seat}.json`)) : await B.register(pass),
    pass,
  );
  f.credentials.set(name, made);
  return made;
}
/** The real envelope a model packet stands for, prepared once and reused by every trace. */
async function envelope(f: Fixture, packet: Packet): Promise<Prepared> {
  const name = `${packet.voter}/${packet.revision}/${packet.ballot}/${packet.flaw}`;
  const known = f.prepared.get(name);
  if (known) return known;
  const who = await credential(f, packet.voter);
  let wire: Envelope;
  if (packet.flaw === "Sound") {
    const mark = marks.get(packet.ballot);
    assert(mark !== undefined, "no choice for ballot " + packet.ballot);
    const draft = await B.prepare(f.e, who.voter, packet.revision, [mark]);
    wire = await B.authorize(f.e, who, draft.body);
  } else {
    const [body, signed] = (await envelope(f, { ...packet, flaw: "Sound" })).wire;
    if (packet.flaw === "Unsigned") wire = [body, flip(signed)];
    else {
      // The voter signs a ballot whose first contest proof no longer verifies.
      const broken = structuredClone(body),
        proof = broken[2][0]?.[1];
      assert(proof, "the ballot has no contest proof");
      proof[1] = flip(proof[1]);
      wire = await B.authorize(f.e, who, broken);
    }
  }
  const made = { wire, text: JSON.stringify(wire), tracker: W.hex(await B.tracker(f.e, wire[0])) };
  f.prepared.set(name, made);
  return made;
}
const sound = (f: Fixture, row: Row): Promise<Prepared> =>
  envelope(f, { voter: row.voter, revision: row.revision, ballot: row.ballot, flaw: "Sound" });

/** What the database file holds, read through a second connection. Rows are in column order. */
function persisted(directory: string): {
  rows: unknown[][];
  frozen: unknown;
  terminal: unknown;
  ended: unknown;
} {
  const db = new DatabaseSync(join(directory, "box.sqlite"), { readOnly: true });
  try {
    const state = db.prepare("SELECT frozen,terminal,ended FROM election WHERE id=1").get();
    return {
      rows: db
        .prepare("SELECT slot,voter,revision,received,packet,receipt FROM admissions ORDER BY slot")
        .all()
        .map((row) => Object.values(row)),
      frozen: state?.["frozen"],
      terminal: state?.["terminal"],
      ended: state?.["ended"],
    };
  } finally {
    db.close();
  }
}

async function replay(f: Fixture, file: string, tally: Tally): Promise<void> {
  const trace: unknown = JSON.parse(readFileSync(file, "utf8"));
  const states = list(fields(trace)["states"]).map(fields);
  const home = mkdtempSync(join(f.root, "run-")),
    directory = join(home, "intake");
  cpSync(join(f.poll, "intake"), directory, { recursive: true });
  let now = 0;
  const clock = (): number => origin + now;
  let box = await openIntake(directory, clock);
  const flights = new Map<number, Flight>();
  /** The receipt first returned for each slot, as text. */
  const issued: string[] = [];
  /** The close digest of the last export. */
  let closed: string | null = null,
    exports = 0;
  const history: string[] = [];

  async function receive(connection: number, packet: Packet): Promise<Observed> {
    const prepared = await envelope(f, packet);
    const started = new Promise<Held>((resolve) => {
      verifierStarted = resolve;
    });
    const settled = box
      .accept(prepared.wire)
      .then((ticket): Observed => ({ kind: "receipt", ticket }), refusal);
    const first = await Promise.race([settled, started]);
    verifierStarted = undefined;
    if (!("release" in first)) return first;
    flights.set(connection, { held: first, settled });
    return { kind: "verifying" };
  }
  function commit(connection: number): Promise<Observed> {
    const flight = flights.get(connection);
    assert(flight, `connection ${connection} has nothing in the verifier`);
    flights.delete(connection);
    flight.held.release();
    return flight.settled;
  }
  /** Requests still in the verifier find the database closed and are never answered. */
  async function stop(): Promise<void> {
    box.close();
    for (const flight of flights.values()) {
      flight.held.release();
      const orphan = await flight.settled;
      assert.equal(orphan.kind, "refused", "a request cut off by the restart was answered");
    }
    flights.clear();
  }
  function freeze(): Observed {
    const target = join(home, `board-${exports++}`);
    try {
      return { kind: "exported", file: target, summary: box.freeze(target) };
    } catch (error) {
      return refusal(error);
    }
  }
  async function status(name: string): Promise<Observed> {
    const who = await credential(f, name);
    try {
      const found = box.lookup(who.voter);
      return found ? { kind: "latest", packet: found[0], ticket: found[1] } : { kind: "none" };
    } catch (error) {
      return refusal(error);
    }
  }
  async function act(action: string, picks: Record<string, unknown>): Promise<Observed> {
    const picked = (name: string): unknown => {
      const choice = variant(picks[name]);
      assert.equal(choice.tag, "Some", `${action} did not pick ${name}`);
      return choice.value;
    };
    switch (action) {
      case "init":
      case "initAtOpening":
      case "tick":
      case "clockBack":
        return { kind: "quiet" };
      case "receiveAny":
      case "receiveNext":
      case "receiveSeen":
        return receive(int(picked("c")), packetOf(picked("p")));
      case "commitAny":
        return commit(int(fields(picked("job"))["conn"]));
      case "statusAny":
        return status(str(picked("v")));
      case "freeze":
      case "freezeDue":
        return freeze();
      case "freezeInterrupted":
        // The export has nowhere to write. The first transaction commits and a file error follows.
        assert.throws(() => box.freeze(join(home, "absent", "board")), { code: "ENOENT" });
        return { kind: "quiet" };
      case "restart":
        await stop();
        box = await openIntake(directory, clock);
        return { kind: "quiet" };
      default:
        throw Error("the trace takes an action this test cannot replay: " + action);
    }
  }
  async function agree(expected: Reply, observed: Observed): Promise<void> {
    assert.equal(label(observed), label(expected));
    if (expected.kind === "receipt" && observed.kind === "receipt") {
      const { row } = expected,
        { tracker } = await sound(f, row);
      assert.deepEqual(observed.ticket.slice(0, 4), [
        f.pin,
        String(row.slot),
        String(origin + row.time),
        tracker,
      ]);
      await B.receipt(f.e, observed.ticket, tracker);
      // A retry must return the receipt first issued for the slot, not a new signature.
      issued[row.slot] ??= JSON.stringify(observed.ticket);
      assert.equal(JSON.stringify(observed.ticket), issued[row.slot]);
    }
    if (expected.kind === "latest" && observed.kind === "latest") {
      assert.equal(JSON.stringify(observed.packet), (await sound(f, expected.row)).text);
      assert.equal(JSON.stringify(observed.ticket), issued[expected.row.slot]);
    }
    if (expected.kind === "exported" && observed.kind === "exported") {
      const lines = readFileSync(observed.file, "utf8").split("\n");
      const rows = await Promise.all(
        expected.rows.map(
          async (row) => `["cast",${(await sound(f, row)).text},${issued[row.slot]}]`,
        ),
      );
      assert.deepEqual(
        lines.filter((line) => line.startsWith('["cast",')),
        rows,
      );
      assert.equal(observed.summary.electionPin, f.pin);
      assert.equal(observed.summary.admissions, rows.length);
      closed = observed.summary.close;
    }
  }
  /** The durable state of the model against the database file. */
  async function durable(state: Record<string, unknown>): Promise<void> {
    const stored = persisted(directory);
    const rows = await Promise.all(
      list(variable(state, "log"))
        .map(rowOf)
        .map(async (row, slot) => [
          slot,
          (await credential(f, row.voter)).voter,
          row.revision,
          origin + row.time,
          (await sound(f, row)).text,
          issued[slot],
        ]),
    );
    assert.deepEqual(stored.rows, rows);
    assert.equal(stored.frozen, variable(state, "frozen") === true ? 1 : 0);
    assert.equal(stored.ended, variable(state, "ended") === true ? 1 : 0);
    assert.equal(
      stored.terminal,
      variant(variable(state, "terminal")).tag === "Some" ? closed : null,
    );
    assert.deepEqual(
      [...flights.keys()].toSorted(ascending),
      list(fields(variable(state, "inflight"))["#set"])
        .map((job) => int(fields(job)["conn"]))
        .toSorted(ascending),
    );
  }

  try {
    for (const state of states) {
      const action = str(state["mbt::actionTaken"]),
        picks = fields(state["mbt::nondetPicks"]),
        expected = replyOf(variable(state, "reply"));
      const chosen = Object.entries(picks)
        .filter(([, choice]) => variant(choice).tag === "Some")
        .map(([name, choice]) => `${name}=${JSON.stringify(plain(variant(choice).value))}`);
      history.push(
        [action, ...chosen, "->", JSON.stringify(plain(variable(state, "reply")))].join(" "),
      );
      now = int(variable(state, "now"));
      const observed = await act(action, picks);
      await agree(expected, observed);
      await durable(state);
      tally.steps++;
      tally.replies.set(label(expected), (tally.replies.get(label(expected)) ?? 0) + 1);
    }
    await stop();
    tally.traces++;
    rmSync(home, { recursive: true });
  } catch (error) {
    console.error(`The model and the code diverge at the last step of this run of ${file}:`);
    for (const [index, line] of history.entries()) console.error(`  ${index} ${line}`);
    console.error(`The database is kept in ${directory}`);
    throw error;
  }
}

/** Replays every trace whose position in `directory` falls to this share. */
async function replayShare(directory: string, share: number, shares: number): Promise<void> {
  gateVerifier();
  const root = mkdtempSync(join(tmpdir(), "sv-mbt-intake-"));
  const f = await fixture(root);
  const tally: Tally = { traces: 0, steps: 0, replies: new Map() };
  const files = readdirSync(directory)
    .filter((name) => name.endsWith(".itf.json"))
    .toSorted();
  for (const [index, name] of files.entries())
    if (index % shares === share) await replay(f, join(directory, name), tally);
  rmSync(root, { recursive: true });
  console.log(JSON.stringify({ ...tally, replies: Object.fromEntries(tally.replies) }));
}

const seconds = (from: number, to: number): string => ((to - from) / 1000).toFixed(1);

/** Writes the traces of every simulator run into `directory`. */
function simulate(directory: string): void {
  for (const [index, run] of runs.entries()) {
    const done = spawnSync(
      process.execPath,
      [
        quint,
        "run",
        join(specs, "intake.qnt"),
        "--main=intake",
        "--backend=typescript",
        "--mbt",
        "--no-invariant",
        "--verbosity=0",
        `--init=${run.init}`,
        `--step=${run.step}`,
        `--seed=${run.seed}`,
        `--max-samples=${run.traces}`,
        `--n-traces=${run.traces}`,
        `--max-steps=${steps}`,
        `--out-itf=${join(directory, `${index}-{seq}.itf.json`)}`,
      ],
      { encoding: "utf8" },
    );
    assert.equal(done.status, 0, `quint run failed: ${done.stdout}${done.stderr}`);
  }
}

async function main(): Promise<void> {
  const began = performance.now();
  const directory = mkdtempSync(join(tmpdir(), "sv-mbt-traces-"));
  simulate(directory);
  const simulated = performance.now();
  const shares = Math.max(1, Math.min(8, availableParallelism()));
  const self = fileURLToPath(import.meta.url);
  const results = await Promise.all(
    Array.from(
      { length: shares },
      (_, share) =>
        new Promise<{ code: number | null; out: string }>((resolve, reject) => {
          const child = spawn(
            process.execPath,
            [...process.execArgv, self, "--replay", directory, String(share), String(shares)],
            { stdio: ["ignore", "pipe", "inherit"] },
          );
          const chunks: Buffer[] = [];
          child.stdout.on("data", (chunk: Buffer) => chunks.push(chunk));
          child.on("error", reject);
          child.on("close", (code) => resolve({ code, out: Buffer.concat(chunks).toString() }));
        }),
    ),
  );
  if (results.some((result) => result.code !== 0)) {
    console.error(`intake model-based test failed. The traces are kept in ${directory}`);
    process.exitCode = 1;
    return;
  }
  let traces = 0,
    count = 0;
  const replies = new Map<string, number>();
  for (const result of results) {
    const share = fields(JSON.parse(result.out));
    traces += Number(share["traces"]);
    count += Number(share["steps"]);
    for (const [reply, times] of Object.entries(fields(share["replies"])))
      replies.set(reply, (replies.get(reply) ?? 0) + Number(times));
  }
  rmSync(directory, { recursive: true });
  console.log(
    `intake model-based test: ${traces} traces and ${count} steps agree with remote/intake.ts`,
  );
  for (const [reply, times] of [...replies].toSorted(([a], [b]) => a.localeCompare(b)))
    console.log(`  ${String(times).padStart(5)}  ${reply}`);
  console.log(
    `  simulated in ${seconds(began, simulated)} s, replayed in ${seconds(simulated, performance.now())} s by ${shares} processes`,
  );
}

const [mode, directory, share, shares] = process.argv.slice(2);
if (mode === "--replay" && directory !== undefined)
  await replayShare(directory, Number(share), Number(shares));
else await main();
