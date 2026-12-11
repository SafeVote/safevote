// Test-only rehearsal device. Each key has its own child and a single
// ordered IPC channel. The caller receives public bytes and signatures only.
// Retention is opt-in and assumes a trusted host and separate unlock storage.
import { fork } from "node:child_process";
import type { EnrollmentScope } from "./enrollment-proof.ts";

export interface TestDevice {
  readonly publicKey: Buffer;
  enroll(scope: EnrollmentScope, message: Uint8Array): Promise<Buffer>;
  bind(electionCode: string, handle: Uint8Array): Promise<void>;
  sign(message: Uint8Array): Promise<Buffer>;
  close(): Promise<void>;
}

export interface RetainableTestDevice extends TestDevice {
  retain(
    folder: string,
    unlockFolder: string,
    assignment: string,
    checkpointFolder?: string,
  ): Promise<void>;
}

// A fixed digest followed by two or three bounded UTF-8 paths separated by NUL.
// The paths never go on argv. Both storage operations run inside the child.
const locationLimit = 32 + 3 * 4096 + 2;
function location(
  folder: string,
  unlockFolder: string,
  assignment: string,
  checkpointFolder?: string,
) {
  if (typeof assignment !== "string" || !/^[a-f0-9]{64}$/.test(assignment))
    throw Error("device-refused");
  const paths = [folder, unlockFolder];
  if (checkpointFolder !== undefined) paths.push(checkpointFolder);
  for (const path of paths) {
    if (
      typeof path !== "string" ||
      !path.length ||
      path.length > 4096 ||
      path.includes("\0") ||
      Buffer.byteLength(path) > 4096 ||
      Buffer.from(path).toString() !== path
    )
      throw Error("device-refused");
  }
  return Buffer.concat([Buffer.from(assignment, "hex"), Buffer.from(paths.join("\0"))]);
}

// Enrollment IPC carries three fixed 32-byte pins followed by the exact
// message. Only the child can authorize the transition to ballot signing.
const limits = {
  open: 0,
  resume: locationLimit,
  enroll: 96 + 8500,
  bind: 64,
  retain: locationLimit,
  sign: 1048576,
};
const replyLengths = { open: 2049, resume: 2049, enroll: 3405, bind: 0, retain: 0, sign: 3405 };
type Op = keyof typeof limits;
function refusal(op: Op) {
  return Error(op === "sign" ? "Invalid test signing input" : "device-refused");
}
interface Pending {
  op: Op;
  length: number;
  timer: NodeJS.Timeout;
  resolve: (reply: Buffer) => void;
  reject: (reason: Error) => void;
}

async function connect(mode: "ephemeral" | "retainable" | "resume", resume?: Buffer) {
  const child = fork(
    mode === "ephemeral"
      ? new URL("./device-child.ts", import.meta.url)
      : new URL("./device-retained-child.ts", import.meta.url),
    mode === "ephemeral" ? [] : ["--" + mode],
    {
      stdio: ["ignore", "ignore", "ignore", "ipc"],
      serialization: "advanced",
      execArgv: [],
      env: {},
    },
  );
  let pending: Pending | undefined;
  let closed = false;
  let sequence = 0;
  const stopped = new Promise<void>((resolve) => child.once("close", () => resolve()));

  function shutdown() {
    if (closed) return;
    closed = true;
    if (pending) {
      clearTimeout(pending.timer);
      pending.reject(Error("device-closed"));
      pending = undefined;
    }
    if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
  }
  child.on("error", shutdown);
  child.on("disconnect", shutdown);
  child.on("exit", shutdown);
  child.on("message", (reply: unknown) => {
    if (!pending || !Array.isArray(reply) || reply.length !== 2 || reply[0] !== sequence)
      return shutdown();
    const bytes: unknown = reply[1];
    if (bytes !== null && (!Buffer.isBuffer(bytes) || bytes.length !== pending.length))
      return shutdown();
    const { op, timer, resolve, reject } = pending;
    pending = undefined;
    clearTimeout(timer);
    if (bytes === null) reject(refusal(op));
    else resolve(bytes);
  });

  function send(op: Op, input: Uint8Array): Promise<Buffer> {
    if (closed) return Promise.reject(Error("device-closed"));
    if (pending) return Promise.reject(Error("device-busy"));
    if (
      !(input instanceof Uint8Array) ||
      input.byteLength > limits[op] ||
      (!input.length && op !== "open")
    )
      return Promise.reject(refusal(op));
    const bytes = Buffer.from(input);
    return new Promise((resolve, reject) => {
      pending = {
        op,
        length: replyLengths[op],
        timer: setTimeout(shutdown, 120000),
        resolve,
        reject,
      };
      try {
        child.send([++sequence, op, bytes], (error) => {
          if (error) shutdown();
        });
      } catch {
        shutdown();
      }
    });
  }

  try {
    const publicKey = resume ? await send("resume", resume) : await send("open", Buffer.alloc(0));
    return {
      publicKey,
      send,
      close: () => {
        shutdown();
        return stopped;
      },
    };
  } catch (error) {
    shutdown();
    await stopped;
    throw error;
  }
}

async function enrollmentDevice(mode: "ephemeral" | "retainable") {
  const { publicKey, send, close } = await connect(mode);
  const device = {
    get publicKey() {
      return Buffer.from(publicKey);
    },
    async enroll(scope: EnrollmentScope, message: Uint8Array) {
      if (!scope || !(message instanceof Uint8Array) || !message.length || message.length > 8500)
        throw Error("device-refused");
      const pins = [scope.definition, scope.roll, scope.code].map((value) => {
        if (typeof value !== "string" || !/^[a-f0-9]{64}$/.test(value))
          throw Error("device-refused");
        return Buffer.from(value, "hex");
      });
      return send("enroll", Buffer.concat([...pins, message]));
    },
    async bind(code: string, handle: Uint8Array) {
      if (
        typeof code !== "string" ||
        !/^[a-f0-9]{64}$/.test(code) ||
        !(handle instanceof Uint8Array) ||
        handle.length !== 32
      )
        throw Error("device-refused");
      await send("bind", Buffer.concat([Buffer.from(code, "hex"), handle]));
    },

    sign: (message: Uint8Array) => send("sign", message),
    close,
  };
  return { device, send };
}

export async function openTestDevice(): Promise<TestDevice> {
  const { device } = await enrollmentDevice("ephemeral");
  return Object.freeze(device);
}

export async function openRetainableTestDevice(): Promise<RetainableTestDevice> {
  const { device, send } = await enrollmentDevice("retainable");
  return Object.freeze(
    Object.assign(device, {
      async retain(
        folder: string,
        unlockFolder: string,
        assignment: string,
        checkpointFolder?: string,
      ) {
        await send("retain", location(folder, unlockFolder, assignment, checkpointFolder));
      },
    }),
  );
}

export async function resumeTestDevice(
  folder: string,
  unlockFolder: string,
  assignment: string,
  checkpointFolder?: string,
): Promise<Pick<TestDevice, "publicKey" | "sign" | "close">> {
  const { publicKey, send, close } = await connect(
    "resume",
    location(folder, unlockFolder, assignment, checkpointFolder),
  );
  return Object.freeze({
    get publicKey() {
      return Buffer.from(publicKey);
    },
    sign: (message: Uint8Array) => send("sign", message),
    close,
  });
}
