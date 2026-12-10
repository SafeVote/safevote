// Exercise the exact offline bundle the voter opens. Direct client tests alone
// cannot detect rerouting a failed Wasm operation through the reference engine.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { chosenEngine, launchBrowser } from "../tests/browser.ts";
import { fieldsOf, item, parse, recordRowsOf, receiptOf } from "../tests/helpers.ts";

const read = (name: string): string => readFileSync("examples/box-1/" + name, "utf8");
const fingerprint = read("fingerprint.txt").trim();
const record = read("record.ndjson");
const rows = recordRowsOf(record);
const recountOnly = process.env["SV_WASM_TEST"] === "recount";
function recountCase() {
  const ticket = read("counted.json").trim();
  const tally = item(rows, -1);
  assert(tally[0] === "tally" && tally[2][0] === "0");
  tally[2][0] = "2";
  const changed = rows.map((row) => JSON.stringify(row) + "\n").join("");
  const native = (text: string, status: number) => {
    const result = spawnSync(".lake/build/bin/safevote", ["recount-with-receipt", fingerprint], {
      input: ticket + "\n" + text,
      encoding: "utf8",
    });
    assert.equal(result.status, status, result.stderr);
    return fieldsOf(parse(result.stdout));
  };
  const expected = fieldsOf(native(record, 0)["result"]);
  assert.equal(expected["receipt"], "counted");
  assert.equal(native(changed, 1)["error"], "wrong-total");
  return { ticket: receiptOf(parse(ticket)), changed, expected };
}
const fixture = recountOnly ? recountCase() : undefined;
const header = item(rows, 0);
const key = item(rows, 1);
assert(header[0] === "sv-box-1" && key[0] === "key");
const browser = await launchBrowser(process.env["CHROMIUM"]);
try {
  // Load only the scripts available before the Wasm adapter. Even if the
  // adapter is missing, the host must not expose a classic ballot engine.
  if (!recountOnly) {
    const host = await browser.newPage();
    await host.context().setOffline(true);
    for (const name of ["ui/web/example", "ui/web/verifier", "remote/protocol", "remote/vault"])
      await host.addScriptTag({ path: "build/web/" + name + ".js" });
    assert.equal(
      await host.evaluate(
        () =>
          typeof SafeVoteBox === "undefined" &&
          typeof SafeVotePlatform.register === "function" &&
          typeof SafeVoteVault.unlock === "function" &&
          !["prepare", "checkBody", "challengeDraft"].some((method) => method in SafeVotePlatform),
      ),
      true,
    );
    await host.close();
  }
  const page = await browser.newPage();
  await page.context().setOffline(true);
  let network = 0;
  let workers = 0;
  let messages = 0;
  page.on("request", (r) => {
    if (!/^(file|blob):/.test(r.url())) network++;
  });
  page.on("worker", () => workers++);
  await page.goto(pathToFileURL("build/web/remote/offline.html").href);
  // Count unexpected diagnostics without copying their contents into CI logs.
  page.on("console", () => messages++);
  page.on("pageerror", () => messages++);
  const result = await page.evaluate(
    async ({ cfg, pin, voter, evidence }) => {
      const box = globalThis.SafeVoteBox;
      const e = await box.election(pin, cfg);
      cfg[1] = "00"; // A caller cannot change the configuration after checking its pin.
      const marks = [1, 2];
      const prepare = () => box.prepare(e, voter, 2, marks);
      let refusal = 0;
      const reject = async (action: Promise<unknown>, code: string): Promise<void> => {
        const index = ++refusal;
        const matched = await action.then(
          () => false,
          (err: unknown) => err instanceof Error && err.message === code,
        );
        if (!matched) throw Error("expected " + code + " at refusal " + index);
      };

      const original = globalThis.Worker;
      const disabled = new Proxy(original, {
        construct() {
          throw Error("worker-disabled");
        },
      });
      if (evidence) {
        const count = globalThis.SafeVoteCount;
        const verify = (text: string) => count.recount(pin, count.lines([text]), evidence.ticket);
        try {
          globalThis.Worker = disabled;
          // The valid record would succeed if the adapter silently retried in TypeScript.
          await reject(verify(evidence.record), "worker-disabled");
          const draft = await prepare();
          if ((await box.checkBody(e, draft.body)).length !== e.width)
            throw Error("wrong ciphertext count");
          await box.challengeDraft(e, draft, marks);
        } finally {
          globalThis.Worker = original;
        }
        const counted = await verify(evidence.record);
        await reject(verify(evidence.changed), "wrong-total");
        return counted;
      }

      const draft = await prepare();
      const verify = () => box.checkBody(e, draft.body);
      const challenge = () => box.challengeDraft(e, draft, marks);
      // A repeated in-range scalar must fail before any draft reaches a worker.
      const descriptor = Object.getOwnPropertyDescriptor(crypto, "getRandomValues");
      let requests = 0;
      try {
        Object.defineProperty(crypto, "getRandomValues", {
          configurable: true,
          value: (bytes: Uint8Array) => {
            if (++requests > 2) throw Error("entropy retry");
            return bytes.fill(1);
          },
        });
        await reject(prepare(), "invalid-randomness");
        if (requests !== 2) throw Error("unexpected random draw count");
      } finally {
        if (descriptor) Object.defineProperty(crypto, "getRandomValues", descriptor);
        else Reflect.deleteProperty(crypto, "getRandomValues");
      }

      // Use a valid draft here so a fallback would succeed.
      try {
        globalThis.Worker = disabled;
        await reject(prepare(), "worker-disabled");
        await reject(verify(), "worker-disabled");
        await reject(challenge(), "worker-disabled");
      } finally {
        globalThis.Worker = original;
      }
      if ((await verify()).length !== e.width) throw Error("wrong ciphertext count");
      if ((await challenge()) !== undefined) throw Error("challenge exposed a payload");
      await reject(box.challengeDraft(e, draft, [0, 2]), "opening-mismatch");
      const copied = structuredClone(draft);
      const row = copied.openings[0];
      if (!row || row[1] === undefined) throw Error("missing opening");
      row[0] = row[1];
      await reject(box.challengeDraft(e, copied, marks), "opening-mismatch");
      const revised = structuredClone(draft);
      revised.body[1] = "1";
      await reject(box.challengeDraft(e, revised, marks), "invalid-selection-proof");
      const forged = structuredClone(draft);
      const contest = forged.body[2][0];
      if (!contest) throw Error("missing contest");
      contest[1][0] = "0".repeat(64);
      await reject(box.checkBody(e, forged.body), "invalid-contest-proof");
      await reject(box.challengeDraft(e, forged, marks), "invalid-contest-proof");
      await reject(box.challengeDraft({ ...e }, draft, marks), "invalid-election");

      // Mutate after dispatch, before the worker returns. Both the pending
      // result and any later requests using the stale context must fail.
      const pending = reject(challenge(), "verifier-failure");
      e.pin = "0".repeat(64);
      await reject(verify(), "invalid-election");
      await reject(challenge(), "invalid-election");
      await pending;
      return undefined;
    },
    {
      cfg: header[1],
      pin: fingerprint,
      voter: key[1],
      evidence: fixture && { ticket: fixture.ticket, record, changed: fixture.changed },
    },
  );
  assert.equal(network, 0);
  assert.equal(messages, 0);
  assert.equal(workers, recountOnly ? 2 : 9);
  if (fixture) assert.deepEqual(result, fixture.expected);
  console.log(
    recountOnly
      ? "Offline classic ballots and Lean recounts match the expected worker boundary in"
      : "Bundled offline voter rejects altered drafts and unavailable Wasm in",
    chosenEngine(),
  );
} finally {
  await browser.close();
}
