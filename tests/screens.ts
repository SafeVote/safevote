/* Photographs every Storybook story and checks each one.

   node tests/screens.ts STORYBOOK_DIR OUT_DIR [--against EARLIER_OUT_DIR]

   For each story of a built Storybook this writes a phone and a desktop picture, runs the
   accessibility check, and requires the story to fit a 320 px window. OUT_DIR/index.html shows every
   picture. With --against, OUT_DIR/changes.html shows each picture that differs from the earlier
   run beside the one it replaced. Compare two runs from the same computer and browser. Another
   one may draw the same screen with different bytes.

   The pictures are for people to look at. Nothing here compares a picture with an expected one. */
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { extname, join, relative, resolve, sep } from "node:path";
import type Axe from "axe-core";
import type { BrowserContext, Page } from "playwright-core";
import { launchChromium } from "./browser.ts";

// The engine that the injected source defines in the page. Only code that
// runs there, inside page.evaluate, may name it.
declare const axe: typeof Axe;

const [bookArg, outArg, flag, earlierArg] = process.argv.slice(2);
assert(
  bookArg !== undefined &&
    outArg !== undefined &&
    (flag === undefined || (flag === "--against" && earlierArg !== undefined)),
  "usage: node tests/screens.ts STORYBOOK_DIR OUT_DIR [--against EARLIER_OUT_DIR]",
);
const book = resolve(bookArg),
  out = resolve(outArg),
  earlier = earlierArg === undefined ? undefined : resolve(earlierArg);
// The pictures of one run, by name. A folder may also hold pictures an older run left behind.
const listed = "pictures.json";
function picturesOf(folder: string): string[] {
  const names: unknown = JSON.parse(readFileSync(join(folder, listed), "utf8"));
  assert(Array.isArray(names) && names.every((name) => typeof name === "string"));
  return names;
}
assert(existsSync(join(book, "index.json")), book + " is not a built Storybook");

type Story = { id: string; title: string; name: string };
const isFields = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
function storiesOf(index: unknown): Story[] {
  assert(isFields(index) && isFields(index["entries"]), "unreadable story index");
  const stories: Story[] = [];
  for (const entry of Object.values(index["entries"])) {
    assert(isFields(entry), "unreadable story entry");
    const { type, id, title, name } = entry;
    if (type !== "story") continue;
    assert(typeof id === "string" && typeof title === "string" && typeof name === "string");
    stories.push({ id, title, name });
  }
  return stories;
}
const stories = storiesOf(JSON.parse(readFileSync(join(book, "index.json"), "utf8")));
assert(stories.length > 0, "the Storybook has no stories");

const types: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript",
  ".mjs": "text/javascript",
  ".css": "text/css",
  ".json": "application/json",
  ".map": "application/json",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".woff2": "font/woff2",
};
const server = createServer((request, response) => {
  const path = decodeURIComponent(new URL(request.url ?? "/", "http://local").pathname);
  const file = resolve(book, "." + (path.endsWith("/") ? path + "index.html" : path));
  const answer = async (): Promise<void> => {
    if (!file.startsWith(book + sep)) throw Error("outside the Storybook");
    const body = await readFile(file);
    response.writeHead(200, { "content-type": types[extname(file)] ?? "application/octet-stream" });
    response.end(body);
  };
  answer().catch(() => response.writeHead(404).end());
});
await new Promise<void>((listening) => server.listen(0, "127.0.0.1", listening));
const address = server.address();
assert(typeof address === "object" && address !== null);
const origin = "http://127.0.0.1:" + (address satisfies AddressInfo).port;

// A component alone on a page has no landmark and no page heading. Those
// rules are for a story that shows a whole screen.
const pageRules = ["region", "landmark-one-main", "page-has-heading-one"];
const widths = [
  { name: "phone", width: 390, height: 844 },
  { name: "desktop", width: 1240, height: 850 },
] as const;
const narrow = { width: 320, height: 700 };

