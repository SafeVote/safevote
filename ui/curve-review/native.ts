// Host for the local curve-review rehearsal. A child sees requests only on stdin.
import { spawn } from "node:child_process";
import { createHmac, randomBytes } from "node:crypto";
import type { CurveRequest, CurveReviewPort } from "./session.ts";

interface Options {
  seed?: Uint8Array;
  mode?: "seal" | "baseline";
  executable?: string;
}
export interface NativeCurveReview extends CurveReviewPort {
  readonly ready: Promise<void>;
  readonly lastSize: number | undefined;
  close(): Promise<void>;
}
interface Pending {
  bits: string;
  succeed(digest: Uint8Array, size: number): void;
  fail(): void;
}

const failed = () => new Error("Curve review unavailable");
function worker(executable: string) {
  const child = spawn(executable, [], { stdio: ["pipe", "pipe", "ignore"] });
  const ready = new Promise<void>((resolve, reject) => {
    child.once("spawn", resolve);
    child.once("error", () => reject(failed()));
  });
  // An optional explicit wait reports launch failures. The first request also checks them.
  void ready.catch(() => {});
  const closed = new Promise<void>((resolve) => child.once("close", () => resolve()));
  let stopped = false;
  let pending: Pending | undefined;
  let line = "";

  function stop() {
    stopped = true;
    line = "";
    pending?.fail();
    pending = undefined;
    child.stdin.destroy();
    if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
  }
  child.on("error", stop);
  child.stdin.on("error", stop);
  child.stdout.on("error", stop);
  child.on("exit", stop);
  child.stdout.on("end", stop);
  child.stdout.on("data", (chunk: Buffer) => {
    if (!pending || line.length + chunk.length > 1152) return stop();
    line += chunk.toString("latin1");
    const end = line.indexOf("\n");
    if (end === -1) return;
    if (end !== line.length - 1) return stop();
    const reply = line.slice(0, end);
    line = "";
    const call = pending;
    if (/^refuse [a-z][a-z0-9.-]{0,63}$/.test(reply)) {
      pending = undefined;
      call.fail();
      return;
    }
    const match = /^ok ([01]+) ([0-9a-f]{64}) ([1-9][0-9]{0,7})$/.exec(reply);
    if (!match || match[1] !== call.bits || !match[2] || Number(match[3]) > 16 << 20) return stop();
    pending = undefined;
    call.succeed(Buffer.from(match[2], "hex"), Number(match[3]));
  });
  return {
    ready,
    closed,
    stop,
    get stopped() {
      return stopped;
    },
    send(command: Buffer, call: Pending) {
      if (stopped || pending) {
        command.fill(0);
        call.fail();
        return;
      }
      pending = call;
      child.stdin.write(command, (err) => {
        command.fill(0);
        if (err) stop();
      });
    },
  };
}

function marksOf({ id, width, limit, index, revision, marks }: CurveRequest): string {
  if (
    !/^[A-Za-z0-9_.:-]{1,64}$/.test(id) ||
    !Number.isSafeInteger(width) ||
    width < 1 ||
    width > 1024 ||
    !Number.isSafeInteger(limit) ||
    limit < 1 ||
    !Number.isSafeInteger(index) ||
    index < 0 ||
    !Number.isSafeInteger(revision) ||
    revision < 0 ||
    marks.length !== width ||
    !Array.from(marks).every((bit) => bit === 0 || bit === 1)
  )
    throw failed();
  return marks.join("");
}

export function createNativeCurveReview(options: Options = {}): NativeCurveReview {
  if (options.seed !== undefined && options.seed.byteLength !== 32) throw failed();
  const seed = options.seed === undefined ? randomBytes(32) : Buffer.from(options.seed);
  const mode = options.mode ?? "seal";
  const executable = options.executable ?? ".lake/build/bin/test-curve-review";
  let driver = worker(executable);
  let busy = false;
  let disposed = false;
  let restart = false;
  let lastSize: number | undefined;

  return {
    get ready() {
      return driver.ready;
    },
    get lastSize() {
      return lastSize;
    },
    async sealAndVerify(request, signal) {
      if (disposed || busy || signal.aborted) throw failed();
      const bits = marksOf(request);
      if (restart) {
        await driver.closed;
        if (disposed || busy || signal.aborted) throw failed();
        if (restart) {
          driver = worker(executable);
          restart = false;
        }
      }
      if (driver.stopped) throw failed();
      busy = true;
      lastSize = undefined;
      const { id, width, limit, index, revision } = request;
      // Mode is deliberately absent so the joint and baseline runs receive the same draw.
      const draw = createHmac("sha256", seed)
        .update(["safevote-curve-review-v1", id, index, revision, width, limit, bits].join("\0"))
        .digest();
      const command = Buffer.from(
        [mode, id, width, limit, bits, draw.toString("hex")].join(" ") + "\n",
      );
      draw.fill(0);
      const cancel = () => {
        restart = true;
        driver.stop();
      };
      signal.addEventListener("abort", cancel, { once: true });
      try {
        return await new Promise<Uint8Array>((resolve, reject) => {
          driver.send(command, {
            bits,
            succeed(digest, size) {
              lastSize = size;
              resolve(digest);
            },
            fail() {
              reject(failed());
            },
          });
        });
      } finally {
        signal.removeEventListener("abort", cancel);
        busy = false;
      }
    },
    async close() {
      disposed = true;
      seed.fill(0);
      driver.stop();
      await driver.closed;
    },
  };
}
