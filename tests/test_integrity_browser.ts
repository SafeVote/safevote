// Subresource integrity in a real browser: Chromium, or WebKit with SV_ENGINE=webkit.
// A page that a service sends loads all of its files. A file with one byte
// changed is refused and does not run. The pages that run from disk still load.
// The journeys cover the three real services. This one may change the files.
import assert from "node:assert/strict";
import { cpSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { dirname, extname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import type { Browser } from "playwright-core";
import { chosenEngine, launchBrowser } from "./browser.ts";

// Defined in the page by exposeFunction. Only code that runs there may name it.
declare const svTag: (outcome: string, address: string) => Promise<void>;

const root = resolve(import.meta.dirname, "..");
// A copy, so that changing a byte never touches build/web.
const site = realpathSync(mkdtempSync(join(tmpdir(), "sv-integrity-")));
cpSync(join(root, "build/web"), site, { recursive: true });

const types = new Map([
  [".html", "text/html; charset=utf-8"],
  [".js", "text/javascript"],
  [".css", "text/css"],
  [".woff2", "font/woff2"],
]);
// Sends the copy from one origin with the folders of build/web, as the rehearsal service does.
const server = createServer((req, res) => {
  const file = resolve(site, "." + new URL(req.url ?? "/", "http://localhost").pathname);
  const type = types.get(extname(file));
  try {
    assert(file.startsWith(site + sep) && type !== undefined);
    const body = readFileSync(file);
    res.writeHead(200, { "Content-Type": type, "Cache-Control": "no-store" }).end(body);
  } catch {
    res.writeHead(404).end();
  }
});

/** The scripts and stylesheets a built page names, as files of the site, in page order. */
function filesOf(page: string): string[] {
  const text = readFileSync(join(site, page), "utf8");
  const tags = text.matchAll(/<script\b[^>]*>|<link\b[^>]*\brel="stylesheet"[^>]*>/gi);
  return [...tags].map(([tag]) => {
    const address = /\s(?:src|href)="([^"]*)"/.exec(tag)?.[1];
    assert(address, page + " has a tag without an address: " + tag);
    return address.startsWith("/") ? address.slice(1) : join(dirname(page), address);
  });
}

type Outcome = { loaded: string[]; refused: string[]; ranChanged: boolean; ranExample: boolean };

/** Opens a page of the site and reports which of its files the browser took and which it refused. */
async function open(browser: Browser, page: string, from: "service" | "disk"): Promise<Outcome> {
  const tab = await browser.newPage();
  const seen = new Map<string, string[]>([
    ["load", []],
    ["error", []],
  ]);
  await tab.exposeFunction("svTag", (outcome: string, address: string) => {
    seen
      .get(outcome)
      ?.push(
        from === "disk"
          ? relative(site, fileURLToPath(address))
          : new URL(address).pathname.slice(1),
      );
  });
  // A script or stylesheet tag fires `load` when the browser accepts its file and `error` when it does not.
  await tab.addInitScript(() => {
    for (const outcome of ["load", "error"])
      document.addEventListener(
        outcome,
        ({ target }) => {
          if (target instanceof HTMLScriptElement) void svTag(outcome, target.src);
          if (target instanceof HTMLLinkElement) void svTag(outcome, target.href);
        },
        true,
      );
  });
  const address = addressOf(page, from);
  await tab.goto(address, { waitUntil: "load" });
  // Reports arrive in order, so this one is the last.
  await tab.evaluate(() => svTag("settled", ""));
  const ranChanged = await tab.evaluate(() => "svChanged" in globalThis);
  const ranExample = await tab.evaluate(
    (dev) =>
      dev
        ? !!document.querySelector("#app h1") && !("SafeVoteExample" in globalThis)
        : "SafeVoteExample" in globalThis,
    page === "scripts/dev/index.html",
  );
  await tab.close();
  return {
    loaded: (seen.get("load") ?? []).toSorted(),
    refused: (seen.get("error") ?? []).toSorted(),
    ranChanged,
    ranExample,
  };
}
function addressOf(page: string, from: "service" | "disk"): string {
  if (from === "disk") return pathToFileURL(join(site, page)).href;
  const listening = server.address();
  assert(listening !== null && typeof listening !== "string");
  return `http://127.0.0.1:${listening.port}/${page}`;
}

