// Display the voting rules from two signed elections on the hosted voter page.
// One allows a closing extension; the other declares a platform ballot credential.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { hash } from "node:crypto";
import { checkSchedule, schedulePayload, verifyHead } from "../remote/format2/recording.ts";
import { startVoterServer } from "../remote/format2/voter-server.ts";
import { privateAssignment } from "../scripts/dev/assignment.ts";
import { voterAssets } from "../scripts/dev/voter-assets.ts";
import { checkPage } from "./accessibility.ts";
import { amendedFixture } from "./amended-fixture.ts";
import { chosenEngine, launchBrowser } from "./browser.ts";
import { parseDefinitionLines } from "./definition-fixture.ts";
import { item } from "./helpers.ts";
import { decode } from "./reference/cbor.ts";
import { checkMixedCredentialPage } from "./mixed-hybrid-page.ts";

const fields = parseDefinitionLines(
  execFileSync(process.execPath, ["tests/generate-views.ts", "--schedule-example", "install"], {
    encoding: "utf8",
    maxBuffer: 8 << 20,
  }),
);
const { pin, election, prefixes, view } = amendedFixture(fields);
const pins = { definition: pin, election };
const [leaf, credential] = item(view.leaves, 1);
const decoded = decode({ depth: 16, size: 1 << 20 }, leaf);
assert(decoded.ok && Array.isArray(decoded.value) && decoded.value[0] instanceof Uint8Array);
const before = item(prefixes, 0),
  after = item(prefixes, 1);
const original = { ...(await verifyHead(pins, before)), history: before };
const [body, definition] = item(view.rules.changes, 0);
const approved = await checkSchedule(
  pins,
  before,
  schedulePayload(body),
  definition,
  item(fields, 44),
);
assert.equal(approved.position, original.size);
assert.deepEqual([approved.opens, approved.oldCloses, approved.closes], [100, 200, 250]);
assert(approved.history.equals(after));
const amended = { size: approved.position + 1, root: approved.root, history: approved.history };
const assignment = privateAssignment(pins, Buffer.from(decoded.value[0]), {
  history: before,
  credential,
});
let current = original;
let casts = 0;
const site = await startVoterServer({
  pins,
  assets: voterAssets(),
  voter: {
    head: async () => current,
    cast: async () => {
      casts++;
      throw Error("unexpected-cast");
    },
  },
});
try {
  const browser = await launchBrowser(process.env["CHROMIUM"]);
  try {
    await checkMixedCredentialPage(browser);
    const page = await browser.newPage({ locale: "en-US", timezoneId: "America/Los_Angeles" });
    page.setDefaultTimeout(60000);
    let downloads = 0;
    page.on("download", () => downloads++);
    const phase = (name: string) => page.locator('main[data-phase="' + name + '"]').waitFor();
    const control = (id: string) => page.getByTestId(id);
    assert((await page.goto(site.origin))?.ok());
    await control("assignment-code").fill(hash("sha256", assignment));
    await control("assignment").setInputFiles({
      name: "assignment.json",
      mimeType: "application/json",
      buffer: assignment,
    });
    await phase("choose");
    assert.equal(await control("amendments").count(), 0);
    assert.match(await page.getByText(/Voting opens at/).innerText(), /12:03:20\s*AM UTC/i);
    await control("yes").check();
    await control("review").click();
    await phase("review");
    current = amended;
    await control("prepare").click();
    await phase("sealed");
    assert.equal(await control("request").count(), 0);
    await control("proceed").click();
    await control("amendments").waitFor();
    await phase("choose");
    const notices = control("amendments");
    assert.match(
      await notices.innerText(),
      /Previous voting deadline: January 1, 1970.*12:03:20\s*AM UTC\. Revised deadline: January 1, 1970.*12:04:10\s*AM UTC\./i,
    );
    assert.match(await page.getByText(/Voting opens at/).innerText(), /12:04:10\s*AM UTC/i);
    assert(await control("review").isDisabled());
    assert(!(await control("yes").isChecked()));
    assert.equal(await control("request").count(), 0);
    await page.locator("#language-es").click();
    assert.match(
      await notices.innerText(),
      /Cierre anterior de la votación: 1 de enero de 1970.*0:03:20 UTC\. Nuevo cierre: 1 de enero de 1970.*0:04:10 UTC\./i,
    );
    assert.match(await page.getByText(/La votación comienza/).innerText(), /0:04:10 UTC/i);
    await checkPage(page, "revised signed voting hours");
    // The voter must make a new choice on the revised record before the
    // browser offers the statement to be taken to their signing device.
    await control("no").check();
    await control("review").click();
    await control("prepare").click();
    await control("proceed").click();
    await phase("sign");
    assert(await control("request").isVisible());
    assert.equal(downloads, 0);
    assert.equal(casts, 0);
    console.log(
      chosenEngine() +
        " displayed original and revised signed deadlines before signing in English and Spanish.",
    );
  } finally {
    await browser.close();
  }
} finally {
  await site.close();
}
