// Exercise the browser's own integrity enforcement on each current site.
// Only the loopback response (or a disposable offline copy) is ever changed.
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { extname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import type { Browser } from "playwright-core";
import { chosenEngine, launchBrowser } from "./browser.ts";

const build = resolve(import.meta.dirname, "../build");
const sites = [
  {
    directory: "web",
    page: "scripts/dev/index.html",
    script: "/scripts/dev/app.js",
    sheet: "/scripts/dev/style.css",
    fonts: ["/ui/web/fonts/source-sans-3.woff2", "/ui/web/fonts/stix-two-text.woff2"],
    rendered: "#app h1",
  },
  {
    directory: "format2-voter",
    page: "index.html",
    script: "/app.js",
    sheet: "/style.css",
    fonts: [],
    rendered: "#app [data-testid=assignment]",
  },
  {
    directory: "organizer-review",
    page: "index.html",
    script: "/organizer.js",
    sheet: "/organizer.css",
    fonts: ["/sans.woff2", "/serif.woff2"],
    rendered: "#screen .intro h1",
  },
];
const types = new Map([
  [".js", "text/javascript"],
  [".css", "text/css"],
  [".woff2", "font/woff2"],
]);

/** Last newline to space. The file still parses and has exactly the same length. */
function oneByte(original: Buffer): Buffer {
  assert.equal(original.at(-1), 0x0a, "the built file ends with a newline");
  const changed = Buffer.from(original);
  changed[changed.length - 1] = 0x20;
  return changed;
}

async function checkSite(browser: Browser, site: (typeof sites)[number]): Promise<void> {
  const { directory, page, script, sheet, fonts, rendered } = site;
  const files = new Map(
    [script, sheet, ...fonts].map((path) => [path, readFileSync(join(build, directory, path))]),
  );
  const html = readFileSync(join(build, directory, page));
  let altered: { path: string; bytes: Buffer } | undefined;
  const server = createServer((req, res) => {
    const path = req.url ?? "/";
    res.setHeader("Cache-Control", "no-store");
    if (path === "/") {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end(html);
      return;
    }
    if (directory === "organizer-review" && path === "/manage/session") {
      res
        .writeHead(200, { "Content-Type": "application/json" })
        .end(JSON.stringify({ name: null, google: false, boundOnly: false }));
      return;
    }
    const body = altered?.path === path ? altered.bytes : files.get(path);
    const type = types.get(extname(path));
    if (body && type) res.writeHead(200, { "Content-Type": type }).end(body);
    else res.writeHead(404).end();
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  try {
    const address = server.address();
    assert(address && typeof address !== "string");
    const origin = `http://127.0.0.1:${address.port}/`;
    async function check(path?: string, change?: (input: Buffer) => Buffer) {
      altered = undefined;
      if (path && change) {
        const original = files.get(path);
        assert(original);
        altered = { path, bytes: change(original) };
      }
      const tab = await browser.newPage();
      try {
        const loaded: string[] = [];
        const refused: string[] = [];
        await tab.exposeFunction("svTag", (outcome: string, url: string) => {
          if (outcome !== "settled")
            (outcome === "load" ? loaded : refused).push(new URL(url).pathname);
        });
        await tab.addInitScript(() => {
          for (const event of ["load", "error"])
            document.addEventListener(
              event,
              ({ target }) => {
                if (target instanceof HTMLScriptElement) void svTag(event, target.src);
                if (target instanceof HTMLLinkElement && target.rel === "stylesheet")
                  void svTag(event, target.href);
              },
              true,
            );
        });
        await tab.goto(origin, { waitUntil: "load" });
        // Drain the preceding reports sent by script and link event handlers.
        await tab.evaluate(() => svTag("settled", ""));
        assert.deepEqual(refused, path ? [path] : [], directory + " rejects only the altered file");
        assert.deepEqual(
          loaded.toSorted(),
          [script, sheet].filter((file) => file !== path).toSorted(),
        );
        assert.equal(await tab.evaluate(() => "svChanged" in globalThis), false);
        if (path === script) assert.equal(await tab.locator(rendered).count(), 0);
        else await tab.locator(rendered).waitFor({ state: "attached" });
      } finally {
        await tab.close();
      }
    }
    await check();
    await check(script, oneByte);
    await check(sheet, oneByte);
    await check(script, (original) =>
      Buffer.concat([Buffer.from("globalThis.svChanged=true;"), original]),
    );
    console.log(`${directory} loads intact and rejects changed scripts and stylesheets.`);
  } finally {
    server.close();
  }
}

// Installed by exposeFunction before navigating each fresh page.
declare const svTag: (outcome: string, address: string) => Promise<void>;

async function checkReceipt(browser: Browser): Promise<void> {
  const folder = mkdtempSync(join(tmpdir(), "sv-integrity-"));
  try {
    const file = join(folder, "offline.html");
    const original = readFileSync(join(build, "web/remote/offline.html"), "utf8");
    for (const change of ["none", "script", "style"]) {
      let html = original;
      if (change === "script")
        html = original.replace("<script>", "<script>globalThis.svChanged=true;");
      if (change === "style")
        html = original.replace("</style>", ":root{--sv-changed:yes}</style>");
      if (change !== "none") assert(html !== original);
      writeFileSync(file, html);
      const tab = await browser.newPage({ offline: true });
      try {
        await tab.goto(pathToFileURL(file).href);
        assert.equal(await tab.evaluate(() => "svChanged" in globalThis), false);
        assert.equal(
          await tab.evaluate(() =>
            getComputedStyle(document.documentElement).getPropertyValue("--sv-changed"),
          ),
          "",
        );
        assert.equal(
          await tab.evaluate(() => document.styleSheets.length),
          change === "style" ? 0 : 1,
        );
        if (change === "script") assert.equal(await tab.locator("#app h1").count(), 0);
        else await tab.locator("#app h1").waitFor();
      } finally {
        await tab.close();
      }
    }
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}
const browser = await launchBrowser(process.env["CHROMIUM"]);
try {
  for (const site of sites) await checkSite(browser, site);
  await checkReceipt(browser);
  console.log(`Integrity is enforced in ${chosenEngine()} ${browser.version()}.`);
} finally {
  await browser.close();
}
