// Check the four interfaces produced by `make web`.
// Needs no browser. tests/test_integrity_browser.ts shows a browser enforcing them.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  appendFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { integrityOf, withIntegrity } from "../scripts/integrity.ts";
import { coreNotices, readCoreNotices } from "../scripts/web-notices.ts";

const root = resolve(import.meta.dirname, "..");
assert.equal(process.argv.length, 2, "Usage: node tests/test_integrity.ts");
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
const served = new Map<string, { source: string; assets: Assets }>([
  [
    "web/scripts/dev/index.html",
    {
      source: "scripts/dev/index.html",
      assets: [
        ["/scripts/dev/style.css", "web/scripts/dev/style.css"],
        ["/scripts/dev/app.js", "web/scripts/dev/app.js"],
      ],
    },
  ],
  [
    "format2-voter/index.html",
    {
      source: "ui/format2-voter/index.html",
      assets: [
        ["/style.css", "format2-voter/style.css"],
        ["/app.js", "format2-voter/app.js"],
      ],
    },
  ],
  [
    "organizer-review/index.html",
    {
      source: "remote/organizer/index.html",
      assets: [
        ["/organizer.css", "organizer-review/organizer.css"],
        ["/organizer.js", "organizer-review/organizer.js"],
      ],
    },
  ],
]);

