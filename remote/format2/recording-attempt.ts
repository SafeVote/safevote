// One native child, two exchanges. Only a final reply is complete, and only
// once stdout and the child have closed with the expected status.
import { spawn } from "node:child_process";

const failure = () => Error("verifier-failure");
interface Pipe {
  exchange(packet: Buffer): Promise<string>;
  active: () => void;
  close(): Promise<void>;
}

export function recordingPipe(
  exe: string,
  definition: string,
  election: string,
  command: "recording-stream" | "proposal-stream" = "recording-stream",
): Pipe {
  const child = spawn(exe, [command, "test", definition, election], {
    env: {},
    stdio: ["pipe", "pipe", "ignore"],
  });
  const exited = Promise.withResolvers<number | null>();
  const failed = Promise.withResolvers<never>();
  let waiting: ((data: Buffer) => void) | undefined;
  let fault = false,
    broken = false,
    terminal = false,
    confirmed = false;
  let sent = 0;
  function stop() {
    if (fault) return;
    fault = true;
    failed.reject(failure());
    if (child.pid && child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
  }
  // There may be no pending exchange when the signer is running.
  void failed.promise.catch(() => {});
  child.on("error", stop);
  child.stdin?.on("error", (error: NodeJS.ErrnoException) => {
    // A native refusal can precede the end of an input write.
    if (error.code === "EPIPE") broken = true;
    else stop();
  });
  child.stdout?.on("error", stop);
  child.stdout?.on("data", (data: Buffer) => {
    if (waiting) waiting(data);
    else stop();
  });
  child.stdout?.on("end", () => {
    if (!terminal) stop();
  });
  child.on("close", (code) => {
    exited.resolve(code);
    if (!terminal) stop();
  });
  // EMFILE can return a child with no pipes before its async error and
  // close. Fail the first exchange, then use the normal reaping path.
  if (!child.stdin || !child.stdout) stop();
  function active() {
    if (
      fault ||
      broken ||
      (!confirmed &&
        (terminal ||
          child.exitCode !== null ||
          child.signalCode !== null ||
          child.stdout.readableEnded ||
          child.stdin.destroyed))
    )
      throw failure();
  }
  async function exchange(packet: Buffer) {
    active();
    if (waiting || sent >= 2) throw failure();
    const last = ++sent === 2;
    const cap = command === "proposal-stream" ? (last ? 1024 : 128) : (last ? 24 : 2) * 1024 * 1024;
    const line = Promise.withResolvers<string>();
    let bytes = Buffer.alloc(0);
    let used = 0;
    waiting = (data) => {
      const lf = data.indexOf(10);
      const size = used + data.length;
      if (size > cap || data.includes(13) || (lf >= 0 && lf !== data.length - 1)) return stop();
      if (size > bytes.length) {
        const larger = Buffer.allocUnsafe(Math.min(cap, Math.max(size, bytes.length * 2)));
        bytes.copy(larger, 0, 0, used);
        bytes = larger;
      }
      data.copy(bytes, used);
      used = size;
      if (lf < 0) return;
      waiting = undefined;
      const value = bytes.toString("utf8", 0, used);
      terminal = last || value.startsWith("refuse ");
      line.resolve(value);
    };
    const timer = setTimeout(stop, 120000);
    try {
      if (last) child.stdin.end(packet);
      else child.stdin.write(packet);
      const value = await Promise.race([failed.promise, line.promise]);
      if (terminal) {
        const code = await Promise.race([failed.promise, exited.promise]);
        const reason = /^refuse ([a-zA-Z0-9.-]{1,80})\n$/.exec(value)?.[1];
        if (fault) throw failure();
        if (reason && code === 1) {
          // Preparation never releases a reason. Only a final short Lean
          // refusal code can cross the prepared proposal boundary.
          if (command === "proposal-stream" && (!last || !/^[a-z][a-z0-9.-]{0,31}$/.test(reason)))
            throw failure();
          throw Error(reason);
        }
        if (!last || code !== 0 || reason || !child.stdin.writableFinished) throw failure();
        confirmed = true;
      }
      active();
      return value;
    } finally {
      clearTimeout(timer);
    }
  }
  return {
    active,
    exchange,
    async close() {
      stop();
      child.stdin?.destroy();
      child.stdout?.destroy();
      await exited.promise;
    },
  };
}
