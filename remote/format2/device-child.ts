// Test only. Keep the signing capability and its lifetime inside this
// process. No input can request a different domain, reset or export a key.
import { checkEnrollment } from "./enrollment-proof.ts";
import { createTestSigner } from "./signing.ts";

function stop(): never {
  process.exit(1);
}
if (!process.send || !process.connected) stop();
process.on("disconnect", stop);
process.on("error", stop);

const key = createTestSigner("row");
let sequence = 0;
let busy = false;
let enrolled = false;
let election: string | undefined;

async function dispatch(op: string, bytes: Buffer): Promise<Buffer | null> {
  if (sequence === 1) {
    if (op !== "open" || bytes.length) stop();
    return key.publicKey;
  }
  if (op === "enroll" && !enrolled && bytes.length <= 8300) {
    await checkEnrollment(key.publicKey, bytes);
    const signature = key.sign("enrollment", bytes);
    enrolled = true;
    return signature;
  }
  if (op === "bind" && enrolled && !election && bytes.length === 32) {
    election = bytes.toString("hex");
    return Buffer.alloc(0);
  }
  if (op === "sign" && election && bytes.length <= 1048576)
    return key.sign("ballot-header", bytes, election);
  return null;
}

process.on("message", (request: unknown) => {
  if (busy || !Array.isArray(request) || request.length !== 3 || request[0] !== ++sequence) stop();
  const op: unknown = request[1];
  const bytes: unknown = request[2];
  if (typeof op !== "string" || !Buffer.isBuffer(bytes) || !process.send) stop();
  busy = true;
  // Failures are opaque. In particular, never forward native errors, input
  // bytes or internal stack traces across IPC.
  void dispatch(op, bytes)
    .catch(() => null)
    .then((reply) => {
      if (!process.send || !process.connected) stop();
      busy = false;
      return process.send([sequence, reply], (error) => {
        if (error) stop();
      });
    })
    .catch(stop);
});
