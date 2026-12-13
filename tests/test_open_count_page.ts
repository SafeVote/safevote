// Replay retained signed open counts through the account-scoped organizer dashboard.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { OpenCountScope } from "../remote/organizer/open-count-port.ts";
import { startOrganizer } from "../remote/organizer/server.ts";
import {
  createOpenCountJob,
  finalizeOpenCount,
  prepareOpenCount,
} from "../scripts/dev/open-count.ts";
import { chosenEngine, launchBrowser, type Page } from "./browser.ts";
import { fieldsOf, itemsOf, parse, textOf } from "./helpers.ts";
import { fixedOpenCountAuthorities, signOpenCountRow } from "./open-count-authorities.ts";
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

function postScope(page: Page, origin: string, scope: OpenCountScope) {
  return page.request.post(origin + "/manage/open-count/finish", {
    headers: { origin },
    data: scope,
  });
}

async function refused(response: ReturnType<typeof postScope>, status: number, error: string) {
  const reply = await response;
  assert.equal(reply.status(), status);
  assert.deepEqual(parse(await reply.text()), { error });
}

async function confirm(page: Page, origin: string, scope: OpenCountScope) {
  const sent = page.waitForResponse(
    (res) =>
      res.url() === origin + "/manage/open-count/finish" && res.request().method() === "POST",
  );
  await page.getByTestId("open-count.confirm").click();
  const reply = await sent;
  assert.deepEqual(parse(textOf(reply.request().postData())), scope);
  return reply;
}

async function finishThroughDashboard(
  directory: string,
  owner: Page,
  other: Page,
  replacement: Awaited<ReturnType<typeof load>>,
) {
  const { pins, original, canvass, witness } = fixedOpenCountAuthorities();
  const example = openCountPrefix(original);
  let signed = 0;
  let witnessed = 0;
  const job = await createOpenCountJob(pins, example.prefix, {
    count(statement) {
      signed++;
      return signOpenCountRow(pins, statement, canvass);
    },
    witness(checkpoint) {
      witnessed++;
      return witness(checkpoint);
    },
  });
  const alternate = openCountPrefix(replacement.record);
  const otherJob = await createOpenCountJob(
    replacement.pins,
    alternate.prefix,
    alternate.operators,
  );
  const scope = { ...pins, prefix: createHash("sha256").update(example.prefix).digest("hex") };
  assert.deepEqual(job.scope, scope);
  assert.notDeepEqual(otherJob.scope, scope);
  let assigned: string | undefined;
  let current = job;
  const app = await startOrganizer(directory, {
    port: 0,
    openCountJob: (issuer, ref) =>
      issuer === app.origin && ref === assigned ? current : undefined,
  });
  const { origin } = app;
  try {
    await refused(postScope(other, origin, scope), 401, "sign-in-required");
    const first = await registerOrganizer(other, origin);
    await refused(postScope(other, origin, scope), 403, "review-forbidden");
    assigned = first;
    // Age this real sign-in while it is the only session in this isolated account store.
    const accounts = new DatabaseSync(join(directory, "identity.sqlite"));
    try {
      const aged = accounts
        .prepare("UPDATE session SET createdAt = ?")
        .run(new Date(Date.now() - 1000_000).toISOString());
      assert.equal(aged.changes, 1);
    } finally {
      accounts.close();
    }
    await refused(postScope(other, origin, scope), 403, "fresh-sign-in-required");
    assigned = await registerOrganizer(owner, origin);
    assert.notEqual(assigned, first);
    const endpoint = origin + "/manage/open-count";
    assert.deepEqual(parse(await (await owner.request.get(endpoint)).text()), { pending: scope });
    await owner.goto(origin + "/");
    const review = owner.getByTestId("open-count.review");
    await review.click();
    assert.equal(
      await owner
        .getByTestId("open-count.pending")
        .getByRole("heading")
        .evaluate((el) => el === document.activeElement),
      true,
    );
    assert.equal(
      await owner.getByTestId("open-count.pending-definition").innerText(),
      scope.definition,
    );
    assert.equal(
      await owner.getByTestId("open-count.pending-election").innerText(),
      scope.election,
    );
    assert.equal(await owner.getByTestId("open-count.pending-digest").innerText(), scope.prefix);
    await owner.getByTestId("open-count.cancel").click();
    await review.click();
    current = otherJob;
    const stale = await confirm(owner, origin, scope);
    assert.equal(stale.status(), 409);
    assert.deepEqual(parse(await stale.text()), { error: "stale-review" });
    await owner.getByTestId("open-count.stale").waitFor();
    assert.equal(signed, 0);
    assert.equal(witnessed, 0);
    assert.equal(otherJob.archive, undefined);

    current = job;
    await owner.getByTestId("open-count.refresh").click();
    await review.click();
    const finished = await confirm(owner, origin, scope);
    assert.equal(finished.status(), 200);
    const result = await finished.text();
    await owner.getByTestId("open-count.panel").waitFor();
    const digest = textOf(fieldsOf(fieldsOf(parse(result))["report"])["digest"]);
    assert.match(digest, /^[a-f0-9]{64}$/);
    const file = endpoint + "/" + digest + ".svu";
    const response = await owner.request.get(file);
    assert.equal(response.status(), 200);
    const record = Buffer.from(await response.body());
    assert.notDeepEqual(record, original);
    const archive = prepareOpenCount(pins, record);
    assert.deepEqual(parse(result), { report: archive.report });
    const report = {
      counted: 2,
      contests: [{ id: "city", totals: [1, 0, 1], writeIns: [{ name: "A", votes: 1 }] }],
    };
    await checkArchive(owner, origin, { pins, record, digest, archive, report });
    const retry = await postScope(owner, origin, scope);
    assert.equal(retry.status(), 200);
    assert.equal(await retry.text(), result);
    assert.equal(signed, 1);
    assert.equal(witnessed, 1);
    assert.equal((await other.request.get(file)).status(), 404);
  } finally {
    await app.server[Symbol.asyncDispose]();
  }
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
      await finishThroughDashboard(
        join(directory, "operator"),
        await browser.newPage(),
        await browser.newPage(),
        replacement,
      );
      console.log(
        chosenEngine() +
          " verified both open counts, signed the reviewed write-in tally from the organizer dashboard and downloaded its verified record.",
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
