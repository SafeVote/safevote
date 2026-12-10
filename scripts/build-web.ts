import { execFileSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join, relative, resolve } from "node:path";
import { build } from "esbuild";
import { solidPlugin } from "esbuild-plugin-solid";
import { withIntegrity } from "./integrity.ts";

// Classic scripts also load from file:// and the two packaged WebViews.
// Only emit the named public assets. No server code, secrets or source maps.
const root = resolve(import.meta.dirname, "..");
process.chdir(root);
const fullWasm = process.argv.includes("--wasm");
const recountOnly = process.argv.includes("--wasm-recount");
if (fullWasm && recountOnly) throw Error("Choose one of --wasm and --wasm-recount");
const useWasm = fullWasm || recountOnly;
const voterEntry = recountOnly ? "wasm/voter-recount.ts" : "wasm/voter.ts";
const out = join(root, "build/web");
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
// How each page reaches a browser. A page that a service sends carries an
// integrity value on every script and stylesheet tag. Chromium and WebKit
// refuse every file that has one when the page was opened from disk, so a page
// that runs from disk is written without them. The voter page does both: its
// service sends index.html, and offline.html is the copy to open from disk.
type Reach = "disk" | "service" | "both";
const screens: [path: string, page: string, css: string, reach: Reach][] = [
  ["ui/web", "desk", "desk", "disk"],
  ["remote", "client", "style", "both"],
  ["remote/organizer", "organizer", "organizer", "service"],
  ["scripts/dev", "app", "style", "service"],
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
  // Both voter journeys load this entry before their UI code. Select one
  // implementation at build time. The Wasm bundle has no fallback recount.
  entryPoints: entries.map((name) => ({
    out: name,
    in:
      fullWasm && name === "remote/protocol"
        ? "remote/platform.ts"
        : useWasm && name === "remote/recount"
          ? voterEntry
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
    ...(useWasm
      ? {
          SAFE_VOTE_WASM: JSON.stringify(
            readFileSync("build/wasm/safevote.wasm").toString("base64"),
          ),
        }
      : {}),
  },
  legalComments: "inline",
  minify: true,
  logLevel: "warning",
});
// Check the entire application graph, including imports through another entry.
// The metadata stays in memory and is never served.
if (fullWasm && "remote/protocol.ts" in metafile.inputs)
  throw Error("The full Wasm voter build includes the classic ballot engine");
if (useWasm && "remote/recount.ts" in metafile.inputs)
  throw Error("A Wasm voter build includes the classic recount");
if (recountOnly && "wasm/voter.ts" in metafile.inputs)
  throw Error("The recount-only build includes the Wasm ballot adapter");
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
const theme = execFileSync("node_modules/.bin/tailwindcss", ["-i", "ui/styles.css", "--minify"], {
  encoding: "utf8",
});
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
  if (useWasm && path === "remote") {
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
  if (reach === "both") writeFileSync(join(out, path, "offline.html"), html);
}
console.log("Built local interfaces in build/web");
