// Isolated loopback server for a single pre-provisioned test election.
// Its only capability is a metered read. It has no signer, upload or cast route.
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { DeviceStore } from "./device-store.ts";

export interface DeviceServer {
  origin: string;
  close(): Promise<void>;
}

const queryBytes = 36;

async function serve(
  request: IncomingMessage,
  response: ServerResponse,
  origin: string,
  store: Pick<DeviceStore, "fetch">,
) {
  const headers = request.headersDistinct;
  const single = (name: string, value: string) =>
    headers[name]?.length === 1 && headers[name][0] === value;
  function unavailable(status: number) {
    response.writeHead(status, { "Content-Length": 0 });
    response.end();
  }
  response.setHeader("Cache-Control", "no-store");
  response.setHeader("Connection", "close");
  response.setHeader("X-Content-Type-Options", "nosniff");
  response.setHeader("Cross-Origin-Resource-Policy", "same-origin");
  if (request.method !== "POST" || request.url !== "/api/check-inclusion") return unavailable(404);
  if (
    !single("host", new URL(origin).host) ||
    !single("origin", origin) ||
    headers["authorization"] ||
    headers["cookie"]
  )
    return unavailable(403);
  if (
    !single("content-type", "application/octet-stream") ||
    !single("content-length", String(queryBytes)) ||
    headers["content-encoding"] ||
    headers["transfer-encoding"]
  )
    return unavailable(400);

  const query = Buffer.alloc(queryBytes);
  let size = 0;
  try {
    for await (const chunk of request) {
      const bytes: unknown = chunk;
      if (!Buffer.isBuffer(bytes) || bytes.length > query.length - size) return unavailable(400);
      bytes.copy(query, size);
      size += bytes.length;
    }
    if (size !== queryBytes || !request.complete || response.destroyed) return unavailable(400);
    // Only release bytes after the counter and clock have committed.
    // A lost response spends the attempt. All unavailable trackers look alike.
    const packet = store.fetch(query);
    if (!packet) return unavailable(404);
    response.writeHead(200, {
      "Content-Type": "application/octet-stream",
      "Content-Length": packet.length,
    });
    response.end(packet);
  } finally {
    query.fill(0);
  }
}

export async function startDeviceServer(store: Pick<DeviceStore, "fetch">): Promise<DeviceServer> {
  let origin = "";
  const server = createServer(
    { requestTimeout: 10000, headersTimeout: 5000, connectionsCheckingInterval: 1000 },
    (request, response) => {
      void serve(request, response, origin, store).catch(() => {
        if (response.headersSent) response.destroy();
        else response.writeHead(503, { "Content-Length": 0, Connection: "close" }).end();
      });
    },
  );
  server.maxConnections = 8;
  server.maxRequestsPerSocket = 1;
  server.setTimeout(15000);
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      server.off("error", reject);
      resolve();
    });
  });
  const address = server.address();
  if (!address || typeof address === "string") throw Error("device-listen");
  origin = "http://127.0.0.1:" + address.port;
  return {
    origin,
    close() {
      return new Promise<void>((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
        server.closeAllConnections();
      });
    },
  };
}
