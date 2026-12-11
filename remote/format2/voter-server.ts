// A dedicated loopback origin with a single pre-provisioned voter capability.
// Host and Origin constrain browser requests. They are not voter identity.
// Lean checks eligibility and the signed submission against the pinned log.
import {
  createServer,
  validateHeaderValue,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from "node:http";
import { bodyLimit, format2Routes, hex, mib } from "./routes.ts";
import type { Pins } from "./recording.ts";
import type { ElectionService } from "./service.ts";

export interface VoterServerOptions {
  pins: Pins;
  voter: ElectionService["voter"];
  assets?: ReadonlyMap<string, { type: string; bytes: Uint8Array }>;
  port?: number;
  maxActive?: number;
  /** Aggregate wire bytes reserved for active cast bodies, default 32 MiB. */
  maxActiveBodyBytes?: number;
}
export interface VoterServer {
  origin: string;
  server: Server;
  close(): Promise<void>;
}

const policy =
  "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; worker-src blob:; style-src 'self'; font-src 'self'; img-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

function publicAssets(files: VoterServerOptions["assets"]) {
  const assets = new Map<string, { type: string; bytes: Buffer }>();
  assets.set("/", {
    type: "text/html; charset=utf-8",
    bytes: Buffer.from(
      '<!doctype html><html lang="en"><meta charset="utf-8"><title>SafeVote</title><body></body></html>',
    ),
  });
  for (const [path, { type, bytes }] of files ?? []) {
    if (
      (path !== "/" && !/^(\/[A-Za-z0-9_-][A-Za-z0-9._-]*)+$/.test(path)) ||
      path === "/api" ||
      path.startsWith("/api/") ||
      !type ||
      !(bytes instanceof Uint8Array)
    )
      throw Error("invalid-asset");
    validateHeaderValue("Content-Type", type);
    assets.set(path, { type, bytes: Buffer.from(bytes) });
  }
  return assets;
}

function fail(res: ServerResponse, status: number, error: string) {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", Connection: "close" });
  res.end(JSON.stringify({ error }));
}

export async function startVoterServer(options: VoterServerOptions): Promise<VoterServer> {
  const { port = 0, maxActive = 8, maxActiveBodyBytes = 32 * mib } = options;
  if (
    !Number.isInteger(port) ||
    port < 0 ||
    port > 65535 ||
    !Number.isInteger(maxActive) ||
    maxActive < 1 ||
    maxActive > 64 ||
    !Number.isInteger(maxActiveBodyBytes) ||
    maxActiveBodyBytes < 1 ||
    maxActiveBodyBytes > 1024 * mib
  )
    throw Error("invalid-server-options");
  const assets = publicAssets(options.assets);
  const pins = { definition: hex(options.pins.definition), election: hex(options.pins.election) };
  const { head, cast } = options.voter;
  const route = format2Routes(async () => ({ role: "voter", pins, port: { head, cast } }));
  let host = "",
    origin = "";
  let closing: Promise<void> | undefined;
  const active = new Map<IncomingMessage, Promise<void>>();
  let activeBodyBytes = 0;

  function handle(req: IncomingMessage, res: ServerResponse) {
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Referrer-Policy", "no-referrer");
    res.setHeader("Cross-Origin-Resource-Policy", "same-origin");
    res.setHeader("Content-Security-Policy", policy);
    const headers = req.headersDistinct;
    if (headers["host"]?.length !== 1 || headers["host"][0] !== host)
      return fail(res, 403, "wrong-host");
    const path = req.url ?? "";
    const asset = req.method === "GET" ? assets.get(path) : undefined;
    if (!asset && (req.method !== "POST" || (path !== "/api/head" && path !== "/api/cast")))
      return fail(res, 404, "not-found");
    if (
      (!asset || headers["origin"]) &&
      (headers["origin"]?.length !== 1 || headers["origin"][0] !== origin)
    )
      return fail(res, 403, "unauthorized");
    // Head requests already have a separate 512-byte bound. Keep recovery
    // available under cast pressure. Invalid headers reach the normal route
    // refusal without reading a body or reserving upload capacity.
    const limit = path === "/api/cast" ? bodyLimit(req, path) : 0;
    const charge = typeof limit === "number" ? limit : 0;
    if (closing || active.size >= maxActive || activeBodyBytes + charge > maxActiveBodyBytes) {
      res.setHeader("Retry-After", "1");
      return fail(res, 503, "busy");
    }

    // Account for slow readers and work still running after a disconnect.
    const sent = new Promise<void>((resolve) => {
      res.once("finish", resolve);
      res.once("close", resolve);
    });
    async function serve() {
      if (asset) {
        res.writeHead(200, { "Content-Type": asset.type, "Content-Length": asset.bytes.length });
        res.end(asset.bytes);
      } else await route(req, res);
    }
    activeBodyBytes += charge;
    const work = serve().catch(() => {
      if (res.headersSent) res.destroy();
      else fail(res, 500, "service-failed");
    });
    async function drain() {
      await Promise.all([work, sent]);
      activeBodyBytes -= charge;
      active.delete(req);
    }
    active.set(req, drain());
  }
  const server = createServer(
    { requestTimeout: 30000, headersTimeout: 10000, keepAliveTimeout: 3000 },
    handle,
  );
  server.maxConnections = Math.max(maxActive * 2, 32);
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", () => {
      server.off("error", reject);
      resolve();
    });
  });
  const address = server.address();
  if (!address || typeof address === "string") throw Error("not-listening");
  host = "127.0.0.1:" + address.port;
  origin = "http://" + host;
  function close(): Promise<void> {
    return (closing ??= (async () => {
      const stopped = new Promise<void>((resolve) => server.close(() => resolve()));
      // An unfinished upload has no operation to commit. Drain admitted
      // requests, including any durable reservation with a disconnected client.
      for (const req of active.keys()) if (!req.complete) req.destroy();
      const timer = setTimeout(() => server.closeAllConnections(), 3000).unref();
      try {
        await Promise.all([stopped, ...active.values()]);
      } finally {
        clearTimeout(timer);
      }
    })());
  }
  return { server, origin, close };
}
