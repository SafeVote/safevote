// Every browser test starts its synthetic browser here.
import assert from "node:assert/strict";
import type { Browser, BrowserType } from "playwright-core";
export type { JSHandle, Page } from "playwright-core";

const engines = ["chromium", "webkit"] as const;
/** A browser engine Playwright can drive. */
export type Engine = (typeof engines)[number];
const isEngine = (name: string): name is Engine => engines.some((engine) => engine === name);

const isLauncher = (value: unknown): value is BrowserType =>
  typeof value === "object" &&
  value !== null &&
  "launch" in value &&
  typeof value.launch === "function";

/** PLAYWRIGHT_CORE may name the entry point of a playwright-core that is installed somewhere else. */
async function launcher(engine: Engine): Promise<BrowserType> {
  const playwright: unknown = await import(process.env["PLAYWRIGHT_CORE"] || "playwright-core");
  assert(typeof playwright === "object" && playwright !== null, "playwright-core is unavailable");
  const found: unknown = Reflect.get(playwright, engine);
  assert(isLauncher(found), "playwright-core is unavailable");
  return found;
}

/**
 * Launches headless Chromium from the given executable. A test that needs the
 * DevTools protocol, such as one with a virtual authenticator, starts here.
 */
export async function launchChromium(executable: string | undefined): Promise<Browser> {
  const chromium = await launcher("chromium");
  return chromium.launch({
    headless: true,
    ...(executable === undefined ? {} : { executablePath: executable }),
  });
}

/** The engine SV_ENGINE names: `chromium` unless it says `webkit`. */
export function chosenEngine(): Engine {
  const engine = process.env["SV_ENGINE"] || "chromium";
  assert(isEngine(engine), "SV_ENGINE must be chromium or webkit");
  return engine;
}

/**
 * Launches the headless browser that SV_ENGINE names. Chromium runs from the
 * given executable. WebKit is Playwright’s own build and ignores it.
 * `make browser-engines` installs it.
 */
export async function launchBrowser(executable: string | undefined): Promise<Browser> {
  const engine = chosenEngine();
  if (engine === "chromium") return launchChromium(executable);
  const other = await launcher(engine);
  return other.launch({ headless: true });
}
