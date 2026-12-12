// Only public test accounts and their witnessed histories are embedded.
// No preselected marks, fixed seed, signing key or signing response.
import { resolve } from "node:path";
import { amendmentPractice, draftFixture, reissuePractice } from "../../tests/draft-fixture.ts";
import { buildOffline } from "../offline-build.ts";

process.chdir(resolve(import.meta.dirname, "../.."));
const fixture = draftFixture();
const constants: Record<string, string> = {};
for (const name of ["pin", "code", "handle", "credential", "evidence"] as const) {
  constants["SAMPLE_" + name.toUpperCase()] = JSON.stringify(fixture[name].toString("base64"));
}
for (const [name, data] of Object.entries(amendmentPractice())) {
  constants["AMEND_" + name.toUpperCase()] = JSON.stringify(data.toString("base64"));
}
for (const [name, data] of Object.entries(reissuePractice())) {
  constants["KEY_" + name.toUpperCase()] = JSON.stringify(data.toString("base64"));
}
await buildOffline({
  page: "draft",
  module: "draft",
  required: [
    "draft_present",
    "draft_refresh",
    "draft_reissue",
    "draft_select",
    "draft_challenge",
    "draft_cancel",
  ],
  title: "Practice ballot",
  fallback: "Enable JavaScript to practice reviewing a ballot offline.",
  constants,
});
