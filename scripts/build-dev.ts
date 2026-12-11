// Compile the local rehearsal and share its ballot bundler with the voter site.
// Workers and both Lean modules are covered by the app script's integrity tag.
import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { build, type Metafile } from "esbuild";
import { solidPlugin } from "esbuild-plugin-solid";
import { withIntegrity } from "./integrity.ts";
import { checkWasmInput, type WasmScope } from "./wasm-inputs.ts";
import { coreNotices } from "./web-notices.ts";

function reactor(name: string, required: string[]) {
  const bytes = readFileSync("build/wasm/" + name + ".wasm");
  const module = new WebAssembly.Module(new Uint8Array(bytes));
  const names = new Set(
    WebAssembly.Module.exports(module)
      .filter((e) => e.kind === "function")
      .map((e) => e.name),
  );
  if (
    !required.every((entry) => names.has(entry)) ||
    WebAssembly.Module.imports(module).some(
      (i) => i.module !== "wasi_snapshot_preview1" || i.kind !== "function",
    )
  )
    throw Error("Unexpected Lean module interface: " + name);
  return JSON.stringify(bytes.toString("base64"));
}

function checkGraph(meta: Metafile, scope: WasmScope) {
  for (const path of Object.keys(meta.inputs)) {
    checkWasmInput(path, scope);
    if (/^(tests|examples|remote|engine|ui\/web)\//.test(path))
      throw Error("Unexpected developer bundle dependency: " + path);
  }
}
const options = {
  bundle: true,
  target: "es2022",
  minify: true,
  metafile: true,
  write: false,
} as const;
async function bundle(entry: string, scope: WasmScope, define: Record<string, string> = {}) {
  const result = await build({
    ...options,
    entryPoints: [entry],
    plugins: [solidPlugin()],
    define,
  });
  checkGraph(result.metafile, scope);
  const [file] = result.outputFiles;
  if (!file || result.outputFiles.length !== 1) throw Error("Unexpected script outputs");
  return file.text;
}
export async function ballotBundle(entry: string): Promise<string> {
  return bundle(entry, "both", {
    "process.env.NODE_ENV": '"production"',
    SV_DRAFT_CORE: reactor("draft", [
      "draft_present",
      "draft_refresh",
      "draft_select",
      "draft_finish",
      "draft_reissue",
    ]),
    SV_PUBLIC_CORE: reactor("format2", [
      "verify_disposition",
      "verify_admissions",
      "verify_tally",
      "check_pending",
      "check_pending_pair",
      "verify_observer_history",
      "assess_observer_history",
    ]),
    SV_DRAFT_THREAD: JSON.stringify(await bundle("wasm/draft-thread.ts", "draft")),
    SV_PUBLIC_THREAD: JSON.stringify(await bundle("wasm/format2-thread.ts", "format2")),
  });
}
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  process.chdir(join(import.meta.dirname, ".."));
  // Inspect the real service graph without emitting or serving a Node bundle.
  // Neither the server nor a worker may import the independent test oracles.
  const server = await build({
    ...options,
    entryPoints: ["scripts/dev/server.ts"],
    platform: "node",
    format: "esm",
  });
  for (const path of Object.keys(server.metafile.inputs))
    if (!/^(scripts\/dev\/|remote\/format2\/|remote\/(fields|sqlite)\.ts$)/.test(path))
      throw Error("Unexpected rehearsal server dependency: " + path);
  const folder = "build/web/scripts/dev";
  mkdirSync(folder, { recursive: true });
  const theme = execFileSync("node_modules/.bin/tailwindcss", ["-i", "ui/styles.css", "--minify"], {
    encoding: "utf8",
  });
  const app = await ballotBundle("scripts/dev/app.tsx");
  writeFileSync(join(folder, "app.js"), app);
  writeFileSync(
    join(folder, "style.css"),
    theme + "\n" + readFileSync("scripts/dev/style.css", "utf8"),
  );
  const html = withIntegrity(readFileSync("scripts/dev/index.html", "utf8"), (address) => {
    if (!["/scripts/dev/app.js", "/scripts/dev/style.css"].includes(address))
      throw Error("Unexpected developer asset");
    return readFileSync(join("build/web", address));
  });
  writeFileSync(join(folder, "index.html"), html);
  cpSync("ui/web/fonts", "build/web/ui/web/fonts", { recursive: true });
  mkdirSync("build/web/licenses", { recursive: true });
  for (const name of coreNotices)
    cpSync(join("build/wasm", name), join("build/web/licenses", name));
  cpSync("ui/components/LICENSE.md", "build/web/ui/web/shadcn-solid-LICENSE.md");
}
