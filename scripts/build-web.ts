import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { parseArgs } from "node:util";
import { build } from "esbuild";
import { solidPlugin } from "esbuild-plugin-solid";
import { buildReceipt } from "../ui/receipt/build.ts";
import { buildDev } from "./build-dev.ts";
import { withIntegrity } from "./integrity.ts";
import { coreNotices, haclNotices } from "./web-notices.ts";

// The bundled scripts also load from file:// and the two packaged WebViews.
// Only emit the named public assets. No server code, secrets or source maps.
const root = resolve(import.meta.dirname, "..");
const { values, tokens } = parseArgs({
  options: {
    wasm: { type: "boolean" },
    "wasm-hacl": { type: "string" },
    sha256: { type: "string" },
  },
  tokens: true,
});
const candidate = values["wasm-hacl"];
if (candidate !== undefined) {
  if (!candidate || !values.sha256 || !/^[a-f0-9]{64}$/.test(values.sha256) || tokens.length !== 2)
    throw Error("Use --wasm-hacl PATH --sha256 HEX alone with a lowercase SHA-256 digest");
} else if (!values.wasm || tokens.length !== 1) {
  throw Error("Run make web to build the Lean voter, or use --wasm with a built portable reactor");
}
const ordinary = join(root, "build/wasm/safevote.wasm");
const reactorPath = resolve(candidate ?? ordinary);
// Hash and bundle the same bytes. The trusted builder identifies the backend.
// A clean HACL* build needs no second compilation of the portable reactor.
const wasm = readFileSync(reactorPath);
if (candidate !== undefined) {
  if (createHash("sha256").update(wasm).digest("hex") !== values.sha256)
    throw Error("HACL* candidate digest mismatch");
  if (existsSync(ordinary) && wasm.equals(readFileSync(ordinary)))
    throw Error("HACL* voter requires a distinct candidate");
}
const reactor = new WebAssembly.Module(new Uint8Array(wasm));
const functions = new Set(
  WebAssembly.Module.exports(reactor)
    .filter((e) => e.kind === "function")
    .map((e) => e.name),
);
if (
  WebAssembly.Module.imports(reactor).some(
    (entry) => entry.module !== "wasi_snapshot_preview1" || entry.kind !== "function",
  ) ||
  !["seal", "check_body", "challenge", "stream_start", "stream_feed", "stream_finish"].every(
    (name) => functions.has(name),
  )
)
  throw Error("Unexpected Lean voter module interface");
const notices = [...coreNotices, ...(candidate === undefined ? [] : haclNotices)].map((name) => ({
  name,
  bytes: readFileSync(join(dirname(reactorPath), name)),
}));
process.chdir(root);
const out = join(root, "build/web");
rmSync(out, { recursive: true, force: true });
mkdirSync(join(out, "licenses"), { recursive: true });
for (const { name, bytes } of notices) writeFileSync(join(out, "licenses", name), bytes);
// How each page reaches a browser. A page that a service sends carries an
// integrity value on every script and stylesheet tag. Chromium and WebKit
// refuse every file that has one when the page was opened from disk, so a page
// that runs from disk is written without them. The format 2 receipt page
// embeds its own script and stylesheet under a hash-based policy.
type Reach = "disk" | "service";
const screens: [path: string, page: string, css: string, reach: Reach][] = [
  ["ui/web", "desk", "desk", "disk"],
  ["remote", "client", "style", "service"],
  ["remote/organizer", "organizer", "organizer", "service"],
];
// The organizer service sends these files from the top of its origin, so its
// page names them without their folders: remote/organizer/server.ts.
const organizerFiles = new Map([
  ["/organizer.css", "remote/organizer/organizer.css"],
  ["/organizer.js", "remote/organizer/organizer.js"],
  ["/protocol.js", "remote/protocol.js"],
  ["/verifier.js", "ui/web/verifier.js"],
  ["/example.js", "ui/web/example.js"],
]);
/** The built file behind an address on a page: beside the page, or from the top of the site. */
function builtFile(folder: string, address: string): Buffer {
  const file = !address.startsWith("/")
    ? join(folder, address)
    : ((folder === "remote/organizer" ? organizerFiles.get(address) : undefined) ??
      address.slice(1));
  if (relative(out, join(out, file)).startsWith("..") || !existsSync(join(out, file)))
    throw Error(`${folder}/index.html names ${address}, which is not a built file`);
  return readFileSync(join(out, file));
}
function source(path: string): string {
  for (const ext of [".tsx", ".ts"]) if (existsSync(path + ext)) return path + ext;
  throw Error("Missing browser entry " + path);
}
const entries = [
  "ui/web/example",
  "ui/web/verifier",
  "ui/web/practice",
  "remote/protocol",
  "remote/vault",
  "remote/recount",
  ...screens.map(([path, page]) => path + "/" + page),
];
const { metafile } = await build({
  metafile: true,
  // Both pages use the same Lean ballot and recount worker.
  entryPoints: entries.map((name) => ({
    out: name,
    in:
      name === "remote/protocol"
        ? "remote/platform.ts"
        : name === "remote/recount"
          ? "wasm/voter.ts"
          : source(name),
  })),
  outdir: out,
  outbase: root,
  bundle: true,
  target: "es2022",
  platform: "browser",
  format: "iife",
  plugins: [solidPlugin()],
  define: {
    "process.env.NODE_ENV": '"production"',
    SV_REVIEW_ONLY: "false",
    SAFE_VOTE_WASM: JSON.stringify(wasm.toString("base64")),
  },
  legalComments: "inline",
  minify: true,
  logLevel: "warning",
});
// Check the entire application graph, including imports through another entry.
// The metadata stays in memory and is never served.
if (Object.keys(metafile.inputs).some((path) => path.startsWith("tests/reference/")))
  throw Error("The browser bundle includes a test-only reference implementation");
