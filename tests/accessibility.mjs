// Use only in a controlled synthetic browser. No audit code ships on either origin.
import assert from "node:assert/strict";
export async function checkPage(page, screen) {
  if (process.env.SV_A11Y !== "1") return;
  const { default: axe } = await import("axe-core");
  await page.evaluate(() => document.fonts.ready);
  if (!(await page.evaluate(() => Boolean(globalThis.axe)))) await page.evaluate(axe.source);
  const issues = await page.evaluate(async () => {
    const { violations } = await globalThis.axe.run(document);
    return violations.map(({ id, nodes }) => [id, nodes.map((node) => node.target)]);
  });
  assert.deepEqual(issues, [], screen + " accessibility findings");
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), screen);
  console.log("Accessibility checks passed on " + screen);
}
