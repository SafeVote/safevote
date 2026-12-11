// No server or build-time election input.
import { resolve } from "node:path";
import { buildOffline } from "../offline-build.ts";

process.chdir(resolve(import.meta.dirname, "../.."));
await buildOffline({
  page: "compare",
  module: "format2",
  required: ["verify_agreement_report", "verify_amended_agreement_report", "verify_review"],
  title: "Compare election records",
  fallback: "Enable JavaScript to compare records offline.",
});
