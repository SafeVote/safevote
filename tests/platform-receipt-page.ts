// Exercise the shipped offline checker with the mixed election's signed final count.
import assert from "node:assert/strict";
import { launchChromium } from "./browser.ts";
import { receiptCatalogues } from "../ui/i18n/receipt.ts";

export async function checkPlatformReceiptPage(
  pins: { definition: string; election: string },
  tracker: string,
  tally: Buffer,
  root: string,
  savedReceipt?: Buffer,
): Promise<void> {
  const browser = await launchChromium(process.env["CHROMIUM"]);
  try {
    const page = await browser.newPage({ offline: true });
    await page.goto(new URL("../build/web/remote/offline.html", import.meta.url).href);
    await page.locator("#pin").fill(pins.definition);
    await page.locator("#code").fill(pins.election);
    await page.locator("#record").setInputFiles({
      name: "final.svt",
      mimeType: "application/octet-stream",
      buffer: tally,
    });
    for (const [revision, status] of [
      [1, "counted"],
      [2, "mismatch"],
    ] as const) {
      const receipt = { pin: pins.definition, code: pins.election, tracker, revision };
      await page.locator("#receipt").setInputFiles({
        name: "receipt.json",
        mimeType: "application/json",
        buffer: (revision === 1 && savedReceipt) || Buffer.from(JSON.stringify(receipt)),
      });
      await page.locator("#check").click();
      const verdict = page.locator('[data-status="' + status + '"]');
      await verdict.waitFor({ timeout: 60000 });
      assert.equal(await verdict.getByRole("heading").innerText(), receiptCatalogues.en[status]);
      assert.deepEqual(
        await verdict.locator("strong").allTextContents(),
        revision === 1 ? ["1"] : [],
      );
      assert.deepEqual(
        await verdict.locator("code").allTextContents(),
        revision === 1 ? [tracker, root] : [root],
      );
      const checkpoint = verdict.locator("p").filter({ hasText: root });
      assert.match(await checkpoint.innerText(), /\b12 entries\b/);
    }
  } finally {
    await browser.close();
  }
}

if (import.meta.main) {
  const { witnessedPlatformFinal } = await import("./test_witnessed_platform.ts");
  const sample = witnessedPlatformFinal();
  await checkPlatformReceiptPage(
    { definition: sample.pin.toString("hex"), election: sample.code.toString("hex") },
    sample.tracker.toString("hex"),
    sample.record,
    "5fbe0dfe96cd6960785645160081053d16f57ce0958a857deaaad292213680b8",
  );
  console.log(
    "Offline Chromium counted revision 1 and rejected revision 2 at the same 12-entry checkpoint.",
  );
}
