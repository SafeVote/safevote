// Run once per local rehearsal, in a separate reviewer terminal. Pin the printed
// public key at setup, keep this process open, then approve the checkpoint ID
// observed through the reviewer's independent channel. The key dies on exit.
import { generateKeyPairSync, sign } from "node:crypto";
import { createInterface } from "node:readline";
import { restartStatement } from "../../remote/format2/restart-approval.ts";

async function main() {
  if (process.argv.length !== 2) {
    process.stderr.write("Usage: node scripts/dev/approve-restart.ts\n");
    process.exitCode = 2;
    return;
  }
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  const { x } = publicKey.export({ format: "jwk" });
  if (!x) throw Error("restart.key");
  const input = createInterface({ input: process.stdin, terminal: false, historySize: 0 });
  const lines = input[Symbol.asyncIterator]();
  try {
    console.log("Restart reviewer key " + Buffer.from(x, "base64url").toString("hex"));
    console.log("Restart request");
    const request = await lines.next();
    if (request.done || !/^[0-9a-f]{64}$/.test(request.value)) {
      process.stderr.write("Invalid restart request.\n");
      process.exitCode = 1;
      return;
    }
    console.log("Restart request " + request.value);
    console.log("Type approve to authorize one restart");
    const answer = await lines.next();
    if (answer.done || answer.value !== "approve") {
      process.stderr.write("Restart declined.\n");
      process.exitCode = 1;
      return;
    }
    const statement = restartStatement(Buffer.from(request.value, "hex"));
    console.log("Restart approval " + sign(null, statement, privateKey).toString("hex"));
  } finally {
    input.close();
  }
}
try {
  await main();
} catch {
  process.stderr.write("Restart approval unavailable.\n");
  process.exitCode = 1;
}