const offline = "web/remote/offline.html";
const notices = readCoreNotices(join(built, "wasm"));
for (const name of ["HACL-LICENSE", "KaRaMeL-NOTICE"]) assert(notices.has(name));
assert.deepEqual(readdirSync(join(built, "web/remote")), ["offline.html"]);
const folders = ["web", "format2-voter", "organizer-review"];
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
    const licenses = /<template id="licenses">([\s\S]*?)<\/template>/.exec(text)?.[1];
    assert(licenses);
    for (const [name, notice] of notices) {
      const escaped = notice.toString("utf8").replaceAll("&", "&amp;").replaceAll("<", "&lt;");
      assert(licenses.includes("build/wasm/" + name + "\n" + escaped), name);
    }
    assert.deepEqual(loads, ["<script>"]);
    assert(text.includes("default-src 'none'") && !text.includes("connect-src"));
    continue;
  }
  const site = served.get(file);
  assert(site);
  const source = readFileSync(join(root, site.source), "utf8");
  assert.doesNotMatch(source, /\sintegrity\s*=/i);
  assert.equal(text.replace(/ integrity="sha256-[^"]+"/g, ""), source, file);
  assert.equal(loads.length, site.assets.length, file);
  for (const [i, [address, path]] of site.assets.entries()) {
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

// The rehearsal and voter prepare private ballots and verify public records.
// The offline checker only verifies records. The organizer uses neither worker.
for (const [path, draft, verifier] of [
  ["web/scripts/dev/app.js", true, true],
  ["format2-voter/app.js", true, true],
  [offline, false, true],
  ["organizer-review/organizer.js", false, false],
] as const) {
  const bundle = readFileSync(join(built, path), "utf8");
  for (const [name, expected] of [
    ["draft.wasm", draft],
    ["format2.wasm", verifier],
  ] as const) {
    const encoded = readFileSync(join(built, "wasm", name)).toString("base64");
    assert.equal(bundle.includes(encoded), expected, path + " embeds " + name);
  }
}

// Check the copies against their sources as well as verifying the hashes
// written into each page. The receipt checker embeds its own notices.
function copied(source: string, destination: string) {
  assert.deepEqual(
    readFileSync(join(built, destination)),
    readFileSync(join(root, source)),
    destination,
  );
}
assert.deepEqual(readdirSync(join(built, "web/licenses")).toSorted(), coreNotices.toSorted());
for (const name of coreNotices) {
  copied("build/wasm/" + name, "web/licenses/" + name);
  copied("build/wasm/" + name, "format2-voter/" + name);
}
for (const folder of ["web/ui/web", "format2-voter", "organizer-review"])
  copied("ui/components/LICENSE.md", folder + "/shadcn-solid-LICENSE.md");
for (const [family, alias] of [
  ["source-sans-3", "sans"],
  ["stix-two-text", "serif"],
] as const) {
  const face = family + ".woff2";
  const license = family + "-LICENSE.txt";
  for (const name of [face, license]) copied("ui/web/fonts/" + name, "web/ui/web/fonts/" + name);
  copied("ui/web/fonts/" + face, "organizer-review/" + alias + ".woff2");
  copied("ui/web/fonts/" + license, "organizer-review/" + license);
}

// Rebuild in a private tree so the stale entries can never be served or
// race another test. Use the actual builders and the already compiled cores.
const scratch = mkdtempSync(join(tmpdir(), "sv-web-rebuild-"));
try {
  const skip = new Set(["node_modules", "build", "kotlin", "swift", "storybook"]);
  for (const path of [
    "LICENSE",
    "package.json",
    "tsconfig.json",
    "scripts",
    "ui",
    "remote",
    "wasm",
    "clients/typescript",
  ])
    cpSync(join(root, path), join(scratch, path), {
      recursive: true,
      filter: (source) => !skip.has(basename(source)),
    });
  symlinkSync(join(root, "node_modules"), join(scratch, "node_modules"), "dir");
  const output = join(scratch, "build");
  // Require a clean web rebuild with just the two shipped reactor inputs.
  // A developer may still have retired binaries or test probes in build/wasm.
  mkdirSync(join(output, "wasm"), { recursive: true });
  for (const name of ["draft.wasm", "format2.wasm", ...coreNotices])
    cpSync(join(built, "wasm", name), join(output, "wasm", name));
  const stale = [
    "web/remote/client.js",
    "web/remote/index.html",
    "web/remote/wasm.enabled",
    "web/remote/safevote.wasm",
    "web/licenses/old-NOTICE",
    "web/ui/web/verifier.js",
    "organizer-review/protocol.js",
    "format2-voter/safevote.wasm",
    "format2-voter/old-LICENSE",
  ];
  for (const name of stale) {
    const file = join(output, name);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, "stale");
  }
  // A stale copy with a required name must be replaced, not just left behind.
  for (const dir of ["web/licenses", "format2-voter"])
    for (const name of ["HACL-LICENSE", "KaRaMeL-NOTICE"])
      writeFileSync(join(output, dir, name), "stale");
  function refuse(entry: string, error: RegExp) {
    assert.throws(
      () => execFileSync(process.execPath, [entry], { cwd: scratch, stdio: "pipe" }),
      error,
    );
  }
  for (const name of ["HACL-LICENSE", "KaRaMeL-NOTICE"]) {
    const file = join(output, "wasm", name);
    rmSync(file);
    refuse("scripts/build-voter.ts", /ENOENT/);
    writeFileSync(file, "wrong notice");
    refuse("ui/receipt/build.ts", /Unexpected reactor notice/);
    cpSync(join(built, "wasm", name), file);
  }

  // A valid module in the wrong slot must fail before the bundle is written.
  for (const [name, other] of [
    ["draft", "format2"],
    ["format2", "draft"],
  ] as const) {
    const file = join(output, "wasm", name + ".wasm");
    cpSync(join(built, "wasm", other + ".wasm"), file);
    refuse("scripts/build-voter.ts", new RegExp("Unexpected Lean module interface: " + name));
    cpSync(join(built, "wasm", name + ".wasm"), file);
  }
  execFileSync(process.execPath, ["scripts/build-current-web.ts"], { cwd: scratch });
  for (const dir of ["web/licenses", "format2-voter"])
    assert.deepEqual(readCoreNotices(join(output, dir)), notices);
  for (const name of stale) assert(!existsSync(join(output, name)), "Stale asset: " + name);
  for (const name of pages) assert(existsSync(join(output, name)), "Missing page: " + name);
  // An internally consistent stale app must not survive packaging. Replace
  // its script and update the matching integrity tag, then compare the whole
  // packaged voter site with the original build from the installed reactors.
  const voter = join(output, "format2-voter");
  const expected = new Map(
    readdirSync(voter).map((name) => [name, readFileSync(join(voter, name))]),
  );
  writeFileSync(join(voter, "app.js"), "stale()");
  writeFileSync(
    join(voter, "index.html"),
    withIntegrity(readFileSync(join(scratch, "ui/format2-voter/index.html"), "utf8"), (address) =>
      readFileSync(join(voter, address)),
    ),
  );
  execFileSync(
    process.execPath,
    [
      "--input-type=module",
      "--eval",
      'import {copyPollFiles} from "./scripts/package-poll.ts"; copyPollFiles("package")',
    ],
    { cwd: scratch },
  );
  const packaged = join(scratch, "package/build/format2-voter");
  assert.deepEqual(readdirSync(packaged).toSorted(), [...expected.keys()].toSorted());
  for (const [name, content] of expected)
    assert(
      readFileSync(join(packaged, name)).equals(content),
      "Wrong packaged voter asset: " + name,
    );

  // Adding a file to the builder must not silently expand the package.
  appendFileSync(
    join(scratch, "scripts/build-voter.ts"),
    '\nwriteFileSync(join(root, "extra.txt"), "unexpected");\n',
  );
  assert.throws(
    () =>
      execFileSync(
        process.execPath,
        [
          "--input-type=module",
          "--eval",
          'import {copyPollFiles} from "./scripts/package-poll.ts"; copyPollFiles("extra")',
        ],
        { cwd: scratch, stdio: "pipe" },
      ),
    /Unexpected voter asset/,
  );

  // Server policy can bundle without Node builtins. Keep it off the dashboard.
  writeFileSync(join(scratch, "remote/organizer/server-only.ts"), "export const policy = 1;");
  appendFileSync(join(scratch, "remote/organizer/organizer.tsx"), '\nimport "./server-only.ts";\n');
  assert.throws(
    () =>
      execFileSync(process.execPath, ["scripts/build-organizer-review.ts"], {
        cwd: scratch,
        stdio: "pipe",
      }),
    /Unexpected organizer dependency: remote\/organizer\/server-only\.ts/,
  );
} finally {
  rmSync(scratch, { recursive: true, force: true });
}

console.log(
  `Integrity values checked: ${checked} script and stylesheet tags on ${served.size} served pages and inline hashes on the offline receipt checker.`,
);
