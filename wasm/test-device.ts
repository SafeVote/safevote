// Exercise the actual portable benchmark page with networking disabled.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { chosenEngine, launchBrowser } from "../tests/browser.ts";
import { fieldsOf, parse } from "../tests/helpers.ts";

const fixture = process.argv[2] ?? "sample";
const fixed = fixture === "seal-fixed";
const seal = fixed || fixture === "seal";
assert(fixture === "sample" || fixture === "interleaved" || seal);
const contests = process.argv[3];
const digest = process.argv[4];
if (fixed) {
  assert(contests && /^(?:[1-9]|1[0-6])$/.test(contests), "expected 1 to 16 contests");
  assert(digest && /^[a-f0-9]{64}$/.test(digest), "expected the fixed-base module SHA-256");
}
const expected = fixed
  ? digest
  : createHash("sha256").update(readFileSync("build/wasm/safevote.wasm")).digest("hex");
const browser = await launchBrowser(process.env["CHROMIUM"]);
try {
  const page = await browser.newPage({ viewport: { width: 320, height: 700 } });
  await page.context().setOffline(true);
  let external = 0;
  page.on("request", (request) => {
    if (!/^(file|blob):/.test(request.url())) external++;
  });
  let errors = 0;
  page.on("pageerror", () => errors++);
  let workers = 0;
  page.on("worker", () => workers++);
  const file = fixed ? "seal-fixed-" + contests : seal ? "seal" : "recount-" + fixture;
  await page.goto(pathToFileURL("build/device/" + file + ".html").href);
  const run = page.getByRole("button", { name: "Run device test" });
  assert.equal(await page.locator("output").textContent(), "Ready.");
  if (fixed) {
    const warning = page.getByText(
      "Experimental fixed-base build. Synthetic ballots only. Never use this page to vote.",
      { exact: true },
    );
    assert(await warning.isVisible());
    assert.equal(await page.locator("input, textarea, select, form").count(), 0);
  }
  // Inspect the public module bytes before transfer. The report alone could
  // display the right digest while embedding the wrong reactor.
  const sent = fixed
    ? await page.evaluateHandle(() => {
        const modules: Uint8Array<ArrayBuffer>[] = [];
        globalThis.Worker = class extends Worker {
          override postMessage(
            message: unknown,
            options?: Transferable[] | StructuredSerializeOptions,
          ) {
            if (
              typeof message === "object" &&
              message &&
              "wasm" in message &&
              message.wasm instanceof Uint8Array
            )
              modules.push(new Uint8Array(message.wasm));
            if (Array.isArray(options)) super.postMessage(message, options);
            else super.postMessage(message, options);
          }
        };
        return modules;
      })
    : undefined;
  const original = await page.evaluateHandle(() => Reflect.get(crypto, "getRandomValues"));
  await run.click();
  assert(await run.isDisabled());
  await page.waitForFunction(
    () => {
      const text = document.querySelector("output")?.textContent ?? "";
      return text.startsWith("Matched") || text.startsWith("Incomplete");
    },
    undefined,
    { timeout: 120000 },
  );
  const status = await page.locator("output").innerText();
  assert.match(status, /^Matched native Lean/);
  const result = fieldsOf(parse(await page.locator("pre").innerText()));
  assert.equal(result["fixture"], fixture);
  assert.equal(result["wasmSha256"], expected);
  if (sent) {
    assert.equal(result["contests"], Number(contests));
    assert.equal(result["backend"], "fixed-base");
    const hashes = await sent.evaluate((modules) =>
      Promise.all(
        modules.map(async (bytes) => {
          const sum = await crypto.subtle.digest("SHA-256", bytes);
          return Array.from(new Uint8Array(sum), (byte) => byte.toString(16).padStart(2, "0")).join(
            "",
          );
        }),
      ),
    );
    assert.deepEqual(hashes, [expected, expected]);
  }
  if (seal) {
    assert.equal(workers, 2);
    assert.equal(result["nativeMatch"], true);
    assert(Number(result["sealMs"]) > 0 && Number(result["checkMs"]) > 0);
    assert.deepEqual(Object.keys(result).toSorted(), [
      ...(fixed ? ["backend"] : []),
      "checkMs",
      "choices",
      "columns",
      "contests",
      "fixture",
      "nativeMatch",
      "sealMs",
      "totalMs",
      "wasmSha256",
    ]);
  } else {
    assert.equal(fieldsOf(result["complete"])["nativeMatch"], true);
    for (const phase of ["complete", "cancel", "busy"])
      assert.equal(fieldsOf(result[phase])["terminateCalls"], 1);
  }
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  assert(await page.evaluate((saved) => crypto.getRandomValues === saved, original));
  // A blocked worker must never produce a timing or leave synthetic randomness
  // installed after the failed preparation.
  await page.reload();
  const savedRandom = await page.evaluateHandle(() => {
    globalThis.Worker = new Proxy(Worker, {
      construct() {
        throw Error("worker-disabled");
      },
    });
    return Reflect.get(crypto, "getRandomValues");
  });
  await run.click();
  await page.getByText(/^Incomplete test/).waitFor({ timeout: 10000 });
  assert.equal(await page.locator("pre").textContent(), "");
  assert(await page.evaluate((saved) => crypto.getRandomValues === saved, savedRandom));
  assert.equal(external, 0);
  assert.equal(errors, 0);
  console.log(chosenEngine(), status);
} finally {
  await browser.close();
}
