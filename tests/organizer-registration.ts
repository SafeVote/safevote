import assert from "node:assert/strict";
import { en } from "../ui/i18n/locales/en/organizer.ts";
import { chosenEngine, type Page } from "./browser.ts";
import { installRegistrationJSON, virtualPasskey } from "./virtual-passkey.ts";

export async function registerOrganizer(page: Page, origin: string): Promise<string> {
  if (chosenEngine() === "webkit") await page.context().credentials.install();
  else await virtualPasskey(page);
  await page.goto(origin + "/register");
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
  const reference = await page.locator("code").innerText();
  assert.match(reference, /^[A-Za-z0-9_-]{43}$/);
  return reference;
}
