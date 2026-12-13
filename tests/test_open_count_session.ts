// Exercise organizer confirmation through controllable ports without drawing the page.
import assert from "node:assert/strict";
import {
  createOpenCountSession,
  type OpenCountState,
} from "../remote/organizer/logic/open-count.ts";
import type { OpenCountScope, OpenCountReport } from "../remote/organizer/open-count-port.ts";

const otherOwner = Buffer.alloc(32, 1).toString("base64url");
const scope: OpenCountScope = {
  definition: "ab".repeat(32),
  election: "cd".repeat(32),
  prefix: "ef".repeat(32),
};
const report: OpenCountReport = {
  definition: scope.definition,
  election: scope.election,
  digest: "01".repeat(32),
  counted: 2,
  contests: [{ id: "city", totals: [1, 1], writeIns: [] }],
};

function harness() {
  const owner = { reference: "A".repeat(43) };
  const writes: OpenCountScope[] = [];
  let reads = 0;
  let displayed: OpenCountState | null = null;
  const backend = {
    load: (): Promise<unknown> => Promise.resolve({ pending: { ...scope } }),
    finish: (): Promise<unknown> => Promise.resolve({ report: structuredClone(report) }),
  };
  const session = createOpenCountSession(
    {
      reference: () => Promise.resolve(owner.reference),
      load: () => {
        reads++;
        return backend.load();
      },
      finish: (approved) => {
        writes.push(structuredClone(approved));
        return backend.finish();
      },
    },
    (value) => {
      displayed = value;
    },
  );
  return { session, backend, owner, writes, reads: () => reads, current: () => displayed };
}

function delayed<T>() {
  const started = Promise.withResolvers<void>();
  const reply = Promise.withResolvers<T>();
  return {
    started: started.promise,
    resolve: reply.resolve,
    run: () => {
      started.resolve();
      return reply.promise;
    },
  };
}

{
  const h = harness();
  await h.session.refresh();
  assert.deepEqual(h.current(), { phase: "review", scope });
  await h.session.confirm();
  assert.equal(h.writes.length, 0);
  h.session.review();
  assert.deepEqual(h.current(), { phase: "confirm", scope });
  h.session.cancel();
  assert.deepEqual(h.current(), { phase: "review", scope });
  await h.session.confirm();
  assert.equal(h.writes.length, 0);
  h.session.review();
  const finished = delayed<unknown>();
  h.backend.finish = finished.run;
  const once = h.session.confirm();
  await finished.started;
  assert.deepEqual(h.current(), { phase: "working", scope });
  const again = h.session.confirm();
  finished.resolve({ report: structuredClone(report) });
  await Promise.all([once, again]);
  assert.deepEqual(h.writes, [scope]);
  assert.deepEqual(h.current(), { phase: "done", report });

  h.backend.load = () => Promise.resolve({ report });
  await h.session.refresh();
  h.session.review();
  await h.session.confirm();
  assert.deepEqual(h.current(), { phase: "done", report });
  assert.equal(h.writes.length, 1);
}

for (const entry of [{ report: null }, { report }]) {
  const h = harness();
  h.backend.load = () => Promise.resolve(entry);
  await h.session.refresh();
  h.session.review();
  await h.session.confirm();
  assert.deepEqual(h.current(), entry.report ? { phase: "done", report } : null);
  assert.equal(h.writes.length, 0);
}

for (const fault of ["lost", "stale", "forbidden", "wrong-definition", "wrong-election"]) {
  const h = harness();
  await h.session.refresh();
  h.session.review();
  h.backend.finish = () => {
    if (fault === "wrong-definition" || fault === "wrong-election") {
      const field = fault === "wrong-definition" ? "definition" : "election";
      return Promise.resolve({ report: { ...report, [field]: "aa".repeat(32) } });
    }
    return Promise.reject(Error(fault));
  };
  await h.session.confirm();
  const phase = fault === "forbidden" ? undefined : fault === "stale" ? "stale" : "uncertain";
  assert.equal(h.current()?.phase, phase, fault);
  h.session.review();
  await h.session.confirm();
  assert.equal(h.writes.length, 1, fault);
  await h.session.refresh();
  assert.equal(h.current()?.phase, "review", fault);
  await h.session.confirm();
  assert.equal(h.writes.length, 1, fault);
}

{
  const h = harness();
  const slow = delayed<unknown>();
  h.backend.load = slow.run;
  const previous = h.session.refresh();
  await slow.started;
  h.backend.load = () => Promise.resolve({ report: null });
  await h.session.refresh();
  slow.resolve({ pending: scope });
  await previous;
  assert.equal(h.current(), null);
  assert.equal(h.reads(), 2);
  assert.equal(h.writes.length, 0);
}

{
  const h = harness();
  const mutable = { ...scope };
  h.backend.load = () => Promise.resolve({ pending: mutable });
  await h.session.refresh();
  mutable.prefix = "12".repeat(32);
  h.session.review();
  await h.session.confirm();
  assert.deepEqual(h.writes, [scope]);
}

for (const load of [
  () => Promise.reject(Error("forbidden")),
  () => Promise.resolve({ pending: scope, report: null }),
  () => Promise.resolve({ pending: { ...scope, prefix: "" } }),
]) {
  const h = harness();
  await h.session.refresh();
  h.session.review();
  h.backend.load = load;
  await assert.rejects(h.session.refresh());
  assert.equal(h.current(), null);
  await h.session.confirm();
  assert.equal(h.writes.length, 0);
}

{
  const h = harness();
  const slow = delayed<unknown>();
  h.backend.load = slow.run;
  const previous = h.session.refresh();
  await slow.started;
  h.owner.reference = otherOwner;
  slow.resolve({ pending: scope });
  await assert.rejects(previous);
  assert.equal(h.current(), null);
  assert.equal(h.writes.length, 0);
}

{
  const h = harness();
  const slow = delayed<unknown>();
  h.backend.finish = slow.run;
  await h.session.refresh();
  h.session.review();
  const previous = h.session.confirm();
  await slow.started;
  h.backend.load = () => Promise.resolve({ report });
  await h.session.refresh();
  assert.deepEqual(h.current(), { phase: "done", report });
  slow.resolve({ report: { ...report, digest: "45".repeat(32) } });
  await previous;
  assert.deepEqual(h.current(), { phase: "done", report });
  assert.deepEqual(h.writes, [scope]);
}

for (const boundary of ["suspend", "dispose", "changed-owner"]) {
  const h = harness();
  const slow = delayed<unknown>();
  h.backend.finish = slow.run;
  await h.session.refresh();
  h.session.review();
  const previous = h.session.confirm();
  await slow.started;
  if (boundary === "changed-owner") h.owner.reference = otherOwner;
  else if (boundary === "dispose") h.session.dispose();
  else h.session.suspend();
  slow.resolve({ report });
  await previous;
  assert.equal(h.current(), null, boundary);
  await h.session.confirm();
  assert.deepEqual(h.writes, [scope], boundary);
}

{
  const h = harness();
  await h.session.refresh();
  h.session.review();
  h.owner.reference = otherOwner;
  await h.session.confirm();
  assert.equal(h.current(), null);
  assert.equal(h.writes.length, 0);
}

console.log("Open count review, scope, cancellation, stale replies and account changes passed.");
