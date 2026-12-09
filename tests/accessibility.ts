// Use only in a controlled synthetic browser. No audit code ships on either origin.
import assert from "node:assert/strict";
import type Axe from "axe-core";
import type { Page } from "playwright-core";

// The engine that the injected source defines in the page. Only code that
// runs there, inside page.evaluate, may name it.
declare const axe: typeof Axe;

export async function checkPage(page: Page, screen: string): Promise<void> {
  if (process.env["SV_A11Y"] !== "1") return;
  const { default: engine } = await import("axe-core");
  await page.evaluate(() => document.fonts.ready);
  if (!(await page.evaluate(() => "axe" in globalThis))) await page.evaluate(engine.source);
  const issues = await page.evaluate(async () => {
    const { violations } = await axe.run(document);
    return violations.map(({ id, nodes }) => [id, nodes.map((node) => node.target)]);
  });
  assert.deepEqual(issues, [], screen + " accessibility findings");
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), screen);
  console.log("Accessibility checks passed on " + screen);
}
