// Both reactors are valid Wasm with the same host imports. Neither worker
// may accept the other reactor, even with well-formed transport inputs.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { build } from "esbuild";
import { chosenEngine, launchBrowser } from "../tests/browser.ts";
import { item } from "../tests/helpers.ts";
import type * as Draft from "./draft-worker.ts";
import type * as Public from "./format2-worker.ts";

declare global {
  var PrivateDraft: typeof Draft;
  var Format2Worker: typeof Public;
}

async function bundle(file: string, globalName?: string) {
  const result = await build({
    entryPoints: ["wasm/" + file + ".ts"],
    bundle: true,
    format: "iife",
    ...(globalName ? { globalName } : {}),
    target: "es2022",
    write: false,
  });
  return item(result.outputFiles, 0).text;
}

// Neither installed reactor may expose a mutable stack pointer or the
// disposable arithmetic and scratch probes, even if both ABIs agree.
function installed(name: "draft" | "format2"): string {
  const bytes = readFileSync("build/wasm/" + name + ".wasm");
  const probes = new Set([
    "scratch",
    "clear_hacl_stack",
    "probe",
    "allocations",
    "hacl_edge",
    "hacl_bytes_edge",
    "scalar_schedule",
  ]);
  for (const entry of WebAssembly.Module.exports(new WebAssembly.Module(new Uint8Array(bytes)))) {
    assert(entry.kind !== "global" && !probes.has(entry.name), name + " exports " + entry.name);
  }
  return bytes.toString("base64");
}

const browser = await launchBrowser(process.env["CHROMIUM"]);
try {
  const page = await browser.newPage({ offline: true });
  await page.addScriptTag({ content: await bundle("format2-worker", "Format2Worker") });
  await page.addScriptTag({ content: await bundle("draft-worker", "PrivateDraft") });
  await page.evaluate(
    async ({ draft, verifier, publicThread, privateThread, engine }) => {
      const unbase64 = window.atob.bind(window);
      const bytes = (encoded: string) => Uint8Array.from(unbase64(encoded), (c) => c.charCodeAt(0));
      const rejected = async (request: Promise<unknown>) => {
        try {
          await request;
        } catch (error) {
          if (error instanceof Error && error.message === "wasm-reply") return;
          throw error;
        }
        throw Error("accepted wrong reactor in " + engine);
      };
      await rejected(Format2Worker.createFormat2Worker(bytes(draft), publicThread));
      await rejected(
        PrivateDraft.presentDraft(bytes(verifier), privateThread, {
          pin: new Uint8Array(32),
          code: new Uint8Array(32),
          handle: new Uint8Array(32),
          credential: Uint8Array.of(0),
          evidence: Uint8Array.of(0),
        }),
      );
    },
    {
      engine: chosenEngine(),
      draft: installed("draft"),
      verifier: installed("format2"),
      publicThread: await bundle("format2-thread"),
      privateThread: await bundle("draft-thread"),
    },
  );
  console.log(chosenEngine() + ": each Format 2 worker rejected the other reactor.");
} finally {
  await browser.close();
}
