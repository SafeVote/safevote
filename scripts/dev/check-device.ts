// A second device needs only the election pins and the 36-byte tracker/revision query.
// Read the private query from stdin and pass the response directly to the Lean verifier.
import { request, type IncomingMessage } from "node:http";
import { isIP } from "node:net";
import type { Readable } from "node:stream";
import { devicePacketLimit, verifyDevicePacket } from "../../remote/format2/device-check.ts";
import type { Pins } from "../../remote/format2/recording.ts";

const querySize = 36;
const deadlineMs = 15_000;

function loopback(origin: string) {
  // Match the literal address before URL parsing can normalize an alternate spelling.
  const match =
    /^http:\/\/(127\.[0-9]{1,3}\.[0-9]{1,3}\.[0-9]{1,3}|\[::1\])(?::([1-9][0-9]{0,4}))?$/.exec(
      origin,
    );
  if (!match) throw Error("invalid-origin");
  const host = match[1] === "[::1]" ? "::1" : match[1];
  const port = match[2] === undefined ? 80 : Number(match[2]);
  if (!host || !isIP(host) || port > 65535) throw Error("invalid-origin");
  return { host, port };
}

async function readBounded(input: Readable, limit: number): Promise<Buffer> {
  const buffer = Buffer.allocUnsafe(limit);
  let size = 0;
  for await (const chunk of input) {
    const bytes: unknown = chunk;
    if (!Buffer.isBuffer(bytes) || bytes.length > limit - size) throw Error("invalid-size");
    bytes.copy(buffer, size);
    size += bytes.length;
  }
  return buffer.subarray(0, size);
}

export async function fetchDevicePacket(
  origin: string,
  query: Buffer,
  lifetime?: AbortSignal,
): Promise<Buffer> {
  const { host, port } = loopback(origin);
  if (query.length !== querySize) throw Error("invalid-query");
  const sent = Buffer.from(query);
  const timeout = AbortSignal.timeout(deadlineMs);
  const signal = lifetime ? AbortSignal.any([timeout, lifetime]) : timeout;
  // A direct one-use connection has no cookie jar, redirect handler or HTTP cache.
  const response = await new Promise<IncomingMessage>((resolve, reject) => {
    const outgoing = request(
      {
        hostname: host,
        port,
        path: "/api/check-inclusion",
        method: "POST",
        agent: false,
        signal,
        headers: {
          Origin: origin,
          Accept: "application/octet-stream",
          "Content-Type": "application/octet-stream",
          "Content-Length": querySize,
          "Cache-Control": "no-store",
        },
      },
      resolve,
    );
    outgoing.on("error", reject);
    outgoing.end(sent);
  });
  try {
    const types = response.headersDistinct["content-type"];
    if (
      response.statusCode !== 200 ||
      types?.length !== 1 ||
      types[0]?.toLowerCase() !== "application/octet-stream"
    )
      throw Error("invalid-response");
    const length = response.headers["content-length"];
    const limit = length === undefined ? devicePacketLimit : Number(length);
    if (!Number.isSafeInteger(limit) || limit < querySize || limit > devicePacketLimit)
      throw Error("invalid-size");
    const packet = await readBounded(response, limit);
    if (!response.complete || !packet.subarray(0, querySize).equals(sent))
      throw Error("invalid-response");
    return packet;
  } finally {
    response.destroy();
  }
}

async function main() {
  const [origin, definition, election, ...extra] = process.argv.slice(2);
  const pin = /^[a-f0-9]{64}$/;
  if (
    !origin ||
    !definition ||
    !election ||
    extra.length ||
    !pin.test(definition) ||
    !pin.test(election)
  )
    throw Error("invalid-arguments");
  const pins: Pins = { definition, election };
  const query = await readBounded(process.stdin, querySize);
  const packet = await fetchDevicePacket(origin, query);
  const report = await verifyDevicePacket(pins, packet);
  process.stdout.write(JSON.stringify(report) + "\n");
}

if (import.meta.main) {
  main().catch(() => {
    process.stderr.write("Could not verify ballot inclusion.\n");
    process.exitCode = 1;
  });
}
