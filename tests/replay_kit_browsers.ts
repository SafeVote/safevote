// Run from the restored source root against the two restored Playwright engines.
import assert from "node:assert/strict";
import { readFileSync, realpathSync } from "node:fs";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import { pathToFileURL } from "node:url";
import { chromium, webkit, type BrowserType } from "playwright-core";
import { fieldsOf, parse, textOf } from "./helpers.ts";

const cache = process.env["PLAYWRIGHT_BROWSERS_PATH"];
assert(cache && isAbsolute(cache), "PLAYWRIGHT_BROWSERS_PATH must name the restored browser tree");
const root = realpathSync(cache);
const pins = fieldsOf(parse(readFileSync("scripts/kit_browser_pins.json", "utf8")));
const platform =
  process.platform === "darwin" && process.arch === "arm64" ? "mac26-arm64" : "ubuntu24.04-x64";
assert(platform === "mac26-arm64" || (process.platform === "linux" && process.arch === "x64"));
const engines = fieldsOf(pins[platform]);

function executable(name: string): string {
  const pin = fieldsOf(engines[name]);
  const revision = textOf(pin["revision"]);
  assert(/^[1-9][0-9]*$/.test(revision));
  const directory = name.replaceAll("-", "_") + "-" + revision;
  const file = realpathSync(join(root, directory, textOf(pin["executable"])));
  assert(
    relative(root, file).startsWith(directory + sep),
    "browser executable escaped its pinned directory",
  );
  return file;
}

const url = pathToFileURL(resolve("build/web/remote/offline.html")).href;
const fixture = "examples/sv2/rehearsal";
const read = (name: string): string => readFileSync(join(fixture, name), "utf8").trim();
const pin = read("definition.txt");
const code = read("election.txt");
const receipt = fieldsOf(parse(read("receipt-2.json")));
assert.equal(receipt["pin"], pin);
assert.equal(receipt["code"], code);
assert.equal(receipt["revision"], 2);
const tracker = textOf(receipt["tracker"]);
const wrongPin = (pin.startsWith("0") ? "1" : "0") + pin.slice(1);

async function replay(engine: BrowserType, name: string): Promise<void> {
  const browser = await engine.launch({ headless: true, executablePath: executable(name) });
  try {
    const context = await browser.newContext({ offline: true, serviceWorkers: "block" });
    const unexpected: string[] = [];
    context.on("request", (request) => {
      if (request.url() !== url && !request.url().startsWith("blob:"))
        unexpected.push(request.url());
    });
    const page = await context.newPage();
    let workers = 0;
    page.on("worker", () => {
      workers++;
    });
    page.on("websocket", (socket) => unexpected.push(socket.url()));
    page.on("pageerror", (error) => unexpected.push(error.message));
    await page.goto(url);
    await page.fill("#pin", pin);
    await page.fill("#code", code);
    await page.setInputFiles("#record", join(fixture, "record.svt"));
    await page.setInputFiles("#receipt", join(fixture, "receipt-2.json"));
    // A headless host can suspend animation frames used for pointer hit testing.
    await page.locator("#check").press("Enter");
    await page.locator('[data-status="counted"]').waitFor({ timeout: 60_000 });
    assert.equal(await page.locator(".receipt-result code").first().innerText(), tracker);

    // Both inputs now agree on the substituted pin. Only checking the signed
    // record against this pin can refuse it with the Lean row digest error.
    await page.fill("#pin", wrongPin);
    await page.setInputFiles("#receipt", {
      name: "receipt.json",
      mimeType: "application/json",
      buffer: Buffer.from(JSON.stringify({ ...receipt, pin: wrongPin })),
    });
    await page.locator("#check").press("Enter");
    await page.locator('[data-status="invalidRecord"]').waitFor({ timeout: 60_000 });
    assert.deepEqual(await page.locator(".receipt-result code").allTextContents(), [
      "row.body-digest",
    ]);
    assert.equal(workers, 2);
    assert.deepEqual(unexpected, []);
    console.log(
      name +
        " " +
        browser.version() +
        ": counted revision 2; substituted pin refused row.body-digest",
    );
  } finally {
    await browser.close();
  }
}

await replay(chromium, "chromium-headless-shell");
await replay(webkit, "webkit");
