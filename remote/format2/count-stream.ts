// One pinned native verifier per guarded count attempt. The caller still
// compares each unsigned statement with its exact guardian-derived request.
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import type { SignedRow } from "./close.ts";
import { frame, operatorBytes, type Pins } from "./recording.ts";

const exe = fileURLToPath(new URL("../../.lake/build/bin/safevote", import.meta.url));
const limit = 16 * 1024 * 1024;
const statement = '{"statement":"';
const ending = '"}\n';
const failure = () => Error("verifier-failure");

export async function withCountStream<T>(
  pins: Pins,
  closed: Uint8Array,
  work: (accept: (row: SignedRow) => Promise<Buffer>, assertActive: () => void) => Promise<T>,
): Promise<T> {
  if (!pins) throw Error("invalid-pin");
  const { definition, election } = pins;
  if (![definition, election].every((pin) => typeof pin === "string" && /^[0-9a-f]{64}$/.test(pin)))
    throw Error("invalid-pin");
  const initial = frame(closed);
  const child = spawn(exe, ["check-count-stream", "test", definition, election], {
    env: {},
    stdio: ["pipe", "pipe", "ignore"],
  });
  const stopped = Promise.withResolvers<never>();
  const exited = Promise.withResolvers<number | null>();
  let terminal = false;
  let brokenPipe = false;
  let waiting: ((data: Buffer) => void) | undefined;
  let fault: Error | undefined;
  function stop(reason: unknown) {
    if (fault) return;
    fault = reason instanceof Error ? reason : failure();
    stopped.reject(fault);
    if (child.pid && child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
  }
  const fail = () => stop(failure());
  child.on("error", fail);
  child.stdin.on("error", (error: NodeJS.ErrnoException) => {
    // The verifier may reject an extra row after reading just one byte.
    // Let stdout and exit status establish that refusal under the same timer.
    if (error.code === "EPIPE") brokenPipe = true;
    else fail();
  });
  child.stdout.on("error", fail);
  child.stdout.on("data", (data: Buffer) => {
    if (waiting) waiting(data);
    else fail();
  });
  child.stdout.on("end", () => {
    if (!terminal) fail();
  });
  child.on("close", (code) => {
    exited.resolve(code);
    if (!terminal) fail();
  });

  // Exactly one LF-terminated response per write. Reject extra bytes even
  // during a signer callback. Only native interactions have a deadline.
  async function exchange(input: Buffer | undefined, cap: number): Promise<string> {
    if (fault) throw fault;
    if (waiting || terminal) throw failure();
    const line = Promise.withResolvers<string>();
    let bytes = Buffer.alloc(0);
    let used = 0;
    waiting = (data) => {
      const size = used + data.length;
      const lf = data.indexOf(10);
      if (size > cap || (lf >= 0 && lf !== data.length - 1)) return fail();
      if (size > bytes.length) {
        const grown = Buffer.allocUnsafe(Math.min(cap, Math.max(size, 2 * bytes.length)));
        bytes.copy(grown, 0, 0, used);
        bytes = grown;
      }
      data.copy(bytes, used);
      used = size;
      if (lf < 0) return;
      waiting = undefined;
      const value = bytes.toString("utf8", 0, used);
      terminal = input === undefined || value.startsWith("refuse ");
      line.resolve(value);
    };
    const timer = setTimeout(fail, 120000);
    try {
      if (input) child.stdin.write(input);
      else child.stdin.end();
      const value = await Promise.race([stopped.promise, line.promise]);
      const reason = /^refuse ([a-zA-Z0-9.-]{1,80})\n$/.exec(value)?.[1];
      if (reason) {
        if ((await Promise.race([stopped.promise, exited.promise])) !== 1) throw failure();
        throw Error(reason);
      }
      if (
        input === undefined &&
        (value !== "done\n" || (await Promise.race([stopped.promise, exited.promise])) !== 0)
      )
        throw failure();
      if (brokenPipe) throw failure();
      return value;
    } finally {
      clearTimeout(timer);
    }
  }

  let active = false;
  let busy = false;
  let remaining = limit;
  let count = 0;
  let outputRemaining = limit;
  function assertActive() {
    if (fault) throw fault;
    if (
      !active ||
      terminal ||
      brokenPipe ||
      child.exitCode !== null ||
      child.signalCode !== null ||
      child.stdout.readableEnded ||
      child.stdin.destroyed
    )
      throw failure();
  }
  async function send(row: SignedRow) {
    assertActive();
    if (busy) throw failure();
    busy = true;
    try {
      if (++count > 256) throw Error("limits.exceeded");
      const entry = frame(row.entry, Math.min(65535, remaining - 9));
      const body = frame(row.body, remaining - entry.length - 4);
      remaining -= entry.length + body.length;
      const maxLine = statement.length + 4 * Math.ceil((outputRemaining - 4) / 3) + ending.length;
      const value = await exchange(Buffer.concat([entry, body]), Math.max(128, maxLine));
      if (!value.startsWith(statement) || !value.endsWith(ending)) throw failure();
      const decoded = operatorBytes(
        value.slice(statement.length, -ending.length),
        outputRemaining - 4,
      );
      outputRemaining -= decoded.length + 4;
      return decoded;
    } finally {
      busy = false;
    }
  }
  function accept(row: SignedRow) {
    const result = send(row);
    // A caller cannot catch a failed row and keep using a divergent stream.
    void result.catch(stop);
    return result;
  }
  try {
    if ((await exchange(initial, 128)) !== "ready\n") throw failure();
    active = true;
    // A signer or durable append may run longer than a verifier interaction.
    // Drain that work before returning even if the child dies in the meantime.
    assertActive();
    const result = await work(accept, assertActive);
    assertActive();
    active = false;
    if (busy) throw failure();
    await exchange(undefined, 128);
    return result;
  } finally {
    active = false;
    if (child.exitCode === null) fail();
    child.stdin.destroy();
    child.stdout.destroy();
    await exited.promise;
  }
}
