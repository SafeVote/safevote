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
import { checkBrowserSupport } from "./browser-support.ts";
import { buildDev } from "./build-dev.ts";
import { withIntegrity } from "./integrity.ts";
import { coreNotices, haclNotices } from "./web-notices.ts";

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
  throw Error(
    "Run make legacy-web to build the legacy Lean voter, or use --wasm with a built portable reactor",
  );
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
// This compatibility build serves the old voter only. The organizer has
// its own Format 2 builder and output directory.
const { metafile } = await build({
  metafile: true,
  entryPoints: {
    "ui/web/example": "ui/web/example.ts",
    "ui/web/verifier": "ui/web/verifier.ts",
    "remote/protocol": "remote/platform.ts",
    "remote/vault": "remote/vault.ts",
    "remote/recount": "wasm/voter.ts",
    "remote/client": "remote/client.tsx",
  },
  outdir: out,
  outbase: root,
  bundle: true,
  target: "es2022",
  platform: "browser",
  format: "iife",
  plugins: [solidPlugin()],
  define: {
    "process.env.NODE_ENV": '"production"',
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
if (Object.keys(metafile.inputs).some((path) => path.startsWith("remote/organizer/")))
  throw Error("The legacy voter includes organizer code");
if ("remote/protocol.ts" in metafile.inputs || "remote/recount.ts" in metafile.inputs)
  throw Error("The browser bundle includes a Node-only ballot or recount adapter");
// Keep the older voter utility classes local to this compatibility build.
const theme = execFileSync("node_modules/.bin/tailwindcss", ["-i", "-", "--minify"], {
  encoding: "utf8",
  input: `@import "./ui/styles.css";
@source "./ui/web/*.tsx";
@source "./remote/*.tsx";
@source "./remote/client/view/*.tsx";
`,
});
await buildDev(theme);
for (const file of readdirSync(out, { recursive: true, encoding: "utf8" })) {
  if (file.endsWith(".js")) checkBrowserSupport(file, readFileSync(join(out, file), "utf8"));
}
writeFileSync(
  join(out, "remote/style.css"),
  theme + "\n" + readFileSync("remote/style.css", "utf8"),
);
cpSync("ui/web/fonts", join(out, "ui/web/fonts"), { recursive: true });
cpSync("ui/components/LICENSE.md", join(out, "ui/web/shadcn-solid-LICENSE.md"));
// Write the voter page after the files its integrity attributes cover.
const html = readFileSync("remote/index.html", "utf8").replace(
  "script-src 'self' file:;",
  "script-src 'self' file: 'wasm-unsafe-eval'; worker-src blob:;",
);
writeFileSync(join(out, "remote/wasm.enabled"), "1");
writeFileSync(
  join(out, "remote/index.html"),
  withIntegrity(html, (address) => {
    const file = resolve(out, "remote", address);
    if (relative(out, file).startsWith("..") || !existsSync(file))
      throw Error(`remote/index.html names ${address}, which is not a built file`);
    return readFileSync(file);
  }),
);
await buildReceipt();
console.log("Built local interfaces in build/web");
