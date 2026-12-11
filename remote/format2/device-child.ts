// Test only. Keep the signing capability and its lifetime inside this
// process. No input can request a different domain, reset or export a key.
import { generateTestKey, testPublicKey, type TestKey } from "./checkpoint.ts";
import { signComposite, signDeviceBallot } from "./composite.ts";
import { checkEnrollment, type EnrollmentScope } from "./enrollment-proof.ts";

interface Device {
  pair: TestKey;
  scope?: EnrollmentScope;
  handle?: Buffer;
  spend?: () => true;
}
interface Storage {
  readonly mode: "retainable" | "resume";
  retain(input: Buffer, pair: TestKey, scope: EnrollmentScope, handle: Buffer): Promise<() => true>;
  resume(input: Buffer): Promise<Required<Device>>;
}

function stop(): never {
  process.exit(1);
}

// The ephemeral entry point never imports storage. A different executable
// must supply the durable capability before the first request.
export function startDevice(storage?: Storage): void {
  if (!process.send || !process.connected) stop();
  process.on("disconnect", stop);
  process.on("error", stop);

  let sequence = 0;
  let busy = false;
  let device: Device | undefined;

  async function dispatch(op: string, bytes: Buffer): Promise<Buffer | null> {
    if (sequence === 1) {
      if (storage?.mode === "resume") {
        if (op !== "resume") stop();
        device = await storage.resume(bytes);
      } else {
        if (op !== "open" || bytes.length) stop();
        device = { pair: generateTestKey() };
      }
      return Buffer.from(testPublicKey(device.pair));
    }
    const current = device;
    if (!current) return null;
    if (op === "enroll" && !current.scope && bytes.length > 96 && bytes.length <= 96 + 8500) {
      const scope = {
        definition: bytes.toString("hex", 0, 32),
        roll: bytes.toString("hex", 32, 64),
        code: bytes.toString("hex", 64, 96),
      };
      const message = bytes.subarray(96);
      await checkEnrollment(scope, testPublicKey(current.pair), message);
      const signature = signComposite("row", "enrollment", message, current.pair);
      current.scope = scope;
      return signature;
    }
    if (!current.scope) return null;
    if (
      op === "bind" &&
      !current.handle &&
      bytes.length === 64 &&
      bytes.toString("hex", 0, 32) === current.scope.code
    ) {
      current.handle = bytes.subarray(32);
      return Buffer.alloc(0);
    }
    if (!current.handle) return null;
    if (op === "retain" && storage?.mode === "retainable" && !current.spend) {
      // A failed write can have committed. Never try another destination or
      // fall back to an unguarded signature after attempting retention.
      device = undefined;
      current.spend = await storage.retain(bytes, current.pair, current.scope, current.handle);
      device = current;
      return Buffer.alloc(0);
    }
    if (op !== "sign" || !bytes.length || bytes.length > 1048576) return null;
    const spend = current.spend;
    if (storage && !spend) return null;
    return signDeviceBallot(
      current.scope.code,
      current.handle,
      testPublicKey(current.pair),
      bytes,
      current.pair,
      spend
        ? () => {
            // A lost commit reply or failed signature leaves this child inert.
            device = undefined;
            return spend();
          }
        : undefined,
    );
  }

  process.on("message", (request: unknown) => {
    if (busy || !Array.isArray(request) || request.length !== 3 || request[0] !== ++sequence)
      stop();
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
}
if (import.meta.main) startDevice();
