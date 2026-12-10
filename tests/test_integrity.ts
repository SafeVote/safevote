// The integrity values that `make web` writes into the pages a service sends.
// Needs no browser. tests/test_integrity_browser.ts shows a browser enforcing them.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { integrityOf, withIntegrity } from "../scripts/integrity.ts";

const root = resolve(import.meta.dirname, "..");
const built = join(root, "build/web");
const bytes = (text: string): Uint8Array => new TextEncoder().encode(text);
const digest = (data: Uint8Array): string => createHash("sha256").update(data).digest("base64");

// The value is the SHA-256 of the bytes, in the form a browser reads.
assert.equal(integrityOf(bytes("abc")), "sha256-ungWv48Bz+pBQUDeXa4iI7ADYaOWF3qctBD/YfIAFa0=");

// Every script and stylesheet tag gains the hash of its own file, whatever the order of its attributes.
const files = new Map([
  ["a.js", bytes("a")],
  ["/b.js", bytes("b")],
  ["c.css", bytes("c")],
]);
const fileOf = (address: string): Uint8Array => {
  const file = files.get(address);
  assert(file, "no file for " + address);
  return file;
};
const page = [
  '<link rel="icon" href="icon.svg" />',
  '<link href="c.css" rel="stylesheet" />',
  '<script defer src="a.js"></script>',
  '<script src="/b.js" data-src="x" defer></script>',
].join("\n");
assert.equal(
  withIntegrity(page, fileOf),
  [
    '<link rel="icon" href="icon.svg" />',
    `<link href="c.css" integrity="sha256-${digest(bytes("c"))}" rel="stylesheet" />`,
    `<script defer src="a.js" integrity="sha256-${digest(bytes("a"))}"></script>`,
    `<script src="/b.js" integrity="sha256-${digest(bytes("b"))}" data-src="x" defer></script>`,
  ].join("\n"),
);

// A tag the browser could not check stops the build.
const refused: [tag: string, why: RegExp][] = [
  ["<script>run()</script>", /names no file/],
  ['<script data-src="a.js"></script>', /names no file/],
  ['<script src="a.js" integrity="sha256-AAAA"></script>', /must not carry/],
  ['<link rel="stylesheet" href="c.css" integrity="sha256-AAAA" />', /must not carry/],
  ['<script src="https://elsewhere.example/a.js"></script>', /own origin/],
  ['<script src="//elsewhere.example/a.js"></script>', /own origin/],
  ['<script src="a.js?v=2"></script>', /own origin/],
];
for (const [tag, why] of refused) assert.throws(() => withIntegrity(tag, fileOf), why, tag);

// The pages `make web` wrote. Each is found by walking build/web, so a new page is checked too.
const pages = readdirSync(built, { recursive: true, encoding: "utf8" })
  .filter((file) => file.endsWith(".html"))
  .toSorted();
const hashes = new Map<string, Set<string>>();
for (const file of readdirSync(built, { recursive: true, encoding: "utf8" })) {
  if (!/\.(?:js|css)$/.test(file)) continue;
  const known = hashes.get(basename(file)) ?? new Set<string>();
  hashes.set(basename(file), known.add("sha256-" + digest(readFileSync(join(built, file)))));
}
// Opened from disk, a browser refuses every file that has an integrity value.
const fromDisk = new Set(["remote/offline.html", "ui/web/index.html"]);
assert.deepEqual(
  pages,
  [
    ...fromDisk,
    "remote/index.html",
    "remote/organizer/index.html",
    "scripts/dev/index.html",
  ].toSorted(),
);
let checked = 0;
for (const file of pages) {
  const text = readFileSync(join(built, file), "utf8");
  const loads = [...text.matchAll(/<script\b[^>]*>|<link\b[^>]*\brel="stylesheet"[^>]*>/gi)].map(
    ([tag]) => tag,
  );
  if (file === "remote/offline.html") {
    for (const tag of ["script", "style"]) {
      const matches = [
        ...text.matchAll(new RegExp("<" + tag + ">([\\s\\S]*?)</" + tag + ">", "g")),
      ];
      assert.equal(matches.length, 1);
      const source = matches[0]?.[1];
      assert(source && text.includes(tag + "-src 'sha256-" + digest(bytes(source)) + "'"));
    }
    assert.equal(loads.length, 1);
    assert.equal(loads[0], "<script>");
    assert(text.includes("default-src 'none'") && !text.includes("connect-src"));
    continue;
  }
  assert(loads.length > 1, file + " loads a stylesheet and at least one script");
  for (const tag of loads) {
    const value = /\sintegrity="([^"]*)"/.exec(tag)?.[1];
    if (fromDisk.has(file)) {
      assert.equal(value, undefined, file + " runs from disk and must carry no integrity value");
      continue;
    }
    const address = /\s(?:src|href)="([^"]*)"/.exec(tag)?.[1];
    assert(address, file + " has a tag without an address: " + tag);
    assert(value, file + " has a tag without an integrity value: " + tag);
    // The journeys prove which file each service sends for an address. Here the
    // value must be the hash of a built file of that name.
    assert(
      hashes.get(basename(address))?.has(value),
      `${file}: ${address} carries ${value}, which is the hash of no built file of that name`,
    );
    checked++;
  }
}
// Only the Wasm build needs two extra permissions for the local worker.
const source = readFileSync(join(root, "remote/index.html"), "utf8");
const wasm = existsSync(join(built, "remote/wasm.enabled"));
assert.equal(
  readFileSync(join(built, "remote/index.html"), "utf8").replace(/ integrity="sha256-[^"]+"/g, ""),
  wasm
    ? source.replace(
        "script-src 'self' file:;",
        "script-src 'self' file: 'wasm-unsafe-eval'; worker-src blob:;",
      )
    : source,
);
// No source page carries a value: the build writes them.
for (const file of ["ui/web", "remote", "remote/organizer", "scripts/dev"])
  assert.doesNotMatch(readFileSync(join(root, file, "index.html"), "utf8"), /\sintegrity\s*=/i);

console.log(
  `Integrity values checked: ${checked} script and stylesheet tags on ${pages.length - fromDisk.size} served pages, none on the ${fromDisk.size} pages that run from disk.`,
);
