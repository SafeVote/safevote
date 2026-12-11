import { mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { buildOffline } from "../offline-build.ts";
export async function buildReceipt(): Promise<void> {
  mkdirSync("build/web/remote", { recursive: true });
  await buildOffline({
    page: "receipt",
    module: "format2",
    required: ["verify_receipt_lookup", "verify_amended_receipt"],
    title: "Check your receipt",
    fallback: "Enable JavaScript to check your receipt offline.",
  });
}
if (process.argv[1] === fileURLToPath(import.meta.url)) await buildReceipt();
