// Serve one public observer bundle to a previously paired terminal. The caller
// cannot select a different history, send a ballot, or request an approval.
import { observerLimit } from "../../clients/typescript/observer-input.ts";
import { readRequestFile } from "./file-signer.ts";
import { readHolderIdentity } from "./holder-identity.ts";
import { serveObserver } from "./observer-delivery.ts";

async function run(folder: string, path: string) {
  const controller = new AbortController();
  const stop = () => controller.abort();
  process.once("SIGTERM", stop);
  process.once("SIGINT", stop);
  process.once("SIGHUP", stop);
  try {
    const report = await readRequestFile(path, observerLimit);
    const identity = await readHolderIdentity(folder);
    const server = await serveObserver(identity, report, controller.signal).finally(() => {
      identity.key.fill(0);
    });
    try {
      console.log("Custodian port " + server.port);
      await server.serve();
    } finally {
      server.close();
    }
  } finally {
    process.off("SIGTERM", stop);
    process.off("SIGINT", stop);
    process.off("SIGHUP", stop);
  }
}
const [folder, path, ...extra] = process.argv.slice(2);
if (!folder || !path || extra.length) {
  console.error("Usage: node scripts/dev/observer-custodian.ts IDENTITY_FOLDER OBSERVER.svj");
  process.exitCode = 2;
} else {
  try {
    await run(folder, path);
  } catch {
    console.error("Observer delivery stopped. Check the bundle and both channel identities.");
    process.exitCode = 1;
  }
}
