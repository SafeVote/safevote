// Every browser test starts its synthetic browser here.
import assert from "node:assert/strict";
import type { Browser, BrowserType } from "playwright-core";

const hasLauncher = (value: unknown): value is { chromium: BrowserType } =>
  typeof value === "object" &&
  value !== null &&
  "chromium" in value &&
  typeof value.chromium === "object" &&
  value.chromium !== null &&
  "launch" in value.chromium &&
  typeof value.chromium.launch === "function";

/**
 * Launches headless Chromium from the given executable. PLAYWRIGHT_CORE may
 * name the entry point of a playwright-core that is installed somewhere else.
 */
export async function launchChromium(executable: string | undefined): Promise<Browser> {
  const playwright: unknown = await import(process.env["PLAYWRIGHT_CORE"] || "playwright-core");
  assert(hasLauncher(playwright), "playwright-core is unavailable");
  return playwright.chromium.launch({
    headless: true,
    ...(executable === undefined ? {} : { executablePath: executable }),
  });
}
