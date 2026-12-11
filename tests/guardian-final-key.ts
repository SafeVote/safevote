// Rehearsal child of one guardian. Only the public key and scoped signatures leave it.
import { createInterface } from "node:readline";
import { createTestSigner } from "../remote/format2/signing.ts";

const key = createTestSigner("record");
console.log(key.publicKey.toString("base64"));
for await (const line of createInterface({ input: process.stdin })) {
  const [scope, message] = line.split(" ");
  if (!scope || !message) throw Error("invalid test request");
  const signature = key.sign("ceremony-final", Buffer.from(message, "base64"), scope);
  console.log(signature.toString("base64"));
}
