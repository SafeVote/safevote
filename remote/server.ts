import {
  createServer as httpServer,
  type IncomingMessage,
  type Server as HttpServer,
  type ServerResponse,
} from "node:http";
import { createServer as httpsServer, type Server as HttpsServer } from "node:https";
import { createReadStream, readFileSync, existsSync } from "node:fs";
import { isIP } from "node:net";
import { join } from "node:path";
import { B } from "./shared.ts";
import { intakeTimeHeader } from "./intake-time.ts";
import { openIntake, maximum, type Intake } from "./intake.ts";

const assets = new Map(
  ["index.html", "style.css", "client.js", "vault.js", "protocol.js", "recount.js"].map((name) => [
    name === "index.html" ? "/" : "/" + name,
    new URL("../build/web/remote/" + name, import.meta.url),
  ]),
);
for (const name of ["verifier.js", "example.js"])
  assets.set("/ui/web/" + name, new URL("../build/web/ui/web/" + name, import.meta.url));
for (const name of ["source-sans-3.woff2", "stix-two-text.woff2"])
  assets.set(
    "/ui/web/fonts/" + name,
    new URL("../build/web/ui/web/fonts/" + name, import.meta.url),
  );
const codes = new Map([
  ["unknown-key", 403],
  ["invalid-status-proof", 403],
  ["status-expired", 403],
  ["revision-conflict", 409],
  ["outside-window", 410],
  ["too-large", 413],
  ["busy", 503],
  ["wrong-origin", 403],
  ["invalid-voter-signature", 400],
  ["invalid-contest-proof", 400],
  ["invalid-selection-proof", 400],
]);
// The service's own condition, not a fault in the request. The voter is told to try again.
// A verifier ran out of time, or the writer gate found that this database does not serve the
// authority's prefix. The gate waits out the moment in which the archive worker records a
// ballot. This is what remains: a worker that stopped between its two commits, or a database
// that an operator must not let write.
const conditions = new Set(["verifier-timeout", "authority-prefix-disagreement"]);
// A slow sender may hold an upload slot, but never one of the verifier slots.
// The per-address share equals the verifier limit, so a deployment whose
// clients all arrive from one proxy address keeps its full capacity.
const limits = { verifying: 8, uploading: 32, uploadingPerAddress: 8 };

const isList = (value: unknown): value is unknown[] => Array.isArray(value);
const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

