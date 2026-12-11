import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { build } from "esbuild";
import { solidPlugin } from "esbuild-plugin-solid";
import { checkWasmInput } from "../scripts/wasm-inputs.ts";

function font(file: string, family: string, weight: string): string {
  const data = readFileSync("ui/web/fonts/" + file + ".woff2").toString("base64");
  return `@font-face{font-family:"${family}";src:url(data:font/woff2;base64,${data}) format("woff2");font-weight:${weight};font-display:swap}`;
}

const hash = (text: string) => createHash("sha256").update(text).digest("base64");

interface OfflinePage {
  page: "draft" | "compare" | "receipt" | "opening";
  module: "draft" | "format2";
  required: readonly string[];
  title: string;
  fallback: string;
  constants?: Record<string, string>;
}

// Package only trusted build-time inputs. All pages must run from disk
// with the same restrictive policy, bundled fonts and dependency notices.
export async function buildOffline({
  page,
  module,
  required,
  title,
  fallback,
  constants,
}: OfflinePage): Promise<void> {
  assert.equal(module, page === "draft" ? "draft" : "format2");
  const out = page === "receipt" ? "build/web/remote/offline.html" : `build/wasm/${page}.html`;
  const wasm = readFileSync(`build/wasm/${module}.wasm`);
  const exports = WebAssembly.Module.exports(new WebAssembly.Module(wasm));
  for (const name of required)
    assert(
      exports.some((item) => item.kind === "function" && item.name === name),
      "Rebuild the " + module + " module with " + name,
    );
  assert(!/[<&]/.test(title + fallback));

  const options = {
    bundle: true,
    write: false,
    minify: true,
    target: "es2022",
    format: "iife",
    platform: "browser",
    legalComments: "inline",
  } as const;
  const thread = await build({
    ...options,
    metafile: true,
    entryPoints: [`wasm/${module}-thread.ts`],
  });
  const worker = thread.outputFiles[0]?.text;
  assert(worker && thread.outputFiles.length === 1 && worker.length <= 1048576);
  const host = await build({
    ...options,
    entryPoints: [`ui/${page}/host.tsx`],
    plugins: [solidPlugin()],
    metafile: true,
    define: {
      ...constants,
      "process.env.NODE_ENV": '"production"',
      FORMAT2_WASM: JSON.stringify(wasm.toString("base64")),
      FORMAT2_THREAD: JSON.stringify(worker),
    },
  });
  for (const path of [
    ...Object.keys(thread.metafile.inputs),
    ...Object.keys(host.metafile.inputs),
  ]) {
    // Fixtures supply data at build time. No test or legacy implementation
    // belongs in a packaged page or its worker.
    assert(!/^(engine|remote|examples|tests|ui\/web)\//.test(path), path);
    checkWasmInput(path, module);
  }
  const script = host.outputFiles[0]?.text;
  assert(script && host.outputFiles.length === 1 && !/<\/script/i.test(script));

  const theme = execFileSync("node_modules/.bin/tailwindcss", ["-i", "-", "--minify"], {
    encoding: "utf8",
    input: `@import "./ui/styles.css";\n@source "./ui/${page}/*.tsx";\n`,
  });
  const style = [
    theme,
    font("source-sans-3", "Source Sans 3", "200 900"),
    font("stix-two-text", "STIX Two Text", "400 700"),
    readFileSync(`ui/${page}/style.css`, "utf8"),
  ]
    .join("\n")
    .replaceAll("\r\n", "\n");
  assert(!/<\/style/i.test(style));

  // Carry the module, font and UI notices when the page is copied on its own.
  const notices = [
    ...[
      "SafeVote-LICENSE",
      "lean4-hash-LICENSE",
      "Lean-LICENSE",
      "Lean-LICENSES",
      "VIR-LICENSE",
      "VIR-NOTICE",
    ].map((file) => "build/wasm/" + file),
    "ui/web/fonts/source-sans-3-LICENSE.txt",
    "ui/web/fonts/stix-two-text-LICENSE.txt",
    "ui/components/LICENSE.md",
  ];
  const packages = new Set(["node_modules/tailwindcss"]);
  for (const output of Object.values(host.metafile.outputs)) {
    for (const path of Object.keys(output.inputs)) {
      const dir = /^(.*node_modules\/(?:@[^/]+\/)?[^/]+)\//.exec(path)?.[1];
      if (dir) packages.add(dir);
    }
  }
  for (const dir of [...packages].toSorted()) {
    const file = readdirSync(dir).find((name) => /^licen[cs]e(?:\.(?:md|txt))?$/i.test(name));
    assert(file, "Missing package license in " + dir);
    notices.push(dir + "/" + file);
  }
  const licenses = notices
    .map((file) => file + "\n" + readFileSync(file, "utf8"))
    .join("\n\n")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;");
  const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'sha256-${hash(script)}' 'wasm-unsafe-eval'; worker-src blob:; style-src 'sha256-${hash(style)}'; font-src data:; base-uri 'none'; form-action 'none'">
<title>${title} · SafeVote</title>
<style>${style}</style></head>
<body><div id="app"></div><noscript>${fallback}</noscript>
<template id="licenses">${licenses}</template>
<script>${script}</script></body></html>\n`;
  writeFileSync(out, html);
  console.log("Built", out, "SHA-256", createHash("sha256").update(html).digest("hex"));
}
