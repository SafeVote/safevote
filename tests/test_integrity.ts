// Check `make web` by default. Pass --legacy only after `make legacy-web`.
// Needs no browser. tests/test_integrity_browser.ts shows a browser enforcing them.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { integrityOf, withIntegrity } from "../scripts/integrity.ts";

const root = resolve(import.meta.dirname, "..");
const args = process.argv.slice(2);
const legacy = args.length === 1 && args[0] === "--legacy";
assert(legacy || args.length === 0, "Usage: node tests/test_integrity.ts [--legacy]");
const built = join(root, "build");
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

// Each origin has its own routes. In particular, the rehearsal and voter
// both load app.js and style.css, with different bytes for each page.
type Assets = readonly (readonly [address: string, file: string])[];
const served = new Map<string, Assets>();
served.set("web/scripts/dev/index.html", [
  ["/scripts/dev/style.css", "web/scripts/dev/style.css"],
  ["/scripts/dev/app.js", "web/scripts/dev/app.js"],
]);
if (legacy) {
  served.set("web/remote/index.html", [
    ["style.css", "web/remote/style.css"],
    ["../ui/web/example.js", "web/ui/web/example.js"],
    ["../ui/web/verifier.js", "web/ui/web/verifier.js"],
    ["protocol.js", "web/remote/protocol.js"],
    ["vault.js", "web/remote/vault.js"],
    ["recount.js", "web/remote/recount.js"],
    ["client.js", "web/remote/client.js"],
  ]);
  served.set("web/remote/organizer/index.html", [
    ["/organizer.css", "web/remote/organizer/organizer.css"],
    ["/example.js", "web/ui/web/example.js"],
    ["/verifier.js", "web/ui/web/verifier.js"],
    ["/protocol.js", "web/remote/protocol.js"],
    ["/organizer.js", "web/remote/organizer/organizer.js"],
  ]);
} else {
  served.set("format2-voter/index.html", [
    ["/style.css", "format2-voter/style.css"],
    ["/app.js", "format2-voter/app.js"],
  ]);
  served.set("organizer-review/index.html", [
    ["/organizer.css", "organizer-review/organizer.css"],
    ["/organizer.js", "organizer-review/organizer.js"],
  ]);
}

const offline = "web/remote/offline.html";
const folders = legacy ? ["web"] : ["web", "format2-voter", "organizer-review"];
const pages = folders.flatMap((folder) =>
  readdirSync(join(built, folder), { recursive: true, encoding: "utf8" })
    .filter((file) => file.endsWith(".html"))
    .map((file) => folder + "/" + file),
);
assert.deepEqual(pages.toSorted(), [...served.keys(), offline].toSorted());

let checked = 0;
for (const file of pages) {
  const text = readFileSync(join(built, file), "utf8");
  const loads = [...text.matchAll(/<script\b[^>]*>|<link\b[^>]*\brel="stylesheet"[^>]*>/gi)].map(
    ([tag]) => tag,
  );
  if (file === offline) {
    for (const tag of ["script", "style"]) {
      const matches = [
        ...text.matchAll(new RegExp("<" + tag + ">([\\s\\S]*?)</" + tag + ">", "g")),
      ];
      assert.equal(matches.length, 1);
      const source = matches[0]?.[1];
      assert(source && text.includes(tag + "-src 'sha256-" + digest(bytes(source)) + "'"));
    }
    assert.deepEqual(loads, ["<script>"]);
    assert(text.includes("default-src 'none'") && !text.includes("connect-src"));
    continue;
  }
  const expected = served.get(file);
  assert(expected);
  assert.equal(loads.length, expected.length, file);
  for (const [i, [address, path]] of expected.entries()) {
    const tag = loads[i];
    assert(tag);
    const script = address.endsWith(".js");
    assert.equal(tag.startsWith("<script"), script, file + " tag for " + address);
    const attribute = script ? /\ssrc="([^"]*)"/ : /\shref="([^"]*)"/;
    assert.equal(attribute.exec(tag)?.[1], address, file);
    const value = "sha256-" + digest(readFileSync(join(built, path)));
    assert.equal(/\sintegrity="([^"]*)"/.exec(tag)?.[1], value, file + " integrity for " + address);
    checked++;
  }
}

if (legacy) {
  const source = readFileSync(join(root, "remote/index.html"), "utf8");
  const wasm = existsSync(join(built, "web/remote/wasm.enabled"));
  assert.equal(
    readFileSync(join(built, "web/remote/index.html"), "utf8").replace(
      / integrity="sha256-[^"]+"/g,
      "",
    ),
    wasm
      ? source.replace(
          "script-src 'self' file:;",
          "script-src 'self' file: 'wasm-unsafe-eval'; worker-src blob:;",
        )
      : source,
  );
}
// No source page carries a value. The build writes each hash.
for (const file of [legacy ? "remote" : "ui/format2-voter", "remote/organizer", "scripts/dev"])
  assert.doesNotMatch(readFileSync(join(root, file, "index.html"), "utf8"), /\sintegrity\s*=/i);

console.log(
  `Integrity values checked: ${checked} script and stylesheet tags on ${served.size} served pages and inline hashes on the offline receipt checker.`,
);
