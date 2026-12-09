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
import { join, resolve } from "node:path";
import { build } from "esbuild";
import { solidPlugin } from "esbuild-plugin-solid";

// Classic scripts also load from file:// and the two packaged WebViews.
// Only emit the named public assets. No server code, secrets or source maps.
const root = resolve(import.meta.dirname, "..");
process.chdir(root);
const out = join(root, "build/web");
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
const screens: [path: string, page: string, css: string][] = [
  ["ui/web", "desk", "desk"],
  ["remote", "client", "style"],
  ["remote/organizer", "organizer", "organizer"],
  ["scripts/dev", "app", "style"],
];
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
await build({
  entryPoints: entries.map(source),
  outdir: out,
  outbase: root,
  bundle: true,
  target: "es2022",
  platform: "browser",
  format: "iife",
  plugins: [solidPlugin()],
  define: { "process.env.NODE_ENV": '"production"' },
  legalComments: "inline",
  minify: true,
  logLevel: "warning",
});
// The clients support the browsers Tailwind 4 does: Chrome 111, Safari 16.4 and
// Firefox 128. esbuild lowers syntax to its target but supplies no missing
// library function, so refuse a bundle that names one those browsers lack.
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
for (const [path, , css] of screens) {
  cpSync(join(path, "index.html"), join(out, path, "index.html"));
  writeFileSync(
    join(out, path, css + ".css"),
    theme + "\n" + readFileSync(join(path, css + ".css"), "utf8"),
  );
}
cpSync("ui/web/fonts", join(out, "ui/web/fonts"), { recursive: true });
cpSync("ui/components/LICENSE.md", join(out, "ui/web/shadcn-solid-LICENSE.md"));
console.log("Built local interfaces in build/web");
