// One signed extension, the authenticated organizer dashboard and its downloaded record.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
import { startOrganizer } from "../remote/organizer/server.ts";
import { bindLifecycle } from "../remote/organizer/lifecycle.ts";
import type { ManageFormat2 } from "../remote/organizer/format2.ts";
import type { Outcome } from "../remote/format2/operator.ts";
import type { Pins, Head } from "../remote/format2/recording.ts";
import type { ElectionService } from "../remote/format2/service.ts";
import { en } from "../ui/i18n/locales/en/organizer.ts";
import { chosenEngine, launchBrowser } from "./browser.ts";
import { installRegistrationJSON, virtualPasskey } from "./virtual-passkey.ts";
import { decode } from "./reference/cbor.ts";
import { itemsOf, item, textOf } from "./helpers.ts";

interface Trial {
  directory: string;
  pins: Pins;
  head: Head;
  service: ElectionService;
  body: Buffer;
  credential: Buffer;
  definition: Buffer;
  trackers: Buffer[];
  finish(head: Head): Promise<Outcome>;
  finalRoot(tally: Buffer): string;
}

export async function finishScheduleOnPage(trial: Trial): Promise<Outcome> {
  assert.equal(trial.head.size, 10);
  assert.equal(trial.trackers.length, 2);
  let manage: ManageFormat2 | undefined;
  const app = await startOrganizer(trial.directory, {
    port: 0,
    format2: async (...args) => manage?.(...args),
  });
  try {
    const browser = await launchBrowser(process.env["CHROMIUM"]);
    try {
      const page = await browser.newPage({ locale: "en-US" });
      if (chosenEngine() === "webkit") await page.context().credentials.install();
      else await virtualPasskey(page);
      await page.goto(app.origin + "/register");
      if (
        chosenEngine() === "webkit" &&
        !(await page.evaluate(
          () =>
            typeof PublicKeyCredential !== "undefined" &&
            !!PublicKeyCredential.parseCreationOptionsFromJSON &&
            !!PublicKeyCredential.parseRequestOptionsFromJSON &&
            !!PublicKeyCredential.prototype.toJSON,
        ))
      )
        await installRegistrationJSON(page);
      await page.getByRole("button", { name: en["welcome.createAccount"], exact: true }).click();
      await page.getByRole("heading", { name: en["code.title"], exact: true }).waitFor();
      const operator = await page.locator("code").innerText();
      assert.match(operator, /^[A-Za-z0-9_-]{43}$/);

      // Read the English labels from the same definition the supervisor installed.
      const def = decode({ depth: 16, size: 1 << 20 }, trial.definition);
      assert(def.ok);
      const definition = def.value;
      function field(...path: number[]) {
        return textOf(path.reduce<unknown>((value, i) => item(itemsOf(value), i), definition));
      }
      let completed: Outcome | undefined;
      manage = await bindLifecycle({
        issuer: app.origin,
        pins: trial.pins,
        title: field(4, 1, 0, 1),
        question: field(8, 0, 2, 0, 1),
        head: trial.service.voter.head,
        registrar: {
          reference: randomBytes(32).toString("base64url"),
          body: trial.body,
          credential: trial.credential,
          replace: trial.service.registrar.replace,
        },
        operator: {
          reference: operator,
          async finish(head) {
            assert.deepEqual(head, { size: trial.head.size, root: trial.head.root });
            assert.equal(completed, undefined);
            completed = await trial.finish(head);
            return completed;
          },
        },
      });
      // A path-relative submit must keep the dashboard query out of its Referer.
      await page.goto(app.origin + "/?from=schedule-review");
      const panel = page.getByTestId("operation.panel");
      for (const step of ["review", "confirm"] as const) {
        await page.locator('[data-testid="operation.panel"][data-phase="' + step + '"]').waitFor();
        assert.equal(await panel.getByTestId("operation.root").innerText(), trial.head.root);
        assert.equal(
          await panel.getByTestId("operation.size").innerText(),
          String(trial.head.size),
        );
        assert(await panel.getByText(trial.pins.definition, { exact: true }).isVisible());
        assert(await panel.getByText(trial.pins.election, { exact: true }).isVisible());
        if (step === "review") await panel.getByTestId("operation.review").click();
      }
      const posted = page.waitForResponse(
        (response) =>
          response.url() === app.origin + "/manage/api/finish" &&
          response.request().method() === "POST",
        { timeout: 180000 },
      );
      await panel.getByTestId("operation.confirm").press("Enter");
      const reply = await posted;
      const request = reply.request();
      assert.equal(await request.headerValue("origin"), app.origin);
      const referrer = await request.headerValue("referer");
      assert(referrer === null || referrer === app.origin || referrer === app.origin + "/");
      if (reply.status() !== 200)
        assert.fail("Organizer finish returned " + reply.status() + " " + (await reply.text()));
      await page.locator('[data-testid="operation.panel"][data-phase="done"]').waitFor();
      for (const [id, value] of [
        ["operation.total", "2"],
        ["operation.column/1", "2"],
        ["operation.column/2", "0"],
      ] as const)
        assert.equal(await panel.getByTestId(id).innerText(), value);
      const pending = page.waitForEvent("download");
      await panel.getByTestId("operation.download").click();
      const download = await pending;
      assert.equal(download.suggestedFilename(), "record.svx");
      const path = await download.path();
      assert(path);
      const bytes = await readFile(path);
      assert(completed);
      assert.deepEqual(bytes, completed.tally);
      const root = trial.finalRoot(bytes);

      const offline = await browser.newPage({ offline: true, locale: "en-US" });
      await offline.goto(new URL("../build/web/remote/offline.html", import.meta.url).href);
      await offline.fill("#pin", trial.pins.definition);
      await offline.fill("#code", trial.pins.election);
      await offline.setInputFiles("#record", path);
      for (const tracker of trial.trackers) {
        const receipt = {
          pin: trial.pins.definition,
          code: trial.pins.election,
          tracker: tracker.toString("hex"),
          revision: 1,
        };
        await offline.setInputFiles("#receipt", {
          name: "receipt.json",
          mimeType: "application/json",
          buffer: Buffer.from(JSON.stringify(receipt)),
        });
        await offline.locator("#check").press("Enter");
        const verdict = offline.locator('[data-status="selected"]');
        await verdict.waitFor({ timeout: 60000 });
        assert.deepEqual(await verdict.locator("code").allTextContents(), [
          receipt.tracker,
          "city",
          root,
        ]);
        assert.equal(await verdict.locator("strong").innerText(), "1");
        assert.match(
          await verdict.locator("p").filter({ hasText: root }).innerText(),
          /\b13 entries\b/,
        );
      }
      console.log(
        chosenEngine() +
          " organizer finished at 10 entries, showed 2 counted [2,0] and downloaded the exact SVX1; both revision-one receipts selected city at the same 13-entry checkpoint.",
      );
      return completed;
    } finally {
      await browser.close();
    }
  } finally {
    await app.server[Symbol.asyncDispose]();
  }
}
