// The storage harness can inspect and damage synthetic records. A separate
// poll uses the real voter page, a test signing device and an isolated store.
import assert from "node:assert/strict";
import { hash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { build } from "esbuild";
import { createTestAuthorities } from "../remote/format2/authorities.ts";
import { freshTestProposal, openTestRoll } from "../remote/format2/enrollment.ts";
import { electionService } from "../remote/format2/service.ts";
import { provisionTestElection } from "../remote/format2/setup.ts";
import { openRecordingStore } from "../remote/format2/store.ts";
import { startVoterServer } from "../remote/format2/voter-server.ts";
import type { ApprovalMemory, ApprovalSnapshot } from "../ui/format2-voter/observer.ts";
import type { openRetry, Pending } from "../ui/format2-voter/retry.ts";
import { privateAssignment } from "../scripts/dev/assignment.ts";
import { voterAssets } from "../scripts/dev/voter-assets.ts";
import { chosenEngine, launchBrowser, type Page } from "./browser.ts";
import { item } from "./helpers.ts";

declare const RetryClient: { openRetry: typeof openRetry; browserApprovals: ApprovalMemory };

// Both tabs review the same empty slot. Only one may install its approval.
// Forgetting references invalidates even a delayed review of an empty slot.
async function approvalRace(first: Page) {
  const second = await first.context().newPage();
  try {
    assert((await second.goto(first.url()))?.ok());
    const scope = "12".repeat(32);
    const read = (page: Page) =>
      page.evaluate((index) => RetryClient.browserApprovals.read(index), scope);
    function save(page: Page, before: ApprovalSnapshot, next: string | null, active = true) {
      return page.evaluate(
        async ({ index, snapshot, value, live }) => {
          try {
            await RetryClient.browserApprovals.confirm(index, snapshot, value, () => live);
            return "saved";
          } catch (error) {
            if (error instanceof Error && error.message === "approval-storage") return "refused";
            throw error;
          }
        },
        { index: scope, snapshot: before, value: next, live: active },
      );
    }
    const a = await read(first);
    const b = await read(second);
    assert.equal(a.saved, null);
    assert.deepEqual(a, b);
    const results = await Promise.all([save(first, a, "A"), save(second, b, "B")]);
    assert.deepEqual(results.toSorted(), ["refused", "saved"]);
    assert((await second.reload())?.ok());
    const saved = await read(second);
    assert.equal(saved.saved, results[0] === "saved" ? "A" : "B");
    assert.equal(await save(first, a, null), "refused");
    const clear = () => first.evaluate(() => RetryClient.browserApprovals.clear());
    await clear();
    assert.equal(await save(second, saved, "stale"), "refused");
    const empty = await read(second);
    assert.equal(empty.saved, null);
    await clear();
    assert.equal(await save(second, empty, "resurrected"), "refused");
    assert.equal(await save(first, await read(first), "cancelled", false), "refused");
    assert.equal((await read(second)).saved, null);
  } finally {
    await second.close();
  }
}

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
    // WebCrypto takes its own snapshot. The packed caller-side buffer
    // must be zero even before encryption settles, including on rejection.
    const encrypt = crypto.subtle.encrypt.bind(crypto.subtle);
    let packed: Uint8Array | undefined;
    let fail = true;
    crypto.subtle.encrypt = (...args) => {
      const bytes = args[2];
      need(bytes instanceof Uint8Array && bytes[36] === 41 && bytes[68] === 42);
      packed = bytes;
      return fail ? Promise.reject(Error("injected")) : encrypt(...args);
    };
    const wiped = () => need(packed?.length === 68 + 256 && packed.every((b) => b === 0));
    await refusal(a.save(p), "retry-unavailable");
    wiped();
    fail = false;
    packed = undefined;
    const extra = { ...p, marks: "must not be serialized", seed: key };
    const saving = a.save(extra);
    crypto.subtle.encrypt = encrypt;
    wiped();
    p.tracker.fill(0);
    p.submission.fill(0);
    p.head.root = "00".repeat(32);
    await saving;
    // Leave the connection open for the navigation.
    return;
  }
  // Pause after real WebCrypto decryption. A closed handle must discard
  // the late result without returning the packet or deleting the ciphertext.
  const originalDecrypt = crypto.subtle.decrypt.bind(crypto.subtle);
  for (const operation of ["read", "clear"] as const) {
    const late = await open(scope, key);
    const ready = Promise.withResolvers<Uint8Array>();
    const resume = Promise.withResolvers<void>();
    crypto.subtle.decrypt = async (...args) => {
      const plain = await originalDecrypt(...args);
      ready.resolve(new Uint8Array(plain));
      await resume.promise;
      return plain;
    };
    const action = operation === "read" ? late.read() : late.clear(packet(41));
    const bytes = await Promise.race([
      ready.promise,
      action.then(() => {
        throw Error("expected a paused decryption");
      }),
    ]);
    need(bytes[36] === 41 && bytes[68] === 42);
    late.close();
    crypto.subtle.decrypt = originalDecrypt;
    resume.resolve();
    await refusal(action, "retry-unavailable");
    need(bytes.every((b) => b === 0));
  }
  const outputs: Uint8Array[] = [];
  crypto.subtle.decrypt = async (...args) => {
    const plain = await originalDecrypt(...args);
    outputs.push(new Uint8Array(plain));
    return plain;
  };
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
  crypto.subtle.decrypt = originalDecrypt;
  need(outputs.length === 5 && outputs.every((bytes) => bytes.every((v) => v === 0)));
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

  // Another connection asks to upgrade. Our inspection handle keeps version 1
  // open, so the browser must send versionchange and then blocked. Live
  // retry handles must fail closed even if the upgrade later rolls back.
  const upgrade = indexedDB.open(db.name, 2);
  const blocked = Promise.withResolvers<boolean>();
  const rolledBack = Promise.withResolvers<void>();
  upgrade.addEventListener("blocked", () => blocked.resolve(true));
  upgrade.addEventListener("upgradeneeded", () => upgrade.transaction?.abort());
  upgrade.addEventListener("error", () => {
    if (upgrade.error?.name === "AbortError") rolledBack.resolve();
    else rolledBack.reject(upgrade.error);
  });
  upgrade.addEventListener("success", () => rolledBack.reject(Error("upgrade committed")));
  need((await Promise.race([blocked.promise, rolledBack.promise])) === true);
  await refusal(a.read(), "retry-unavailable");
  await refusal(b.clear(winner), "retry-unavailable");
  await refusal(a.save(packet(71)), "retry-unavailable");
  const unchanged = (await records()).get(index);
  need(
    unchanged !== undefined &&
      unchanged.length === raw.length &&
      raw.every((v, i) => v === unchanged[i]),
  );
  db.close();
  await rolledBack.promise;
  const recovered = await open(scope, key);
  // clear compares every authenticated byte with the original packet.
  await recovered.clear(winner);
  need((await recovered.read()) === undefined);
  recovered.close();
  a.close();
  b.close();
  other.close();
  a.close();
  await refusal(a.read(), "retry-unavailable");
  await refusal(a.save(winner), "retry-unavailable");
}

