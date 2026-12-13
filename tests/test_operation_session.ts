// Control account changes and delayed replies without a browser or signer.
import assert from "node:assert/strict";
import {
  replacementMatch,
  type Operation,
  type Result,
} from "../remote/organizer/operation-port.ts";
import {
  createOperationSession,
  isOperation,
  isResult,
  operationConflict,
  operationFilename,
  type State,
  type Ports,
} from "../remote/organizer/logic/operation.ts";

assert.equal(operationFilename("replace", Buffer.from("SVA1")), "admissions.sva");
assert.equal(operationFilename("finish", Buffer.from("SVT1")), "record.svt");
assert.equal(operationFilename("finish", Buffer.from("SVX1")), "record.svx");
assert.equal(operationFilename("finish", Buffer.from("SVA1")), undefined);
assert.equal(operationFilename("finish", Buffer.from("SVX")), undefined);

const replace: Operation = {
  action: "replace",
  effect: "void-earlier",
  definition: "ab".repeat(32),
  election: "cd".repeat(32),
  head: { size: 8, root: "ef".repeat(32) },
  target: "01".repeat(32),
  replacement: "02".repeat(32),
  title: "Library hours",
  question: "Open on Sundays?",
};
const finish: Operation = {
  ...replace,
  action: "finish",
  target: null,
  replacement: null,
  effect: null,
};
const result: Result = { action: "finish", counted: 2, totals: [0, 1] };
assert(
  isOperation(replace) &&
    isOperation({ ...replace, effect: "keep-earlier" }) &&
    isOperation(finish),
);
for (const effect of ["void-earlier", "keep-earlier"] as const)
  assert.equal(
    replacementMatch({ ...replace, effect }),
    '"' + replace.target + "." + replace.replacement + "." + effect + '"',
  );
assert.equal(replacementMatch(finish), undefined);
for (const bad of [
  null,
  {},
  { ...replace, extra: true },
  { ...replace, title: " " },
  { ...replace, question: "line\nwrap" },
  { ...replace, definition: replace.definition.toUpperCase() },
  { ...replace, election: 1 },
  { ...replace, head: { ...replace.head, extra: true } },
  { ...replace, head: { ...replace.head, root: "" } },
  { ...replace, target: null },
  { ...replace, replacement: "abc" },
  { ...replace, effect: null },
  { ...replace, effect: undefined },
  { ...replace, effect: "unknown" },
  { ...finish, effect: "keep-earlier" },
  { ...finish, target: replace.target },
  { ...finish, replacement: replace.replacement },
  { ...finish, action: "sign" },
])
  assert(!isOperation(bad));
for (const size of [0, 257, 1.1, NaN])
  assert(!isOperation({ ...replace, head: { ...replace.head, size } }));
assert(isResult(result) && isResult({ action: "replace" }));
for (const bad of [
  null,
  {},
  { ...result, action: "replace" },
  { ...result, extra: true },
  { ...result, counted: 257 },
])
  assert(!isResult(bad));

for (const totals of [[0], [0, 1, 2], [-1, 2], [1, 0.01], [NaN, 1], [true, 1], [257, 0], Array(2)])
  assert(!isResult({ ...result, totals }));

function harness() {
  const events: (State | null)[] = [];
  const writes: Operation[] = [];
  const downloads: Uint8Array[] = [];
  const host = {
    account: "first",
    operation: structuredClone<Operation | null>(replace),
    reply: { result: { action: "replace" } as Result, file: Uint8Array.of(1, 2, 3) },
    error: "",
  };
  const ports: Ports = {
    async reference() {
      return host.account;
    },
    async load() {
      return host.operation;
    },
    async submit(operation) {
      writes.push(structuredClone(operation));
      operation.head.size++;
      if (host.error) throw Error(host.error);
      return host.reply;
    },
    download(action, bytes) {
      assert.equal(action, host.reply.result.action);
      downloads.push(bytes);
    },
  };
  const session = createOperationSession(ports, (state) => events.push(state));
  const current = () => events.at(-1);
  return {
    host,
    ports,
    session,
    writes,
    events,
    downloads,
    current,
    phase: () => current()?.phase,
  };
}

{
  const { host, session, writes, current, phase, downloads } = harness();
  await session.refresh();
  assert.equal(phase(), "review");
  await session.confirm();
  session.review();
  assert.equal(phase(), "confirm");
  session.cancel();
  await session.confirm();
  assert.equal(writes.length, 0);
  session.review();
  host.operation = structuredClone(finish);
  host.reply.result = structuredClone(result);
  await session.refresh();
  await session.confirm();
  assert.equal(phase(), "review");
  assert.equal(writes.length, 0);
  session.review();
  await Promise.all([session.confirm(), session.confirm()]);
  assert.deepEqual(writes, [finish]);
  assert.deepEqual(current(), { operation: finish, phase: "done", result });
  host.reply.file.fill(0);
  await session.download();
  assert.deepEqual(downloads, [Uint8Array.of(1, 2, 3)]);
  host.account = "other";
  await session.download();
  assert.equal(downloads.length, 1);
  assert.equal(phase(), "forbidden");
  assert.equal(current()?.result, null);
}

for (const error of ["stale-review", "stale-election", "stale-head", "recording-pending"])
  assert.equal(operationConflict({ error }), "stale");
