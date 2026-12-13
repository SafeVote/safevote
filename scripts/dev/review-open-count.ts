// Open a completed public SVU1 in an account-bound, local organizer session.
import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { openTallyLimit } from "../../clients/typescript/open-tally-response.ts";
import { recentAccounts } from "../../remote/organizer/recent-accounts.ts";
import { startOrganizer } from "../../remote/organizer/server.ts";
import { validReference } from "../../remote/organizer/succession.ts";
import { readBoundedFile } from "../read-bounded-file.ts";
import { prepareOpenCount } from "./open-count.ts";

async function run(definition: string, election: string, file: string) {
  const archive = prepareOpenCount({ definition, election }, readBoundedFile(file, openTallyLimit));
  const accounts = recentAccounts(() => Math.floor(Date.now() / 1000));
  // The terminal enters raw mode without an output stream. The account code
  // stays off the screen and outside readline history.
  const input = createInterface({
    input: process.stdin,
    terminal: process.stdin.isTTY,
    historySize: 0,
  });
  const lines = input[Symbol.asyncIterator]();
  const stop = () => input.close();
  const signals = ["SIGINT", "SIGTERM", "SIGHUP"] as const;
  for (const signal of signals) process.on(signal, stop);
  input.on("SIGINT", stop);
  const directory = mkdtempSync(join(tmpdir(), "safevote-open-count-"));
  let reference: string | undefined;
  let origin: string | undefined;
  try {
    const admin = await startOrganizer(directory, {
      port: 0,
      secret: randomBytes(48).toString("base64url"),
      onReference: accounts.observe,
      openCount: (issuer: string, account: string) =>
        issuer === origin && account === reference && accounts.recent(account)
          ? archive
          : undefined,
    });
    try {
      origin = admin.origin;
      console.log("Open " + origin + "/register and sign in to get your account code.");
      console.log(
        "Paste the account code here and press Enter. Input stays hidden. Type quit to stop.",
      );
      for (;;) {
        const line = await lines.next();
        if (line.done || line.value === "quit") break;
        if (reference) continue;
        if (!validReference(line.value) || !accounts.recent(line.value)) {
          console.log("Get a current account code from the registration page and paste it here.");
          continue;
        }
        reference = line.value;
        console.log("Open " + origin + "/ in the same browser to review the completed count.");
        console.log("Type quit or press Ctrl-C to close the review.");
      }
    } finally {
      reference = undefined;
      const closed = new Promise<void>((resolve) => admin.server.close(() => resolve()));
      admin.server.closeAllConnections();
      await closed;
    }
  } finally {
    input.close();
    for (const signal of signals) process.off(signal, stop);
    rmSync(directory, { recursive: true, force: true });
  }
}

process.umask(0o077);
const [definition, election, file] = process.argv.slice(2);
if (
  process.argv.length !== 5 ||
  !definition ||
  !/^[0-9a-f]{64}$/.test(definition) ||
  !election ||
  !/^[0-9a-f]{64}$/.test(election) ||
  !file
) {
  console.error("Usage: node scripts/dev/review-open-count.ts PIN CODE FILE");
  process.exitCode = 1;
} else {
  try {
    await run(definition, election, file);
  } catch {
    console.error("Could not open the completed count. Check the pins, SVU1 file and local build.");
    process.exitCode = 1;
  }
}