// A successful IndexedDB request can still be rolled back before commit.
// Abort the real transaction in that interval. Navigation drops the hook.
function interrupt(page: Page, operation: "save" | "clear") {
  return page.evaluateHandle((kind) => {
    const aborted: string[] = [];
    function watch<T>(request: IDBRequest<T>) {
      request.addEventListener("success", () => {
        const tx = request.transaction;
        if (tx?.db.name !== "safevote.format2.retry") return;
        tx.abort();
        aborted.push(kind);
      });
      return request;
    }
    if (kind === "save") {
      // oxlint-disable-next-line typescript/unbound-method -- Preserve the browser receiver with apply.
      const add = IDBObjectStore.prototype.add;
      IDBObjectStore.prototype.add = function (...args) {
        return watch(add.apply(this, args));
      };
    } else {
      // oxlint-disable-next-line typescript/unbound-method -- Preserve the browser receiver with call.
      const remove = IDBCursor.prototype.delete;
      IDBCursor.prototype.delete = function () {
        return watch(remove.call(this));
      };
    }
    return aborted;
  }, operation);
}

// This other tab never receives the assignment. Keep the test poll's one
// encrypted row in that tab, including across navigation of the voter page.
async function syntheticCopy(tab: Page) {
  return tab.evaluateHandle(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open("safevote.format2.retry");
      request.addEventListener("success", () => resolve(request.result));
      request.addEventListener("error", () => reject(Error("retry storage")));
    });
    const table = db.transaction("pending").objectStore("pending");
    const keys = table.getAllKeys(undefined, 2);
    const rows = table.getAll(undefined, 2);
    await new Promise<void>((resolve, reject) => {
      table.transaction.addEventListener("complete", () => resolve());
      table.transaction.addEventListener("abort", () => reject(Error("read test row")));
    });
    const [index] = keys.result;
    const raw: unknown = rows.result[0];
    if (keys.result.length !== 1 || typeof index !== "string" || !(raw instanceof Uint8Array))
      throw Error("expected one encrypted test ballot");
    const damaged = raw.slice();
    damaged[0] = (damaged[0] ?? 0) ^ 1;
    return (action: "damage" | "delete" | "restore" | "expect-empty") =>
      new Promise<void>((resolve, reject) => {
        const tx = db.transaction("pending", "readwrite");
        const slot = tx.objectStore("pending");
        if (action === "expect-empty") {
          const count = slot.count();
          count.addEventListener("success", () => {
            if (count.result !== 0) tx.abort();
          });
        } else if (action === "delete") slot.delete(index);
        else slot.put(action === "damage" ? damaged : raw, index);
        tx.addEventListener("complete", () => resolve());
        tx.addEventListener("abort", () => reject(Error("test ballot storage " + action)));
      });
  });
}