for (const invalid of [
  null,
  [],
  {},
  "still-open",
  { error: "other" },
  { error: "outside-window", history: "x" },
])
  assert.equal(operationConflict(invalid), "uncertain");
for (const [operation, error] of [
  [finish, "still-open"],
  [replace, "outside-window"],
] as const) {
  const { host, session, writes, current, phase, downloads } = harness();
  host.operation = structuredClone(operation);
  host.error = operationConflict({ error });
  await session.refresh();
  session.review();
  await session.confirm();
  assert.deepEqual(current(), { operation, phase: error, result: null });
  await session.confirm();
  await session.download();
  assert.deepEqual(downloads, []);
  host.error = "";
  const latest = { ...operation, head: { size: 9, root: "12".repeat(32) } };
  host.operation = latest;
  host.reply.result = operation.action === "finish" ? result : { action: "replace" };
  await session.refresh();
  await session.confirm();
  assert.equal(phase(), "review");
  assert.deepEqual(writes, [operation]);
  session.review();
  await session.confirm();
  assert.deepEqual(writes, [operation, latest]);
  assert.equal(phase(), "done");
}
for (const [operation, error] of [
  [finish, "outside-window"],
  [replace, "still-open"],
] as const) {
  const { host, session, phase } = harness();
  host.operation = operation;
  host.error = operationConflict({ error });
  await session.refresh();
  session.review();
  await session.confirm();
  assert.equal(phase(), "uncertain");
}

for (const fault of ["stale", "forbidden", "lost"]) {
  const { host, session, writes, current, phase } = harness();
  await session.refresh();
  session.review();
  const shown = current();
  assert(shown && host.operation);
  shown.operation.head.size++;
  host.operation.election = "00".repeat(32);
  host.error = fault;
  await session.confirm();
  assert.equal(phase(), fault === "lost" ? "uncertain" : fault);
  assert.deepEqual(writes, [replace]);
  host.error = "";
  await session.confirm();
  assert.deepEqual(writes, fault === "lost" ? [replace, replace] : [replace]);
  assert.equal(phase(), fault === "lost" ? "done" : fault);
}

for (const when of ["before", "after", "beforeDownload"]) {
  const { session, host, ports, writes, downloads, phase } = harness();
  await session.refresh();
  session.review();
  if (when === "before") host.account = "other";
  if (when === "after")
    ports.submit = async (operation) => {
      writes.push(operation);
      host.account = "other";
      return host.reply;
    };
  await session.confirm();
  if (when === "beforeDownload") host.account = "other";
  await session.download();
  assert.equal(phase(), "forbidden");
  assert.equal(writes.length, when === "before" ? 0 : 1);
  assert.equal(downloads.length, 0);
  await assert.rejects(session.refresh(), /forbidden/);
  assert.equal(phase(), undefined);
}

{
  const { host, ports, session, current } = harness();
  host.operation = null;
  await session.refresh();
  assert.equal(current(), null);
  ports.load = async () => {
    throw Error("offline");
  };
  await assert.rejects(session.refresh(), /offline/);
  ports.load = async () => ({ ...replace, target: null });
  await assert.rejects(session.refresh(), /invalid-response/);
  ports.load = async () => {
    host.account = "other";
    return replace;
  };
  await assert.rejects(session.refresh(), /forbidden/);
  assert.equal(current(), null);
}

for (const timing of ["confirm", "reference", "submit", "download"]) {
  const { host, session, ports, writes, downloads, current } = harness();
  await session.refresh();
  session.review();
  const started = Promise.withResolvers<void>();
  const resume = Promise.withResolvers<void>();
  const wait = async () => {
    started.resolve();
    await resume.promise;
  };
  if (timing === "submit")
    ports.submit = async (operation) => {
      writes.push(operation);
      await wait();
      return host.reply;
    };
  if (timing === "download") await session.confirm();
  if (timing === "reference" || timing === "download")
    ports.reference = async () => {
      await wait();
      return host.account;
    };
  if (timing === "confirm") session.suspend();
  const attempt = timing === "download" ? session.download() : session.confirm();
  if (timing !== "confirm") await started.promise;
  session.suspend();
  resume.resolve();
  await attempt;
  await session.confirm();
  assert.equal(current(), null);
  assert.equal(writes.length, timing === "submit" || timing === "download" ? 1 : 0);
  assert.equal(downloads.length, 0);
}

{
  const { session, ports, events, current } = harness();
  const late = Promise.withResolvers<Operation>();
  const started = Promise.withResolvers<void>();
  ports.load = () => {
    started.resolve();
    return late.promise;
  };
  const before = session.refresh();
  await started.promise;
  ports.load = async () => finish;
  await session.refresh();
  late.resolve(replace);
  await before;
  assert.deepEqual(current()?.operation, finish);
  const length = events.length;
  session.dispose();
  await session.refresh();
  session.review();
  await session.confirm();
  assert.equal(events.length, length);
}

for (const bad of [
  { result, file: Uint8Array.of(1) },
  { result: { action: "replace" } as Result, file: new Uint8Array() },
]) {
  const { session, host, phase, downloads } = harness();
  host.reply = bad;
  await session.refresh();
  session.review();
  await session.confirm();
  await session.download();
  assert.equal(phase(), "uncertain");
  assert.equal(downloads.length, 0);
}
console.log(
  "Organizer operations checked explicit consent, exact retries, account switches and late replies.",
);
