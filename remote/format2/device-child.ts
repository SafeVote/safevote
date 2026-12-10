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
let approvedCode: string | undefined;
let binding: { code: string; handle: Buffer } | undefined;

async function dispatch(op: string, bytes: Buffer): Promise<Buffer | null> {
  if (sequence === 1) {
    if (op !== "open" || bytes.length) stop();
    return key.publicKey;
  }
  if (op === "enroll" && !approvedCode && bytes.length > 96 && bytes.length <= 96 + 8500) {
    const scope = {
      definition: bytes.toString("hex", 0, 32),
      roll: bytes.toString("hex", 32, 64),
      code: bytes.toString("hex", 64, 96),
    };
    const message = bytes.subarray(96);
    await checkEnrollment(scope, key.publicKey, message);
    const signature = key.sign("enrollment", message);
    approvedCode = scope.code;
    return signature;
  }
  if (
    op === "bind" &&
    approvedCode &&
    !binding &&
    bytes.length === 64 &&
    bytes.toString("hex", 0, 32) === approvedCode
  ) {
    binding = { code: approvedCode, handle: bytes.subarray(32) };
    return Buffer.alloc(0);
  }
  if (op === "sign" && binding && bytes.length > 0 && bytes.length <= 1048576)
    return key.signBallot(binding.code, binding.handle, bytes);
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
