// Two real IndexedDB connections, a full navigation and synthetic public bytes.
// The test harness can inspect and damage storage. The bundled module cannot
// read a signing key, call the network or access ballot choices.
import assert from "node:assert/strict";
import { build } from "esbuild";
import { startVoterServer } from "../remote/format2/voter-server.ts";
import type { openRetry, Pending } from "../ui/format2-voter/retry.ts";
import { chosenEngine, launchBrowser } from "./browser.ts";
import { item } from "./helpers.ts";

declare const RetryClient: { openRetry: typeof openRetry };

async function exercise(afterReload: boolean) {
  const open = RetryClient.openRetry;
  const scope = "ab".repeat(32);
  const key = new Uint8Array(32).fill(123);
  const root = "cd".repeat(32);
  const phase = afterReload ? "after reload" : "initial";
  const packet = (n: number): Pending => ({
    head: { size: 256, root },
    tracker: new Uint8Array(32).fill(n),
    submission: new Uint8Array(258).fill(n + 1).subarray(1, 257),
  });
  function need(ok: boolean): asserts ok {
    if (!ok) throw Error("retry test failed " + phase);
  }
  async function refusal(action: Promise<unknown>, message: string) {
    try {
      await action;
    } catch (error) {
      if (error instanceof Error && error.message === message) return;
      throw error;
    }
    throw Error("missing refusal " + message + " " + phase);
  }
  const initial = key.slice();
  const opening = open(scope, initial);
  initial.fill(0);
  const a = await opening;
  if (!afterReload) {
    need((await a.read()) === undefined);
    await refusal(open(scope.toUpperCase(), key), "retry-invalid");
    await refusal(open(scope, key.slice(1)), "retry-invalid");
    const p = packet(41);
    for (const change of [
      { head: { root: "bad", size: 7 } },
      { head: { root: p.head.root, size: 0 } },
      { head: { root: p.head.root, size: 257 } },
      { head: { root: p.head.root, size: 1.2 } },
      { tracker: key.slice(1) },
      { submission: new Uint8Array(0) },
      { submission: new Uint8Array(16 * 1024 * 1024 + 1) },
    ])
      await refusal(a.save({ ...p, ...change }), "retry-invalid");
    const extra = { ...p, marks: "must not be serialized", seed: key };
    const saving = a.save(extra);
    p.tracker.fill(0);
    p.submission.fill(0);
    p.head.root = "00".repeat(32);
    await saving;
    // Leave the connection open for the navigation.
    return;
  }
  const restored = await a.read();
  need(restored !== undefined && restored.head.root === root && restored.head.size === 256);
  need(restored.tracker.length === 32 && restored.tracker.every((x) => x === 41));
  need(restored.submission.length === 256 && restored.submission.every((x) => x === 42));
  const wrong = await open(scope, new Uint8Array(32).fill(88));
  await refusal(wrong.read(), "retry-unavailable");
  await refusal(wrong.clear(restored), "retry-unavailable");
  await refusal(wrong.save(packet(7)), "retry-conflict");
  wrong.close();
  const b = await open(scope, key);
  for (const diff of [
    { head: { ...restored.head, size: 1 } },
    { head: { ...restored.head, root: "ef".repeat(32) } },
    { tracker: packet(7).tracker },
    { submission: packet(7).submission },
  ])
    await refusal(b.clear({ ...restored, ...diff }), "retry-conflict");
  await refusal(b.save(restored), "retry-conflict");
  const clears = await Promise.allSettled([a.clear(restored), b.clear(restored)]);
  need(clears.filter((r) => r.status === "fulfilled").length === 1);
  need((await b.read()) === undefined);
  await refusal(b.clear(restored), "retry-conflict");
  const writes = await Promise.allSettled([a.save(packet(7)), b.save(packet(17))]);
  need(writes.filter((r) => r.status === "fulfilled").length === 1);
  const winner = await a.read();
  need(winner !== undefined && winner.tracker[0] === (writes[0]?.status === "fulfilled" ? 7 : 17));
  await refusal(b.clear(restored), "retry-conflict");
  const other = await open("ef".repeat(32), key);
  need((await other.read()) === undefined);

  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open("safevote.format2.retry");
    req.addEventListener("success", () => resolve(req.result));
    req.addEventListener("error", () => reject(Error("inspect")));
  });
  const records = () =>
    new Promise<Map<string, Uint8Array>>((resolve, reject) => {
      const tx = db.transaction("pending");
      const store = tx.objectStore("pending");
      const result = new Map<string, Uint8Array>();
      const read = store.openCursor();
      read.addEventListener("success", () => {
        const c = read.result;
        if (c) {
          const raw: unknown = c.value;
          need(typeof c.key === "string" && c.key !== scope && raw instanceof Uint8Array);
          result.set(c.key, raw);
          c.continue();
        }
      });
      tx.addEventListener("complete", () => resolve(result));
      tx.addEventListener("abort", () => reject(Error("inspect")));
    });
  function overwrite(index: string, value: unknown) {
    return new Promise<void>((resolve, reject) => {
      const tx = db.transaction("pending", "readwrite");
      tx.objectStore("pending").put(value, index);
      tx.addEventListener("complete", () => resolve());
      tx.addEventListener("abort", () => reject(Error("overwrite")));
    });
  }
  // Pause one clear after the initial IDB read. Another tab clears the
  // same bytes and adds the identical logical packet under a fresh nonce.
  // The delayed clear must compare versions, not just compare plaintext.
  const seen = Promise.withResolvers<void>();
  const resume = Promise.withResolvers<void>();
  const decrypt = crypto.subtle.decrypt.bind(crypto.subtle);
  crypto.subtle.decrypt = async (...args) => {
    crypto.subtle.decrypt = decrypt;
    seen.resolve();
    await resume.promise;
    return decrypt(...args);
  };
  const before = await records();
  const delayed = refusal(a.clear(winner), "retry-conflict");
  await seen.promise;
  try {
    await b.clear(winner);
    const withExtras = { ...winner, marks: "not retained", seed: key };
    await b.save(withExtras);
  } finally {
    resume.resolve();
  }
  await delayed;
  const rows = await records();
  need(rows.size === 1);
  const [index] = rows.keys();
  need(index !== undefined);
  const raw = rows.get(index);
  need(raw !== undefined && raw.length === 12 + 4 + 32 + 32 + winner.submission.length + 16);
  const prior = before.get(index);
  need(prior !== undefined && prior.subarray(0, 12).some((byte, i) => byte !== raw[i]));
  const stored = Array.from(raw, (x) => x.toString(16).padStart(2, "0")).join("");
  for (const marker of [
    winner.head.root,
    "7b".repeat(32),
    ...[winner.tracker, winner.submission].map((bytes) =>
      Array.from(bytes, (x) => x.toString(16).padStart(2, "0")).join(""),
    ),
  ])
    need(!stored.includes(marker));
  await other.save(winner);
  const second = await records();
  second.delete(index);
  const [different] = second.keys();
  need(different !== undefined && second.get(different)?.some((v, i) => v !== raw[i]) === true);
  // Same key, same packet, different assignment. Copying just the encrypted
  // bytes must fail authentication, independently of the index lookup.
  await overwrite(different, raw);
  await refusal(other.read(), "retry-unavailable");
  await refusal(other.clear(winner), "retry-unavailable");
  for (const offset of [0, 12, raw.length - 1]) {
    const damaged = raw.slice();
    damaged[offset] = (damaged[offset] ?? 0) ^ 1;
    await overwrite(index, damaged);
    await refusal(a.read(), "retry-unavailable");
    await refusal(b.clear(winner), "retry-unavailable");
  }
  await overwrite(index, undefined);
  await refusal(a.read(), "retry-unavailable");
  await refusal(a.save(winner), "retry-conflict");
  await overwrite(index, raw);
  await b.clear(winner);
  need((await a.read()) === undefined);
  db.close();
  a.close();
  b.close();
  other.close();
  a.close();
  await refusal(a.read(), "retry-unavailable");
  await refusal(a.save(winner), "retry-unavailable");
}

const bundle = await build({
  entryPoints: ["ui/format2-voter/retry.ts"],
  bundle: true,
  format: "iife",
  globalName: "RetryClient",
  target: "es2022",
  write: false,
});
const unavailable = (): never => {
  throw Error("unexpected voter API");
};
const app = await startVoterServer({
  pins: { definition: "01".repeat(32), election: "02".repeat(32) },
  voter: { head: unavailable, cast: unavailable },
  assets: new Map([
    [
      "/",
      { type: "text/html", bytes: Buffer.from('<!doctype html><script src="/retry.js"></script>') },
    ],
    ["/retry.js", { type: "text/javascript", bytes: item(bundle.outputFiles, 0).contents }],
  ]),
});
try {
  const browser = await launchBrowser(process.env["CHROMIUM"]);
  try {
    const page = await browser.newPage();
    assert((await page.goto(app.origin))?.ok());
    await page.evaluate(exercise, false);
    assert((await page.reload())?.ok());
    await page.evaluate(exercise, true);
  } finally {
    await browser.close();
  }
} finally {
  await app.close();
}
console.log(
  chosenEngine() +
    ": authenticated retry survived reload, rejected wrong key, competing writes, stale clears and tampering",
);
