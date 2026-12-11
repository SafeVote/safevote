// Independent rehearsal roles receive the witnessed prior and a checkpoint
// reviewed out of band. Only the coordinator assembles and witnesses the log.
import assert from "node:assert/strict";
import { reviewOpening } from "../scripts/rehearse-opening.ts";
import { opening } from "./opening-fixture.ts";
import type { openingHolder } from "./opening-holder.ts";
import { treeHash } from "./reference/log.ts";
import { item } from "./helpers.ts";

type Holder = Awaited<ReturnType<typeof openingHolder>>;
type Row = readonly [Buffer, Buffer];

export async function independentOpeningChecks(
  pinBytes: Uint8Array,
  codeBytes: Uint8Array,
  roles: { east: Holder; west: Holder; canvass: Holder },
  locked: Buffer[],
  checkpoint: (entries: Buffer[]) => Buffer,
  output?: (packet: Buffer, head: { root: string; size: number }) => void,
): Promise<void> {
  const pin = Buffer.from(pinBytes).toString("hex"),
    code = Buffer.from(codeBytes).toString("hex");
  for (const holder of Object.values(roles))
    await holder.ask({ kind: "bind", pin: pinBytes, code: codeBytes });
  assert.equal(
    new Set(Object.values(roles).map((h) => Buffer.from(h.publicKey).toString("hex"))).size,
    3,
  );
  function witness(rows: Row[]) {
    const entries = [...locked, ...rows.map((r) => r[0])];
    const history = checkpoint(entries);
    const scope = {
      pin,
      code,
      root: Buffer.from(treeHash(entries)).toString("hex"),
      size: entries.length,
      permission: "start" as "start" | "hold",
    };
    return {
      evidence: opening(
        history,
        rows.map((r) => r[1]),
      ),
      history,
      scope,
    };
  }
  async function produce(holder: Holder, prior: ReturnType<typeof witness>): Promise<Row> {
    const out = await holder.ask({
      kind: "opening",
      history: prior.history,
      root: prior.scope.root,
      size: prior.scope.size,
    });
    assert.equal(out.length, 2);
    return [Buffer.from(item(out, 0)), Buffer.from(item(out, 1))];
  }
  const first = witness([]);
  const east = await produce(roles.east, first),
    west = await produce(roles.west, first);
  const ready = witness([east, west]);
  const zero = await produce(roles.canvass, ready);
  const full = witness([east, west, zero]);
  const review = (view: typeof full, decision: typeof full.scope | undefined) =>
    reviewOpening(pin, code, view.evidence, () => decision);
  review(full, full.scope);
  if (output) {
    output(full.evidence, { root: full.scope.root, size: full.scope.size });
    return;
  }
  const newer = witness([east, west, zero, await produce(roles.canvass, full)]);
  review(newer, newer.scope);
  assert.throws(() => review(full, newer.scope), /unconfirmed-opening-head/);
  assert.throws(() => review(full, ready.scope), /unconfirmed-opening-head/);
  assert.throws(
    () => review(full, { ...full.scope, root: first.scope.root }),
    /unconfirmed-opening-head/,
  );
  assert.throws(() => review(full, undefined), /unconfirmed-opening-head/);
  assert.throws(
    () => review(full, { ...full.scope, permission: "hold" }),
    /opening-not-authorized/,
  );
  // This signed report covers the locked election, before either guardian.
  const early = await produce(roles.canvass, first);
  const earlier = witness([east, west, early]);
  assert.throws(() => review(earlier, earlier.scope), /incomplete-zero-coverage/);
  // Report at the correct position, genuinely signed for a different root.
  const fork = witness([west, east, zero]);
  assert.throws(() => review(fork, fork.scope), /report.zero/);
  const partial = witness([east]);
  const one = witness([east, await produce(roles.canvass, partial)]);
  assert.throws(() => review(one, one.scope), /insufficient-readiness/);
  // Two distinct proofs (different nonces) from the same enrolled guardian.
  const again = await produce(roles.east, first);
  assert.notDeepEqual(east[0], again[0]);
  const duplicate = witness([east, again]);
  assert.throws(() => review(duplicate, duplicate.scope), /proof.ready/);
  await assert.rejects(
    produce(roles.canvass, { ...ready, scope: { ...ready.scope, root: first.scope.root } }),
    /unconfirmed-opening-prior/,
  );
  await assert.rejects(
    produce(roles.west, { ...ready, history: ready.history.subarray(0, -1) }),
    /unverified-opening-prior/,
  );
}
