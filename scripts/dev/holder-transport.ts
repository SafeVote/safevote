// The test holder talks directly to the one poll address selected at startup.
// Node does not supply the browser Origin header. The poll requires both it
// and Host to match its exact numeric loopback listener, including the port.
import { request } from "node:http";
import { Readable } from "node:stream";
import { voterTransport, type VoterTransport } from "../../ui/format2-voter/transport.ts";

export function holderTransport(origin: string, lifetime?: AbortSignal): VoterTransport {
  const match =
    typeof origin === "string" && /^http:\/\/127\.0\.0\.1:([1-9][0-9]{0,4})$/.exec(origin);
  if (!match || Number(match[1]) > 65535) throw Error("invalid-origin");
  const port = Number(match[1]);
  const host = "127.0.0.1:" + port;

  return voterTransport(
    (path, { method, headers, signal, body }) =>
      new Promise<Response>((resolve, reject) => {
        // A direct, one-use connection. No ambient proxy, cookie jar or
        // redirect handling. The shared deadline also covers response reads.
        lifetime?.throwIfAborted();
        const outgoing = request(
          {
            hostname: "127.0.0.1",
            port,
            path,
            method,
            agent: false,
            signal: lifetime ? AbortSignal.any([signal, lifetime]) : signal,
            headers: { ...headers, Host: host, Origin: origin },
          },
          (incoming) => {
            const status = incoming.statusCode;
            if (status !== 200 && status !== 409) {
              incoming.destroy();
              resolve(Response.error());
              return;
            }
            try {
              const reply = new Headers();
              for (const [name, values] of Object.entries(incoming.headersDistinct))
                for (const value of values ?? []) reply.append(name, value);
              // Let boundedJson consume and cancel the stream. Queue at most
              // one chunk here rather than collecting an entire reply in Node.
              const stream: unknown = Readable.toWeb(incoming, { strategy: { highWaterMark: 1 } });
              // Narrow across the distinct Node and DOM stream declarations.
              if (!(stream instanceof ReadableStream)) throw Error("unavailable");
              resolve(new Response(stream, { status, headers: reply }));
            } catch (error) {
              incoming.destroy();
              reject(error);
            }
          },
        );
        outgoing.on("error", reject);
        outgoing.end(body);
      }),
  );
}
