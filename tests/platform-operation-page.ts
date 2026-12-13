// Drive the real organizer panel against a role-preassigned local test listener.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { solidPlugin } from "esbuild-plugin-solid";
import type { Operation } from "../remote/organizer/operation-port.ts";
import { en } from "../ui/i18n/locales/en/organizer.ts";
import { launchChromium } from "./browser.ts";

async function operationScript(): Promise<string> {
  const bundle = await build({
    entryPoints: [fileURLToPath(new URL("./platform-operation-entry.ts", import.meta.url))],
    plugins: [solidPlugin()],
    target: "es2022",
    bundle: true,
    write: false,
    define: { "process.env.NODE_ENV": '"production"' },
  });
  const [script] = bundle.outputFiles;
  assert(script);
  return script.text;
}

export async function confirmPlatformPage(
  url: string,
  reference: string,
  operation: Operation,
): Promise<Buffer> {
  const target = new URL(url);
  assert.equal(target.hostname, "127.0.0.1");
  assert.equal(target.protocol, "http:");
  assert.equal(target.pathname, "/manage/api/" + operation.action);
  const script = await operationScript();
  const browser = await launchChromium(process.env["CHROMIUM"]);
  try {
    const page = await browser.newPage();
    const shell = new URL("/platform-operation-test", target).href;
    // Only the mount point is test HTML. Reads and writes use the real routes
    // on this listener, including the browser's ordinary same-origin headers.
    await page.route(shell, (route) =>
      route.fulfill({
        contentType: "text/html",
        body: "<!doctype html><html lang=en><body></body></html>",
      }),
    );
    await page.goto(shell + "#" + encodeURIComponent(reference));
    await page.addScriptTag({ content: script });
    const { action } = operation;
    const panel = page.getByTestId("operation.panel");
    const phase = (name: string) =>
      page.locator('[data-testid="operation.panel"][data-phase="' + name + '"]');
    for (const step of ["review", "confirm"] as const) {
      await phase(step).waitFor();
      assert.equal(
        await panel.getByRole("heading", { level: 2 }).innerText(),
        en[`operation.${step}.${action}`],
      );
      assert.equal(await panel.getByRole("heading", { level: 3 }).innerText(), operation.title);
      assert(await panel.getByText(operation.question, { exact: true }).isVisible());
      assert(await panel.getByText(operation.definition, { exact: true }).isVisible());
      assert(await panel.getByText(operation.election, { exact: true }).isVisible());
      assert.equal(await panel.getByTestId("operation.root").innerText(), operation.head.root);
      assert.equal(
        await panel.getByTestId("operation.size").innerText(),
        String(operation.head.size),
      );
      const expectedEffect =
        action === "replace" ? en["operation.effect.keep-earlier"] : en["operation.effect.finish"];
      assert.equal(await panel.locator(".operation-effect").innerText(), expectedEffect);
      if (action === "replace") {
        assert.equal(await panel.getByTestId("operation.target").innerText(), operation.target);
        assert.equal(
          await panel.getByTestId("operation.replacement").innerText(),
          operation.replacement,
        );
      }
      if (step === "review") await panel.getByTestId("operation.review").click();
    }
    const response = page.waitForResponse(
      (res) => res.url() === url && res.request().method() === "POST",
      { timeout: 180000 },
    );
    await panel.getByTestId("operation.confirm").click();
    assert.equal((await response).status(), 200);
    await phase("done").waitFor({ timeout: 180000 });
    assert.equal(
      await panel.getByRole("heading", { level: 2 }).innerText(),
      en[`operation.done.${action}`],
    );
    if (action === "replace") {
      assert(await panel.getByText(en["operation.next.keep-earlier"], { exact: true }).isVisible());
    } else {
      assert.equal(await panel.getByTestId("operation.total").innerText(), "1");
      assert.equal(await panel.getByTestId("operation.column/1").innerText(), "1");
      assert.equal(await panel.getByTestId("operation.column/2").innerText(), "0");
    }
    const pendingDownload = page.waitForEvent("download");
    await panel.getByTestId("operation.download").click();
    const download = await pendingDownload;
    assert.equal(
      download.suggestedFilename(),
      action === "replace" ? "admissions.sva" : "record.svt",
    );
    const path = await download.path();
    assert(path);
    return await readFile(path);
  } finally {
    await browser.close();
  }
}