const browser = await launchChromium(process.env["CHROMIUM"]);
const problems: string[] = [];
const pictures: { story: Story; width: string; file: string }[] = [];
try {
  const { default: engine } = await import("axe-core");
  const opened = async (
    viewport: { width: number; height: number },
    story: Story,
  ): Promise<{ context: BrowserContext; page: Page; drawn: boolean }> => {
    const context = await browser.newContext({ viewport, reducedMotion: "reduce" });
    const page = await context.newPage();
    page.setDefaultTimeout(15000);
    page.on("pageerror", (error) => problems.push(`${story.id}: ${error.message}`));
    page.on("request", (sent) => {
      const url = new URL(sent.url());
      if (url.protocol !== "data:" && url.protocol !== "blob:" && url.origin !== origin)
        problems.push(`${story.id}: asked for ${url.origin}`);
    });
    // Storybook's accessibility addon checks every story by itself, with an engine of its own
    // that takes the name `axe` in the page and refuses a second run while its own is under
    // way. `a11y.manual` switches that check off, so the only engine in the page is the one
    // this test puts there.
    await page.goto(
      `${origin}/iframe.html?id=${encodeURIComponent(story.id)}&viewMode=story&globals=a11y.manual:!true`,
    );
    // Storybook marks the page when it shows the story and when it gives up on it. A page that
    // shows only the error has nothing in view, so the wait is for the mark and not for a sight.
    const failed = page.locator("body.sb-show-errordisplay");
    await page.locator("body.sb-show-main").or(failed).waitFor({ state: "attached" });
    if (await failed.count()) {
      const message = (await page.locator("#error-message").textContent()) ?? "";
      problems.push(`${story.id}: the story did not render: ${message.trim()}`);
      return { context, page, drawn: false };
    }
    await page.waitForFunction(
      () => (document.getElementById("storybook-root")?.childNodes.length ?? 0) > 0,
    );
    await page.evaluate(() => document.fonts.ready);
    return { context, page, drawn: true };
  };
  mkdirSync(out, { recursive: true });
  for (const story of stories) {
    let drew = true;
    for (const size of widths) {
      const { context, page, drawn } = await opened(size, story);
      if (!drawn) {
        // It is reported once. There is nothing to check or to picture.
        drew = false;
        await context.close();
        break;
      }
      if (size.name === "phone") {
        if (await page.evaluate(() => "axe" in globalThis))
          problems.push(`${story.id}: Storybook ran an accessibility check of its own`);
        await page.evaluate(engine.source);
        const skipped = story.title.startsWith("Components/") ? pageRules : [];
        const findings = await page.evaluate(async (off) => {
          const rules = Object.fromEntries(off.map((rule) => [rule, { enabled: false }]));
          const { violations } = await axe.run(document, { rules });
          return violations.map(
            ({ id, nodes }) => `${id} at ${nodes.map((node) => node.target.join(" ")).join(", ")}`,
          );
        }, skipped);
        for (const finding of findings) problems.push(`${story.id}: accessibility: ${finding}`);
      }
      const file = `${story.id}.${size.name}.png`;
      // A component is pictured alone. One with no box of its own, as a toast fixed to the
      // window, and one that opens a dialog are pictured as the window. A screen is pictured
      // as the whole page.
      const root = page.locator("#storybook-root");
      const component = story.title.startsWith("Components/");
      const dialog = (await page.locator("dialog[open]").count()) > 0;
      const box = component && !dialog ? await root.boundingBox() : null;
      if (box && box.width > 0 && box.height > 0)
        await root.screenshot({ path: join(out, file), animations: "disabled" });
      else
        await page.screenshot({
          path: join(out, file),
          fullPage: !component,
          animations: "disabled",
        });
      pictures.push({ story, width: size.name, file });
      await context.close();
    }
    if (!drew) continue;
    const { context, page } = await opened(narrow, story);
    if (!(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)))
      problems.push(`${story.id}: wider than a ${narrow.width} px window`);
    await context.close();
  }
} finally {
  await browser.close();
  server.close();
}