if ("remote/protocol.ts" in metafile.inputs || "remote/recount.ts" in metafile.inputs)
  throw Error("The browser bundle includes a Node-only ballot or recount adapter");
const theme = execFileSync("node_modules/.bin/tailwindcss", ["-i", "ui/styles.css", "--minify"], {
  encoding: "utf8",
});
await buildDev(theme);
// The clients support Chrome 111 and Safari 16.4 or later. esbuild lowers syntax
// to its target but supplies no missing library function, so refuse a bundle
// that names one those browsers lack.
const tooNew =
  /\b(?:URL\.(?:canParse|parse)|(?:Object|Map)\.groupBy|Array\.fromAsync|Promise\.(?:withResolvers|try)|AbortSignal\.any|RegExp\.escape|Iterator\.from|Error\.isError|Math\.sumPrecise|Uint8Array\.from(?:Hex|Base64)|Intl\.DurationFormat|Temporal\.[A-Z]\w+)\b|\.(?:toHex|toBase64|setFromHex|setFromBase64|isSubsetOf|isSupersetOf|isDisjointFrom|symmetricDifference|getOrInsert|getOrInsertComputed)\(/g;
for (const file of readdirSync(out, { recursive: true, encoding: "utf8" })) {
  if (!file.endsWith(".js")) continue;
  const found = new Set(readFileSync(join(out, file), "utf8").match(tooNew));
  if (found.size > 0)
    throw Error(`${file} needs a newer browser than the clients support: ${[...found].join(", ")}`);
}
for (const [path, , css] of screens)
  writeFileSync(
    join(out, path, css + ".css"),
    theme + "\n" + readFileSync(join(path, css + ".css"), "utf8"),
  );
cpSync("ui/web/fonts", join(out, "ui/web/fonts"), { recursive: true });
cpSync("ui/components/LICENSE.md", join(out, "ui/web/shadcn-solid-LICENSE.md"));
// Pages come last: an integrity value is the hash of a file that is already written.
for (const [path, , , reach] of screens) {
  const page = join(path, "index.html");
  let html = readFileSync(page, "utf8");
  if (path === "remote") {
    html = html.replace(
      "script-src 'self' file:;",
      "script-src 'self' file: 'wasm-unsafe-eval'; worker-src blob:;",
    );
    writeFileSync(join(out, path, "wasm.enabled"), "1");
  }
  if (reach === "disk") cpSync(page, join(out, page));
  else
    writeFileSync(
      join(out, page),
      withIntegrity(html, (address) => builtFile(path, address)),
    );
}
await buildReceipt();
console.log("Built local interfaces in build/web");
