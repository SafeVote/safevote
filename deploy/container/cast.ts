// Container-only helper for the local rehearsal. SYNTHETIC DATA ONLY.
//
// Casts one practice ballot the way a voter's browser does. It checks the
// election the service offers against the election code, seals the first
// choice of every contest, signs the ballot with a practice voter's key, sends
// it and verifies the signed receipt. It prints the receipt on one line.
//
// The hosted service answers {"state":"pending"} until its archive has
// retained the ballot, and {"error":"busy"} while it cannot take a request.
// With WAIT_SECONDS the helper sends the same ballot again each second, as a
// voter does with the page's retry button, and fails if no receipt arrives in
// that time. Without it the helper prints the pending answer and stops. Each
// answer is noted on standard error.
//
//   node deploy/container/cast.ts DIRECTORY ORIGIN [VOTER] [WAIT_SECONDS]
//
// DIRECTORY is the rehearsal directory `node remote/cli.ts init` wrote. The
// practice voter's key and passphrase are read from it, which only a rehearsal
// with co-located keys allows.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as pause } from "node:timers/promises";
import { B, W, read } from "../../remote/shared.ts";

const [directory, origin, voterText = "1", waitText = "0"] = process.argv.slice(2);
const voter = Number(voterText),
  wait = Number(waitText);
if (
  !directory ||
  !origin ||
  !Number.isSafeInteger(voter) ||
  voter < 1 ||
  !Number.isSafeInteger(wait) ||
  wait < 0
) {
  console.error("Usage: node deploy/container/cast.ts DIRECTORY ORIGIN [VOTER] [WAIT_SECONDS]");
  process.exit(2);
}

const isList = (value: unknown): value is unknown[] => Array.isArray(value);
const pin = readFileSync(join(directory, "public", "fingerprint.txt"), "utf8").trim();
const offered: unknown = await (await fetch(origin + "/election")).json();
const [provided, config] = isList(offered) ? offered : [];
if (provided !== pin) throw Error("election-pin-mismatch");
const election = await B.election(pin, config);

const credential = await B.unlock(
  read(join(directory, "voters", voter + ".json")),
  readFileSync(join(directory, "voters", voter + ".pass"), "utf8").trim(),
);
const draft = await B.prepare(
  election,
  credential.voter,
  1,
  election.contests.map(() => 0),
);
const packet = await B.authorize(election, credential, draft.body);
const tracker = W.hex(await B.tracker(election, packet[0]));

const address = origin + "/cast",
  request = {
    method: "POST",
    headers: { "content-type": "application/json", origin },
    body: JSON.stringify(packet),
  };
/** Sends the ballot. The same bytes every time, so a repeat can only return the same answer. */
async function send(): Promise<[status: number, answer: unknown]> {
  const response = await fetch(address, request);
  const answer: unknown = await response.json();
  const { status } = response;
  console.error("The service answered", status, status === 200 ? "with a receipt" : answer);
  // Pending and busy both mean that the same ballot may be sent again.
  if (status !== 200 && status !== 202 && status !== 503)
    throw Error("The service refused the ballot: " + status + " " + JSON.stringify(answer));
  return [status, answer];
}

const until = performance.now() + wait * 1000;
let [status, answer] = await send();
while (status !== 200 && performance.now() < until) {
  await pause(1000);
  [status, answer] = await send();
}
if (status === 200) {
  // Throws unless the intake key signed a receipt for exactly this ballot.
  await B.receipt(election, answer, tracker);
} else if (wait > 0 || status !== 202) {
  throw Error(
    "No receipt after " + wait + " seconds. The last answer was " + JSON.stringify(answer) + ".",
  );
}
console.log(JSON.stringify(answer));
