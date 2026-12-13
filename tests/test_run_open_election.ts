// Run the user-facing launcher against a fresh account and independently replay
// the organizer's download and the receipt written during the terminal vote.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { hash } from "node:crypto";
import { once } from "node:events";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { verifyOpenReceipt, verifyOpenTally } from "../clients/typescript/safevote.ts";
import { verifyOpenHead } from "../remote/format2/recording.ts";
import { openTallyStore } from "../remote/format2/store.ts";
import { receiptRequest } from "../ui/receipt/request.ts";
import { savedReceipt } from "../ui/receipt/saved.ts";
import { launchBrowser } from "./browser.ts";
import { item, parse } from "./helpers.ts";
import { openCountPrefix } from "./open-count-prefix.ts";
import { registerOrganizer } from "./organizer-registration.ts";
import { readCheckpoint, readNote } from "./reference/log.ts";

const cwd = await mkdtemp(join(tmpdir(), "safevote-run-open-election-"));
const executable = resolve(".lake/build/bin/safevote");
const browser = await launchBrowser(process.env["CHROMIUM"]);
const terminal = spawn(
  process.execPath,
  [resolve("scripts/dev/organizer-review.ts"), "--run-open-election", "--ephemeral"],
  {
    cwd,
    timeout: 300_000,
  },
);
const exited = once(terminal, "close");
const lines = createInterface({ input: terminal.stdout })[Symbol.asyncIterator]();
const seen: string[] = [];
let stderr = "";
terminal.stderr.setEncoding("utf8").on("data", (chunk: string) => {
  stderr += chunk;
});
async function line(pattern: RegExp, occurrence = 1): Promise<string> {
  for (;;) {
    const found = seen.filter((text) => pattern.test(text))[occurrence - 1];
    if (found !== undefined) return found;
    const result = await lines.next();
    assert(!result.done, `launcher exited before ${pattern.source}: ${stderr}`);
    seen.push(result.value);
  }
}
const enter = (text = "") => terminal.stdin.write(text + "\n");