/** Runs a check with one file of the site changed, then puts the file back. */
async function withChanged(
  file: string,
  change: (original: Buffer) => Buffer,
  check: () => Promise<void>,
): Promise<void> {
  const original = readFileSync(join(site, file));
  const changed = change(original);
  assert.notDeepEqual(changed, original);
  writeFileSync(join(site, file), changed);
  try {
    await check();
  } finally {
    writeFileSync(join(site, file), original);
  }
}
/** The same bytes with the last one replaced: a newline becomes a space, so the file still parses. */
function oneByte(original: Buffer): Buffer {
  assert.equal(original.at(-1), 0x0a, "the built file ends with a newline");
  const changed = Buffer.from(original);
  changed[changed.length - 1] = 0x20;
  return changed;
}
/** The same script with a statement in front that leaves a mark if the browser runs it. */
function marked(original: Buffer): Buffer {
  return Buffer.concat([Buffer.from("globalThis.svChanged = true;"), original]);
}

async function main(): Promise<void> {
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const browser = await launchBrowser(process.env["CHROMIUM"]);
  try {
    // The voter page and the rehearsal page, each from a service.
    for (const page of ["remote/index.html", "scripts/dev/index.html"]) {
      const files = filesOf(page);
      const scripts = files.filter((file) => file.endsWith(".js"));
      const [first] = scripts;
      const last = scripts.at(-1);
      const sheet = files.find((file) => file.endsWith(".css"));
      assert(
        first &&
          last &&
          sheet &&
          (page === "scripts/dev/index.html" ? scripts.length === 1 : first !== last),
        page + " names a stylesheet and scripts",
      );

      const whole = await open(browser, page, "service");
      assert.deepEqual(whole.refused, [], page + " loads every file it names");
      assert.deepEqual(whole.loaded, files.toSorted());
      assert(whole.ranExample, page + " ran its scripts");

      // One byte of a script or of the stylesheet changed: that file is refused, the others load.
      for (const file of [last, sheet])
        await withChanged(file, oneByte, async () => {
          const result = await open(browser, page, "service");
          assert.deepEqual(result.refused, [file], `${page} with one byte of ${file} changed`);
          assert.deepEqual(result.loaded, files.filter((other) => other !== file).toSorted());
        });

      // A script with a statement added in front is refused before any of it runs.
      await withChanged(first, marked, async () => {
        const result = await open(browser, page, "service");
        assert.deepEqual(result.refused, [first], `${page} with ${first} changed`);
        assert.equal(result.ranChanged, false, "the changed script did not run");
      });
      console.log(`${page}: loads from a service, and a changed file is refused`);
    }

    // The pages that run from disk carry no integrity value and load as before.
    for (const page of ["ui/web/index.html"]) {
      const result = await open(browser, page, "disk");
      assert.deepEqual(result.refused, [], page + " loads every file it names from disk");
      assert.deepEqual(result.loaded, filesOf(page).toSorted());
      assert(result.ranExample, page + " ran its scripts from disk");
      console.log(`${page}: loads from disk`);
    }
    // A changed inline script no longer matches the trusted page policy.
    await withChanged(
      "remote/offline.html",
      (original) =>
        Buffer.from(original.toString().replace("<script>", "<script>globalThis.svChanged=true;")),
      async () => {
        const tab = await browser.newPage();
        await tab.goto(addressOf("remote/offline.html", "disk"));
        assert.equal(await tab.evaluate(() => "svChanged" in globalThis), false);
        assert.equal(await tab.locator("#app h1").count(), 0);
        await tab.close();
      },
    );
    // The control for the mark, and the limit of a copy on disk: with no value
    // on the page, the browser runs the changed script.
    const unchecked = filesOf("ui/web/index.html").find((file) => file.endsWith(".js"));
    assert(unchecked);
    await withChanged(unchecked, marked, async () => {
      const result = await open(browser, "ui/web/index.html", "disk");
      assert.deepEqual(result.refused, []);
      assert(result.ranChanged, "a page without integrity values runs a changed script");
    });
    console.log("ui/web/index.html: runs a changed script, because a copy on disk is not checked");
    console.log(`Integrity is enforced in ${chosenEngine()} ${browser.version()}.`);
  } finally {
    await browser.close();
    server.close();
    rmSync(site, { recursive: true, force: true });
  }
}
await main();
