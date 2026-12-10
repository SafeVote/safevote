// Optional publication boundary. Verify and hash the same byte stream. No RPC,
// chain SDK, external account or publisher credentials belong in this process.
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { fileURLToPath } from "node:url";
import { spawn } from "node:child_process";
import { pipeline } from "node:stream/promises";
import { once } from "node:events";

export type FinalCommitment = {
  kind: "safevote-final-1";
  pin: string;
  close: string;
  recordHash: string;
  commitment: string;
};
const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

export async function finalCommitment(
  pin: string,
  file: string,
  frozenClose: string,
): Promise<FinalCommitment> {
  const bin = fileURLToPath(new URL("../.lake/build/bin/safevote-reference", import.meta.url));
  const child = spawn(bin, ["recount", pin], { stdio: ["pipe", "pipe", "inherit"] });
  const digest = createHash("sha256");
  const response: Buffer[] = [];
  child.stdout.on("data", (b: Buffer) => response.push(b));
  const stream = createReadStream(file);
  stream.on("data", (b) => digest.update(b));
  try {
    const [closed] = await Promise.all([once(child, "close"), pipeline(stream, child.stdin)]);
    const code: unknown = closed[0];
    const reply: unknown = JSON.parse(Buffer.concat(response).toString("utf8"));
    const { ok, result } = isRecord(reply) ? reply : {};
    if (
      code !== 0 ||
      !ok ||
      !isRecord(result) ||
      result["check"] !== "verified-recount" ||
      result["electionPin"] !== pin ||
      result["close"] !== frozenClose
    )
      throw Error("unverified-publication");
    const recordHash = digest.digest("hex");
    const commitment = createHash("sha256")
      .update("SafeVote/final-1\0")
      .update(Buffer.from(pin + frozenClose + recordHash, "hex"))
      .digest("hex");
    return { kind: "safevote-final-1", pin, close: frozenClose, recordHash, commitment };
  } finally {
    stream.destroy();
    child.kill();
  }
}