async function storageFailures(page: Page) {
  const proposal = freshTestProposal();
  const authorities = createTestAuthorities();
  const roll = await openTestRoll(proposal, authorities);
  const dir = mkdtempSync(join(tmpdir(), "sv-retry-"));
  try {
    const { pins, primary, history, operators } = await provisionTestElection(
      roll.keys,
      authorities,
      proposal,
    );
    await roll.bind(pins.election);
    const assignment = privateAssignment(pins, primary.handle, {
      history,
      credential: primary.credential,
    });
    const store = await openRecordingStore(join(dir, "primary.sqlite"), pins, history);
    try {
      let witnessed = 0;
      const { voter } = electionService(store, async (note) => {
        witnessed++;
        return operators.witness(note);
      });
      const site = await startVoterServer({ pins, voter, assets: voterAssets() });
      try {
        const calls: string[] = [];
        const casts: string[] = [];
        page.setDefaultTimeout(60000);
        page.on("request", (request) => {
          const path = new URL(request.url()).pathname;
          if (path.startsWith("/api/")) calls.push(path);
          if (path === "/api/cast") {
            const bytes = request.postDataBuffer();
            if (bytes?.length) casts.push(hash("sha256", bytes));
          }
        });
        const field = (id: string) => page.getByTestId(id);
        const upload = (id: string, buffer: Buffer) =>
          field(id).setInputFiles({
            name: id + ".bin",
            mimeType: "application/octet-stream",
            buffer,
          });
        async function open() {
          await field("assignment-code").fill(hash("sha256", assignment));
          await upload("assignment", assignment);
        }
        let checkedRules = false;
        async function submit() {
          await open();
          if (!checkedRules) {
            await field("yes").waitFor();
            const rules = page.locator("details", {
              has: page.locator("summary", { hasText: "Rules for this election" }),
            });
            const entries = await rules.locator("li").allTextContents();
            assert.equal(entries.length, 20);
            assert.match(entries[0] ?? "", /4096/);
            assert.match(entries[19] ?? "", /Contest city/);
            assert.match(await rules.locator("p").innerText(), /signature identifies who attested/);
            await page.locator("#language-es").click();
            const spanish = page.locator("details", {
              has: page.locator("summary", { hasText: "Reglas de esta elección" }),
            });
            const translated = await spanish.locator("li").allTextContents();
            assert.equal(translated.length, 20);
            assert(translated.every((line, i) => line !== entries[i]));
            assert.match(translated[19] ?? "", /contienda city/);
            assert.match(await spanish.locator("p").innerText(), /la oficina cumpla su compromiso/);
            assert.equal(await field("yes").isChecked(), false);
            await page.locator("#language-en").click();
            checkedRules = true;
          }
          await field("yes").check();
          await field("review").click();
          await field("prepare").click();
          await field("proceed").click();
          const downloaded = page.waitForEvent("download");
          await field("request").click();
          const request = readFileSync(await (await downloaded).path());
          await upload("signature", Buffer.from(await roll.primary.sign(request)));
        }
        const error = page.locator('main[data-phase="error"]');
        await page.goto(site.origin);
        const save = await interrupt(page, "save");
        const signingHeads = Array<string>(4).fill("/api/head");
        await submit();
        await error.waitFor();
        assert.deepEqual(await save.jsonValue(), ["save"]);
        assert.deepEqual(calls, signingHeads);
        assert.equal(await field("retry").count(), 0);
        assert.equal(await field("receipt").count(), 0);
        assert.equal(witnessed, 0);

        // A failed save left no pending row. A new attempt now succeeds at
        // the service, but a local delete failure must withhold the receipt.
        await page.reload();
        const clear = await interrupt(page, "clear");
        await submit();
        await field("retry").waitFor();
        assert.deepEqual(await clear.jsonValue(), ["clear"]);
        assert.equal(await field("receipt").count(), 0);
        assert.equal(witnessed, 1);
        const afterCast = [...signingHeads, ...signingHeads, "/api/cast"];
        assert.deepEqual(calls, afterCast);

        // A storage policy can change between visits. An unreadable retry
        // must not be mistaken for a blank ballot or contact the service.
        await page.reload();
        await page.evaluate(() => {
          Object.defineProperty(globalThis, "indexedDB", {
            get() {
              throw new DOMException("Storage denied", "SecurityError");
            },
          });
        });
        await open();
        await error.waitFor();
        assert.equal(await field("retry").count(), 0);
        assert.equal(await field("review").count(), 0);
        assert.equal(calls.length, afterCast.length);

        // The application arbitrates competing saves, but ordinary origin
        // storage permits edits and deletion without opening the assignment.
        const peer = await page.context().newPage();
        try {
          assert((await peer.goto(site.origin))?.ok());
          const copy = await syntheticCopy(peer);
          await page.bringToFront();
          await copy.evaluate((change) => change("damage"));
          await page.reload();
          await open();
          await error.waitFor();
          assert.equal(await field("retry").count(), 0);
          assert.equal(await field("receipt").count(), 0);
          assert.equal(calls.length, afterCast.length);

          // Missing data looks empty. A head read cannot recreate this
          // recorded submission or produce a receipt for it.
          await copy.evaluate((change) => change("delete"));
          await copy.evaluate((change) => change("expect-empty"));
          await page.reload();
          await open();
          await error.waitFor();
          assert.equal(await field("retry").count(), 0);
          assert.equal(await field("receipt").count(), 0);
          assert.deepEqual(calls.slice(afterCast.length), ["/api/head"]);

          // Restore the intact synthetic copy. Only an explicit retry casts.
          await copy.evaluate((change) => change("restore"));
          await page.reload();
          await open();
          await field("retry").waitFor();
          assert.equal(calls.length, afterCast.length + 1);
          await field("retry").click();
          await field("receipt").waitFor();
          const tracker = await field("tracker").textContent();
          assert(tracker);
          assert.deepEqual(calls.slice(afterCast.length + 1), ["/api/cast"]);
          assert.equal(casts.length, 2);
          assert.equal(casts[1], casts[0], "retry changed the signed submission or saved head");
          await copy.evaluate((change) => change("expect-empty"));

          // Authentication cannot date an old copy. Restoring it after
          // confirmation offers recovery again, never an automatic receipt.
          await copy.evaluate((change) => change("restore"));
          await page.reload();
          await open();
          await field("check-recording").waitFor();
          assert.equal(await field("receipt").count(), 0);
          assert.equal(calls.length, afterCast.length + 2);
          await field("check-recording").click();
          await field("receipt").waitFor();
          assert((await field("tracker").textContent()) === tracker, "tracker changed");
          assert.deepEqual(calls.slice(afterCast.length + 2), ["/api/head"]);
          assert.equal(witnessed, 1);
          await copy.evaluate((change) => change("expect-empty"));
        } finally {
          await peer.close();
        }
      } finally {
        await site.close();
      }
    } finally {
      store.close();
    }
  } finally {
    await roll.close();
    rmSync(dir, { recursive: true, force: true });
  }
}

const bundle = await build({
  stdin: {
    contents: `export { openRetry } from "./ui/format2-voter/retry.ts";
               export { browserApprovals } from "./ui/format2-voter/approval-storage.ts";`,
    resolveDir: process.cwd(),
  },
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
    const context = await browser.newContext();
    const page = await context.newPage();
    assert((await page.goto(app.origin))?.ok());
    await page.evaluate(exercise, false);
    await approvalRace(page);
    assert((await page.reload())?.ok());
    await page.evaluate(exercise, true);
    await storageFailures(page);
  } finally {
    await browser.close();
  }
} finally {
  await app.close();
}
console.log(
  chosenEngine() + ": checked retry storage, deletion, rollback and exact signed recovery",
);