const escaped = (text: string): string =>
  text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll('"', "&quot;");
const sheet = (title: string, body: string): string => `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escaped(title)}</title>
<style>
  body { font: 16px/1.5 system-ui, sans-serif; margin: 2rem; background: #f4f4f1; color: #1c2b2a; }
  h1 { font-size: 1.5rem; } h2 { margin-top: 3rem; border-bottom: 1px solid #c9d2cf; padding-bottom: .4rem; }
  h3 { font: 600 .95rem ui-monospace, monospace; margin: 2rem 0 .6rem; }
  .row { display: flex; gap: 1.5rem; align-items: flex-start; overflow-x: auto; padding-bottom: .5rem; }
  figure { margin: 0; flex: none; }
  img { display: block; max-height: 720px; width: auto; border: 1px solid #c9d2cf; background: #fff; }
  figcaption { font-size: .8rem; color: #5a6b68; margin-top: .3rem; }
</style></head><body>
<h1>${escaped(title)}</h1>
${body}
</body></html>
`;
const figure = (source: string, caption: string): string =>
  `<figure><a href="${escaped(source)}"><img loading="lazy" src="${escaped(source)}" alt="${escaped(caption)}"></a><figcaption>${escaped(caption)}</figcaption></figure>`;

writeFileSync(join(out, listed), JSON.stringify(pictures.map((picture) => picture.file)) + "\n");
const titles = [...new Set(stories.map((story) => story.title))];
writeFileSync(
  join(out, "index.html"),
  sheet(
    `${stories.length} stories`,
    titles
      .map(
        (title) =>
          `<h2>${escaped(title)}</h2>` +
          stories
            .filter((story) => story.title === title)
            .map(
              (story) =>
                `<h3 id="${escaped(story.id)}">${escaped(story.name)}</h3><div class="row">` +
                pictures
                  .filter((picture) => picture.story === story)
                  .map((picture) => figure(picture.file, picture.width))
                  .join("") +
                "</div>",
            )
            .join(""),
      )
      .join(""),
  ),
);

let compared = "";
if (earlier !== undefined) {
  assert(existsSync(join(earlier, listed)), earlier + " does not hold an earlier run");
  const before = new Set(picturesOf(earlier));
  const now = new Set(pictures.map((picture) => picture.file));
  const changed = [...now].filter(
    (file) =>
      before.has(file) && !readFileSync(join(out, file)).equals(readFileSync(join(earlier, file))),
  );
  const added = [...now].filter((file) => !before.has(file));
  const removed = [...before].filter((file) => !now.has(file));
  const from = relative(out, earlier);
  writeFileSync(
    join(out, "changes.html"),
    sheet(
      `${changed.length} changed, ${added.length} new, ${removed.length} gone`,
      [
        ...changed.map(
          (file) =>
            `<h3>${escaped(file)}</h3><div class="row">${figure(join(from, file), "before")}${figure(file, "now")}</div>`,
        ),
        ...added.map(
          (file) => `<h3>${escaped(file)}</h3><div class="row">${figure(file, "new")}</div>`,
        ),
        ...removed.map(
          (file) =>
            `<h3>${escaped(file)}</h3><div class="row">${figure(join(from, file), "gone")}</div>`,
        ),
      ].join(""),
    ),
  );
  compared = ` Against the earlier run: ${changed.length} changed, ${added.length} new, ${removed.length} gone, in ${join(out, "changes.html")}.`;
}

assert.deepEqual(problems, [], "story findings");
console.log(
  `${stories.length} stories pictured at ${widths.length} widths, checked for accessibility and for a 320 px window. Open ${join(out, "index.html")}.${compared}`,
);
