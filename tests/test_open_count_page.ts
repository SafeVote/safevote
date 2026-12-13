// Replay retained signed open counts through the account-scoped organizer dashboard.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { startOrganizer } from "../remote/organizer/server.ts";
import { finalizeOpenCount, prepareOpenCount } from "../scripts/dev/open-count.ts";
import { chosenEngine, launchBrowser, type Page } from "./browser.ts";
import { fieldsOf, itemsOf, parse, textOf } from "./helpers.ts";
import { registerOrganizer } from "./organizer-registration.ts";
import { openCountPrefix } from "./open-count-prefix.ts";

const manifest = fieldsOf(
  parse(await readFile("tests/fixtures/wire-open-counts/manifest.json", "utf8")),
);
const cases = itemsOf(manifest["cases"]).map(fieldsOf);
async function load(name: string) {
  const entry = cases.find((value) => value["name"] === name);
  assert(entry, name);
  const pins = {
    definition: textOf(entry["definitionPin"]),
    election: textOf(entry["electionCode"]),
  };
  const record = await readFile(textOf(entry["packet"]));
  const digest = textOf(entry["sha256"]);
  assert.equal(createHash("sha256").update(record).digest("hex"), digest);
  const archive = prepareOpenCount(pins, record);
  return { pins, record, digest, archive, report: fieldsOf(entry["report"]) };
}

async function dashboard(page: Page, origin: string) {
  const endpoint = origin + "/manage/open-count";
  const response = page.waitForResponse(
    (r) => r.url() === endpoint && r.request().method() === "GET",
  );
  if (page.url() === origin + "/") await page.reload();
  else await page.goto(origin + "/");
  const reply = await response;
  assert.equal(reply.status(), 200);
  return fieldsOf(parse(await reply.text()))["report"];
}

async function checkArchive(page: Page, origin: string, fixture: Awaited<ReturnType<typeof load>>) {
  assert.deepEqual(await dashboard(page, origin), {
    ...fixture.pins,
    digest: fixture.digest,
    ...fixture.report,
  });
  const panel = page.getByTestId("open-count.panel");
  await panel.waitFor();
  assert.equal(
    await panel.getByTestId("open-count.definition").innerText(),
    fixture.pins.definition,
  );
  assert.equal(await panel.getByTestId("open-count.election").innerText(), fixture.pins.election);
  assert.equal(await panel.getByTestId("open-count.digest").innerText(), fixture.digest);
  assert.equal(
    await panel.getByTestId("open-count.counted").innerText(),
    String(fixture.report["counted"]),
  );
  const contests = itemsOf(fixture.report["contests"]).map(fieldsOf);
  const sections = panel.getByTestId("open-count.contest");
  assert.equal(await sections.count(), contests.length);
  for (const [i, contest] of contests.entries()) {
    const section = sections.nth(i);
    assert.equal(await section.getByTestId("open-count.id").innerText(), contest["id"]);
    assert.deepEqual(
      await section.getByTestId("open-count.column").allTextContents(),
      itemsOf(contest["totals"]).map(String),
    );
    const writes = itemsOf(contest["writeIns"]).map(fieldsOf);
    const rows = section.getByTestId("open-count.write-in");
    assert.equal(await rows.count(), writes.length);
    for (const [j, write] of writes.entries()) {
      assert.equal(await rows.nth(j).getByTestId("open-count.name").innerText(), write["name"]);
      assert.equal(
        await rows.nth(j).getByTestId("open-count.votes").innerText(),
        String(write["votes"]),
      );
    }
  }
  const link = panel.getByTestId("open-count.download");
  assert.equal(await link.getAttribute("href"), "/manage/open-count/" + fixture.digest + ".svu");
  const downloading = page.waitForEvent("download");
  await link.click();
  const download = await downloading;
  assert.equal(download.suggestedFilename(), "record.svu");
  const path = await download.path();
  assert(path);
  assert.deepEqual(await readFile(path), fixture.record);
}

const replacement = await load("replacement");
const writeIn = await load("write-in");
const directory = await mkdtemp(join(tmpdir(), "sv-open-count-page-"));
try {
  let assigned: { issuer: string; reference: string } | undefined;
  let available: typeof replacement.archive | undefined = replacement.archive;
  const app = await startOrganizer(directory, {
    port: 0,
    openCount: (site, reference) =>
      assigned && site === assigned.issuer && reference === assigned.reference
        ? available
        : undefined,
  });
  try {
    const browser = await launchBrowser(process.env["CHROMIUM"]);
    try {
      const owner = await browser.newPage({ locale: "en-US" });
      const unassigned = await browser.newPage({ locale: "en-US" });
      const endpoint = app.origin + "/manage/open-count";
      const originalFile = endpoint + "/" + replacement.digest + ".svu";
      const currentFile = endpoint + "/" + writeIn.digest + ".svu";
      for (const url of [endpoint, originalFile]) {
        assert.equal((await owner.request.get(url)).status(), 401);
      }
      const operator = await registerOrganizer(owner, app.origin);
      assigned = { issuer: app.origin, reference: operator };
      assert.notEqual(await registerOrganizer(unassigned, app.origin), operator);
      assert.equal(await dashboard(unassigned, app.origin), null);
      assert.equal(await unassigned.getByTestId("open-count.panel").count(), 0);
      assert.equal((await unassigned.request.get(originalFile)).status(), 404);
      await checkArchive(owner, app.origin, replacement);
      available = writeIn.archive;
      assert.equal((await owner.request.get(originalFile)).status(), 404);
      await checkArchive(owner, app.origin, writeIn);
      available = undefined;
      assert.equal(await dashboard(owner, app.origin), null);
      assert.equal(await owner.getByTestId("open-count.panel").count(), 0);
      assert.equal((await owner.request.get(currentFile)).status(), 404);

      const example = openCountPrefix(writeIn.record);
      const suppliedPins = { ...writeIn.pins };
      let signed = 0;
      let witnessed = 0;
      available = await finalizeOpenCount(suppliedPins, example.prefix, {
        count(statement) {
          assert.equal(witnessed, 0);
          signed++;
          suppliedPins.election = "ff".repeat(32);
          return example.operators.count(statement);
        },
        witness(checkpoint) {
          assert.equal(signed, example.rows.length);
          witnessed++;
          return example.operators.witness(checkpoint);
        },
      });
      assert.equal(signed, 1);
      assert.equal(witnessed, 1);
      assert.deepEqual(available.file(), writeIn.record);
      await checkArchive(owner, app.origin, writeIn);
      assert.equal((await unassigned.request.get(currentFile)).status(), 404);
      console.log(
        chosenEngine() +
          " verified both open counts, finalized the write-in count from its witnessed inputs and downloaded the exact signed record.",
      );
    } finally {
      await browser.close();
    }
  } finally {
    await app.server[Symbol.asyncDispose]();
  }
} finally {
  await rm(directory, { recursive: true, force: true });
}