try {
  const page = await browser.newPage({ locale: "en-US", viewport: { width: 375, height: 812 } });
  const start = await line(/http:\/\/localhost:\d+\/register/);
  const origin = start.match(/http:\/\/localhost:\d+/)?.[0];
  assert(origin);
  enter(await registerOrganizer(page, origin));
  await line(/Open or reload/);
  await page.goto(origin);
  const fitsPhone = () =>
    page.evaluate(() => innerWidth === 375 && document.documentElement.scrollWidth <= innerWidth);
  const title = "Harbor library vote";
  const question = "Should the library open on Saturdays?";
  await page.getByTestId("field.proposal.title").fill(title);
  await page.getByTestId("field.proposal.question").fill(question);
  await page.getByTestId("field.proposal.openTally").check();
  assert(await fitsPhone());
  await page.getByTestId("review.propose").click();
  const review = page.getByTestId("review.panel");
  await review.getByTestId("review.openTally").waitFor();
  const codes = await review.locator("dl code").allTextContents();
  assert.equal(codes.length, 3);
  const pins = { definition: item(codes, 0), election: item(codes, 2) };
  assert.equal(await line(/^Election definition  /), "Election definition  " + pins.definition);
  assert.equal(await line(/^Voter list +/), "Voter list           " + item(codes, 1));
  assert.equal(await line(/^Election code +/), "Election code        " + pins.election);
  await review.getByTestId("review.approve").click();
  await review.getByTestId("review.approved").waitFor();
  enter();
  const saveLine = "Public test history and pins saved in ";
  const saved = await line(/^Public test history and pins saved in /);
  const dir = resolve(cwd, saved.slice(saveLine.length));
  assert.deepEqual(parse(await readFile(join(dir, "pins.json"), "utf8")), {
    definition: pins.definition,
    roll: item(codes, 1),
    code: pins.election,
  });
  await line(/^Choose Yes, No, or Blank\.$/);
  enter("No");
  await line(/^Type sign to cast this ballot\.$/);
  enter("sign");
  const afterDownload =
    /^After confirming and downloading the count in the organizer dashboard, press Enter here\.$/;
  await line(afterDownload);
  const tracker = (await line(/^Ballot tracker: [0-9a-f]{64}$/)).slice("Ballot tracker: ".length);
  const digest = (await line(/^Prepared prefix SHA-256: [0-9a-f]{64}$/)).slice(
    "Prepared prefix SHA-256: ".length,
  );
  const receipt = savedReceipt(await readFile(join(dir, "receipt.json")));
  assert(receipt);
  assert.deepEqual(receipt, { pin: pins.definition, code: pins.election, tracker, revision: 1 });
  const scope = { ...pins, prefix: digest };
  const endpoint = origin + "/manage/open-count";
  let confirmations = 0;
  page.on("request", (request) => {
    if (request.url() === endpoint + "/finish" && request.method() === "POST") confirmations++;
  });
  // Enter and a dashboard review must both leave the signing request pending.
  enter();
  await line(afterDownload, 2);
  await page.reload();
  await page.getByTestId("open-count.review").click();
  assert.equal(
    await page.getByTestId("open-count.pending-definition").innerText(),
    pins.definition,
  );
  assert.equal(await page.getByTestId("open-count.pending-election").innerText(), pins.election);
  assert.equal(await page.getByTestId("open-count.pending-digest").innerText(), digest);
  assert(await fitsPhone());
  assert.deepEqual(parse(await (await page.request.get(endpoint)).text()), { pending: scope });
  assert.equal(confirmations, 0);
  assert.equal(await page.getByTestId("open-count.download").count(), 0);
  await assert.rejects(readFile(join(dir, "final.svu")), { code: "ENOENT" });
  const finished = page.waitForResponse(
    (r) => r.url() === endpoint + "/finish" && r.request().method() === "POST",
  );
  await page.getByTestId("open-count.confirm").click();
  const response = await finished;
  assert.equal(response.status(), 200);
  assert.deepEqual(response.request().postDataJSON(), scope);
  assert.equal(confirmations, 1);
  const panel = page.getByTestId("open-count.panel");
  await panel.waitFor();
  assert(await fitsPhone());
  assert.equal(await panel.getByTestId("open-count.counted").innerText(), "1");
  assert.deepEqual(await panel.getByTestId("open-count.column").allTextContents(), ["0", "1"]);
  const downloading = page.waitForEvent("download");
  await panel.getByTestId("open-count.download").click();
  const download = await downloading;
  assert.equal(download.suggestedFilename(), "record.svu");
  const file = await download.path();
  assert(file);
  const record = await readFile(file);
  assert.equal(await panel.getByTestId("open-count.digest").innerText(), hash("sha256", record));
  const prefix = openCountPrefix(record);
  assert.equal(hash("sha256", prefix.prefix), digest);
  const definition = Buffer.from(pins.definition, "hex"),
    election = Buffer.from(pins.election, "hex");
  assert.deepEqual(
    parse(
      Buffer.from(verifyOpenTally(executable, "test", definition, election, record)).toString(),
    ),
    {
      counted: 1,
      contests: [{ id: "city", totals: [0, 1], writeIns: [] }],
    },
  );
  const lookup = receiptRequest(record, receipt);
  assert(lookup.open);
  const head = readCheckpoint(readNote(prefix.note).text);
  assert.deepEqual(
    parse(
      Buffer.from(
        await verifyOpenReceipt(executable, "test", definition, election, lookup.input),
      ).toString(),
    ),
    {
      root: Buffer.from(head.root).toString("hex"),
      size: head.size,
      status: "counted",
      unchecked: [],
    },
  );
  enter();
  assert.equal((await exited)[0], 0, stderr);
  assert.deepEqual(await readFile(join(dir, "final.svu")), record);
  const history = await readFile(join(dir, "recorded.sva"));
  const recorded = await verifyOpenHead(pins, history);
  assert.equal(recorded.size, 8);
  const store = await openTallyStore(join(dir, "open-intake.sqlite"), pins);
  try {
    assert.deepEqual(await store.state(), { ...recorded, history, frozen: true });
  } finally {
    store.close();
  }
  console.log(
    "The organizer approved the fresh No ballot count at phone width. The download and saved receipt verified against the original election pins.",
  );
} finally {
  if (terminal.exitCode === null && terminal.signalCode === null) terminal.kill();
  await exited;
  await browser.close();
  await rm(cwd, { recursive: true, force: true });
}
