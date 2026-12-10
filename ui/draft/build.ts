// Only the public test account and its witnessed history are embedded.
// No preselected marks, fixed seed, signing key or signing response.
import { resolve } from "node:path";
import { draftFixture } from "../../tests/draft-fixture.ts";
import { buildOffline } from "../offline-build.ts";

process.chdir(resolve(import.meta.dirname, "../.."));
const fixture = draftFixture();
const constants: Record<string, string> = {};
for (const name of ["pin", "code", "handle", "credential", "evidence"] as const) {
  constants["SAMPLE_" + name.toUpperCase()] = JSON.stringify(fixture[name].toString("base64"));
}
await buildOffline({
  page: "draft",
  module: "draft",
  required: ["draft_present", "draft_select", "draft_cancel"],
  title: "Practice ballot",
  fallback: "Enable JavaScript to practice reviewing a ballot offline.",
  constants,
});
