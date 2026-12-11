// Frame three witnessed snapshots of one election without generating keys.
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { openingFixture } from "../tests/opening-fixture.ts";

const example = openingFixture();
const definitionPin = example.pin.toString("hex");
const electionCode = example.code.toString("hex");
mkdirSync("build", { recursive: true });
const folder = mkdtempSync("build/opening-");
const save = (file: string, bytes: string | Buffer) =>
  writeFileSync(join(folder, file), bytes, { flag: "wx" });
save("pins.json", JSON.stringify({ mode: "test", definitionPin, electionCode }, null, 2) + "\n");
save("1-before.svo", example.empty);
save("2-first-guardian.svo", example.partial);
save("3-quorum.svo", example.full);
save("4-missing-body.svo", example.missing);
console.log("Test snapshots and pins written to", folder);
console.log("Definition digest", definitionPin);
console.log("Election code", electionCode);
console.log("The fourth file is deliberately incomplete. The checker should refuse it.");
