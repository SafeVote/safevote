// Give one recently authenticated local organizer access to the supplied count.
import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import type { OpenCountArchive, OpenCountJob } from "../../remote/organizer/open-count-port.ts";
import { recentAccounts } from "../../remote/organizer/recent-accounts.ts";
import { startOrganizer } from "../../remote/organizer/server.ts";
import { validReference } from "../../remote/organizer/succession.ts";

export async function runOpenCountReview(
  assignment: OpenCountJob | OpenCountArchive,
): Promise<void> {
  process.umask(0o077);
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
  const assigned = (issuer: string, account: string) =>
    issuer === origin && account === reference && accounts.recent(account);
  try {
    const admin = await startOrganizer(directory, {
      port: 0,
      secret: randomBytes(48).toString("base64url"),
      onReference: accounts.observe,
      ...("scope" in assignment
        ? {
            openCountJob: (issuer: string, account: string) =>
              assigned(issuer, account) ? assignment : undefined,
          }
        : {
            openCount: (issuer: string, account: string) =>
              assigned(issuer, account) ? assignment : undefined,
          }),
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
        const action =
          "scope" in assignment && !assignment.archive
            ? "review and confirm the pending count"
            : "review the completed count";
        console.log("Open " + origin + "/ in the same browser to " + action + ".");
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
