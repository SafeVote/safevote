import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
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
const screens = [
  ["ui/web", "desk", "desk"],
  ["remote", "client", "style"],
  ["remote/organizer", "organizer", "organizer"],
];
if (existsSync("scripts/dev/app.tsx")) screens.push(["scripts/dev", "app", "style"]);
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
  entryPoints: entries.map((path) => [".tsx", ".ts"].map((ext) => path + ext).find(existsSync)!),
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
