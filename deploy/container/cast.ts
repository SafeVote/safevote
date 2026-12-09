// Container-only helper for the local rehearsal. SYNTHETIC DATA ONLY.
//
// Casts one practice ballot the way a voter's browser does. It checks the
// election the service offers against the election code, seals the first
// choice of every contest, signs the ballot with a practice voter's key, sends
// it and verifies the signed receipt. It prints the receipt on one line, or
// {"state":"pending"} when the service has taken the ballot but nothing has
// retained it yet.
//
//   node deploy/container/cast.ts DIRECTORY ORIGIN [VOTER]
//
// DIRECTORY is the rehearsal directory `node remote/cli.ts init` wrote. The
// practice voter's key and passphrase are read from it, which only a rehearsal
// with co-located keys allows.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { B, W, read } from "../../remote/shared.ts";

const [directory, origin, voterText = "1"] = process.argv.slice(2);
const voter = Number(voterText);
if (!directory || !origin || !Number.isSafeInteger(voter) || voter < 1) {
  console.error("Usage: node deploy/container/cast.ts DIRECTORY ORIGIN [VOTER]");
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

const response = await fetch(origin + "/cast", {
  method: "POST",
  headers: { "content-type": "application/json", origin },
  body: JSON.stringify(packet),
});
const answer: unknown = await response.json();
if (response.status === 202) {
  console.log(JSON.stringify(answer));
} else {
  if (!response.ok) throw Error("The service refused the ballot: " + JSON.stringify(answer));
  // Throws unless the intake key signed a receipt for exactly this ballot.
  await B.receipt(election, answer, tracker);
  console.log(JSON.stringify(answer));
}
