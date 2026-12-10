// The voter site without a browser: intents go in, and the states and the recorded calls of
// the ports are compared. Runs under Node with no build. docs/interfaces.md says what belongs here.
import { ballot } from "./voter/ballot.ts";
import { count } from "./voter/count.ts";
import { enroll } from "./voter/enroll.ts";
import { finding } from "./voter/finding.ts";
import { runCases } from "./voter/harness.ts";
import { history } from "./voter/history.ts";
import { key } from "./voter/key.ts";
import { real } from "./voter/real.ts";
import { receipt } from "./voter/receipt.ts";
import { sound } from "./voter/sound.ts";
import { walks } from "./voter/walk.ts";

await runCases("voter logic", [
  ...finding,
  ...key,
  ...ballot,
  ...receipt,
  ...count,
  ...enroll,
  ...history,
  ...sound,
  ...walks,
  ...real,
]);