async function body(req: IncomingMessage): Promise<unknown> {
  if (req.headers["content-type"] !== "application/json") throw Error("invalid-content");
  const parts: Buffer[] = [];
  let n = 0;
  for await (const chunk of req) {
    const part: unknown = chunk;
    if (!Buffer.isBuffer(part)) throw Error("invalid-content");
    n += part.length;
    if (n > maximum) throw Error("too-large");
    parts.push(part);
  }
  const bytes = Buffer.concat(parts).toString("utf8");
  if (/[^a-zA-Z0-9".,_[\]-]/.test(bytes)) throw Error("invalid-wire");
  const parsed: unknown = JSON.parse(bytes);
  if (JSON.stringify(parsed) !== bytes) throw Error("invalid-wire");
  return parsed;
}

// The local SQLite box and the hosted PostgreSQL box both satisfy this interface.
// `enrolled` rejects a key outside the roll with unknown-key. It is cheap and
// writes nothing. `lookup` may replay stored proofs, so it runs last.
export type BallotService = Pick<Intake, "trust" | "e"> & {
  votingTime(): number | Promise<number>;
  accept(packet: unknown): Promise<unknown>;
  enrolled(voter: string): unknown;
  lookup(voter: string): unknown;
  consumeStatus?(nonce: string, second: number): Promise<void>;
  close(): unknown;
};
export type TlsOptions = { cert: string; key: string; bind: string; origin: string };
export type ServeOptions = {
  port?: number;
  tls?: TlsOptions;
  clock?: () => number;
  organizerUrl?: string | null;
  hostedBox?: BallotService;
  /**
   * Receives one line for a request the service could not serve, when the voter was not told
   * the reason. The line names the reason by its code and nothing about the voter or the
   * request. At most one line a second is written for each reason.
   */
  log?: (line: string) => void;
};
export type Served = { server: HttpServer | HttpsServer; origin: string; box: BallotService };

export function tlsOptions(value: unknown): TlsOptions {
  if (isRecord(value)) {
    const { cert, key, bind, origin } = value;
    if (
      typeof cert === "string" &&
      typeof key === "string" &&
      typeof bind === "string" &&
      typeof origin === "string"
    )
      return { cert, key, bind, origin };
  }
  throw Error("invalid-tls-options");
}

function port(server: HttpServer | HttpsServer): number {
  const address = server.address();
  if (address === null || typeof address === "string") throw Error("not-listening");
  return address.port;
}

/** Whether HSTS should name this host: a DNS name that is not a loopback name. */
function pinnable(hostname: string): boolean {
  const host = hostname.replace(/^\[|\]$/g, "").toLowerCase();
  return isIP(host) === 0 && host !== "localhost" && !host.endsWith(".localhost");
}

export async function serve(
  root: string,
  {
    port: requestedPort = 8080,
    tls,
    clock,
    organizerUrl = null,
    hostedBox,
    log,
  }: ServeOptions = {},
): Promise<Served> {
  if (organizerUrl) {
    const u = new URL(organizerUrl);
    if (
      (u.protocol !== "https:" && !(u.protocol === "http:" && u.hostname === "localhost")) ||
      u.username ||
      u.password ||
      u.hash ||
      u.search
    )
      throw Error("invalid-organizer-url");
    organizerUrl = u.href;
  }
  const box: BallotService = hostedBox ?? (await openIntake(root, clock));
  const result = join(root, "result.ndjson");
  // Browsers ignore HSTS over plain HTTP and for an address. A rehearsal on
  // https://localhost with a trusted certificate would pin every localhost
  // port to HTTPS for a year, the plain HTTP rehearsals included.
  const voterScript = existsSync(new URL("../build/web/remote/wasm.enabled", import.meta.url))
    ? "script-src 'self' 'wasm-unsafe-eval'; worker-src blob:"
    : "script-src 'self'";
  const strict = tls !== undefined && pinnable(new URL(tls.origin).hostname);
  const seen = new Map<string, number>();
  async function status(data: unknown): Promise<unknown> {
    // The signature is checked first, so nothing below answers an unsigned guess.
    const voter = await B.statusVoter(box.e, data);
    if (!isList(data)) throw Error("invalid-status-proof");
    const [, second, nonce] = data;
    if (typeof second !== "string" || typeof nonce !== "string")
      throw Error("invalid-status-proof");
    // Reject a key outside the roll before its nonce costs a replay entry or a
    // database write. Then spend the nonce before the lookup, which on a hosted
    // box replays stored proofs, so a replayed request is refused cheaply.
    await box.enrolled(voter);
    if (box.consumeStatus) {
      await box.consumeStatus(nonce, Number(second));
      return box.lookup(voter);
    }
    const now = Date.now();
    for (const [old, expires] of seen) {
      if (expires >= now) break;
      seen.delete(old);
    }
    if (seen.has(nonce)) throw Error("invalid-status-proof");
    if (seen.size >= 32768) throw Error("busy");
    seen.set(nonce, now + 181000);
    return box.lookup(voter);
  }
  // A reason is one of this code's fixed codes. Any other message, a parser's or a database's
  // included, may quote the request and is written as operation-failed.
  const second = clock ?? ((): number => Math.floor(Date.now() / 1000));
  const reported = new Map<string, { last: number; held: number }>();
  function report(path: string, raised: string): void {
    if (!log) return;
    const known =
      /^[a-z]+(?:-[a-z]+)+$/.test(raised) && (reported.has(raised) || reported.size < 64);
    const reason = known ? raised : "operation-failed";
    const entry = reported.get(reason) ?? { last: -1, held: 0 };
    reported.set(reason, entry);
    const now = second();
    if (entry.last === now) {
      entry.held++;
      return;
    }
    const route = path === "/cast" || path === "/status" ? path : "request";
    log("Refused " + route + " " + reason + (entry.held ? " and " + entry.held + " more" : ""));
    entry.last = now;
    entry.held = 0;
  }
  const uploads = new Map<string, number>();
  let readingTime = 0;
  let uploading = 0,
    verifying = 0,
    origin = "";
  async function upload(req: IncomingMessage): Promise<unknown> {
    const address = req.socket.remoteAddress ?? "";
    const held = uploads.get(address) ?? 0;
    if (uploading >= limits.uploading || held >= limits.uploadingPerAddress) throw Error("busy");
    uploading++;
    uploads.set(address, held + 1);
    try {
      return await body(req);
    } finally {
      uploading--;
      const left = (uploads.get(address) ?? 1) - 1;
      if (left > 0) uploads.set(address, left);
      else uploads.delete(address);
    }
  }
  const handle = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader(
      "Content-Security-Policy",
      `default-src 'none'; ${voterScript}; style-src 'self'; font-src 'self'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'`,
    );
    res.setHeader("Referrer-Policy", "no-referrer");
    res.setHeader("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
    if (strict) res.setHeader("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
    const reply = (code: number, value: unknown): void => {
      res.writeHead(code, { "Content-Type": "application/json" });
      res.end(JSON.stringify(value));
    };
    const send = (file: string | URL, type: string): void => {
      res.setHeader("Content-Type", type);
      createReadStream(file)
        .on("error", () => res.destroy())
        .pipe(res);
    };
    const path = req.url ?? "";
    try {
      const localhost = !tls && req.headers.host === "localhost:" + port(server);
      const requested = localhost ? "http://" + req.headers.host : origin;
      if (
        req.headers.host !== new URL(requested).host ||
        (req.headers.origin && req.headers.origin !== requested)
      )
        throw Error("wrong-origin");
      if (req.method === "GET") {
        const asset = assets.get(path);
        if (asset)
          return send(
            asset,
            path === "/"
              ? "text/html; charset=utf-8"
              : path.endsWith(".css")
                ? "text/css"
                : path.endsWith(".woff2")
                  ? "font/woff2"
                  : "text/javascript",
          );
        if (path === "/directory") return reply(200, { organizerUrl });
        if (path === "/election") {
          // Keep public clock reads bounded separately from ballot verification.
          if (readingTime >= limits.verifying) throw Error("busy");
          readingTime++;
          try {
            const seconds = await box.votingTime();
            if (!Number.isSafeInteger(seconds) || seconds < 0) throw Error("busy");
            res.setHeader(intakeTimeHeader, String(seconds));
            return reply(200, box.trust);
          } catch {
            throw Error("busy");
          } finally {
            readingTime--;
          }
        }
        if (path === "/record" && existsSync(result)) return send(result, "application/x-ndjson");
      }
      if (req.method === "POST" && (path === "/status" || path === "/cast")) {
        const data = await upload(req);
        if (verifying >= limits.verifying) throw Error("busy");
        verifying++;
        try {
          const response = path === "/status" ? await status(data) : await box.accept(data);
          if (
            response &&
            typeof response === "object" &&
            "state" in response &&
            response.state === "pending"
          ) {
            res.setHeader("Retry-After", "2");
            return reply(202, { state: "pending" });
          }
          return reply(200, response);
        } finally {
          verifying--;
        }
      }
      reply(404, { error: "unavailable" });
    } catch (err) {
      const raised = err instanceof Error ? err.message : "";
      const message = conditions.has(raised) ? "busy" : raised;
      const code = codes.get(message);
      // The voter sees busy or request-failed. Only the operator sees why.
      if (message !== raised || code === undefined) report(path, raised);
      reply(code ?? 400, { error: code === undefined ? "request-failed" : message });
    }
  };
  const listener = (req: IncomingMessage, res: ServerResponse): void => void handle(req, res);
  const options = { requestTimeout: 30000, headersTimeout: 10000, keepAliveTimeout: 5000 };
  const server = tls
    ? httpsServer(
        { ...options, cert: readFileSync(tls.cert), key: readFileSync(tls.key) },
        listener,
      )
    : httpServer(options, listener);
  server.on("close", () => void box.close());
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(requestedPort, tls ? tls.bind : "127.0.0.1", resolve);
  });
  origin = tls ? new URL(tls.origin).origin : "http://127.0.0.1:" + port(server);
  if (tls && !origin.startsWith("https://")) {
    server.close();
    throw Error("https-required");
  }
  return { server, origin, box };
}
