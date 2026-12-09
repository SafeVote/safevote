import type { AddressInfo } from "node:net";
import { createServer as httpServer } from "node:http";
import { createServer as httpsServer } from "node:https";
import { createReadStream, readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { B } from "./shared.ts";
import { openIntake, maximum } from "./intake.ts";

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
const codes = {
  "unknown-key": 403,
  "invalid-status-proof": 403,
  "status-expired": 403,
  "revision-conflict": 409,
  "outside-window": 410,
  "too-large": 413,
  busy: 503,
  "wrong-origin": 403,
  "invalid-voter-signature": 400,
  "invalid-contest-proof": 400,
  "invalid-selection-proof": 400,
};
async function body(req) {
  if (req.headers["content-type"] !== "application/json") throw Error("invalid-content");
  const parts = [];
  let n = 0;
  for await (const chunk of req) {
    n += chunk.length;
    if (n > maximum) throw Error("too-large");
    parts.push(chunk);
  }
  const bytes = Buffer.concat(parts).toString("utf8");
  if (/[^a-zA-Z0-9".,_[\]\-]/.test(bytes)) throw Error("invalid-wire");
  const parsed = JSON.parse(bytes);
  if (JSON.stringify(parsed) !== bytes) throw Error("invalid-wire");
  return parsed;
}
type LocalBox = Awaited<ReturnType<typeof openIntake>>;
type BallotService = Pick<LocalBox, "trust" | "e" | "close"> & {
  accept(packet: unknown): Promise<unknown>;
  lookup(voter: string): unknown;
  consumeStatus?(nonce: string, second: number): Promise<void>;
};
type ServeOptions = {
  port?: number;
  tls?: { cert: string; key: string; bind: string; origin: string };
  clock?: () => number;
  organizerUrl?: string | null;
  hostedBox?: BallotService;
};
export async function serve(
  root,
  { port = 8080, tls, clock, organizerUrl = null, hostedBox = null }: ServeOptions = {},
) {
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
  const seen = new Map();
  async function status(data) {
    const voter = await B.statusVoter(box.e, data);
    const nonce = data[2],
      now = Date.now();
    if (box.consumeStatus) {
      await box.consumeStatus(nonce, Number(data[1]));
      return box.lookup(voter);
    }
    while (seen.size && seen.values().next().value < now) seen.delete(seen.keys().next().value);
    if (seen.has(nonce)) throw Error("invalid-status-proof");
    if (seen.size >= 32768) throw Error("busy");
    seen.set(nonce, now + 181000);
    return box.lookup(voter);
  }
  let active = 0,
    origin;
  const handle = async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader(
      "Content-Security-Policy",
      "default-src 'none'; script-src 'self'; style-src 'self'; font-src 'self'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'",
    );
    res.setHeader("Referrer-Policy", "no-referrer");
    res.setHeader("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
    const reply = (code, value) => {
      res.writeHead(code, { "Content-Type": "application/json" });
      res.end(JSON.stringify(value));
    };
    const send = (file, type) => {
      res.setHeader("Content-Type", type);
      createReadStream(file)
        .on("error", () => res.destroy())
        .pipe(res);
    };
    const path = req.url;
    try {
      const localhost =
        !tls && req.headers.host === "localhost:" + (server.address() as AddressInfo).port;
      const requested = localhost ? "http://" + req.headers.host : origin;
      if (
        req.headers.host !== new URL(requested).host ||
        (req.headers.origin && req.headers.origin !== requested)
      )
        throw Error("wrong-origin");
      if (req.method === "GET") {
        if (assets.has(path))
          return send(
            assets.get(path),
            path === "/"
              ? "text/html; charset=utf-8"
              : path.endsWith(".css")
                ? "text/css"
                : path.endsWith(".woff2")
                  ? "font/woff2"
                  : "text/javascript",
          );
        if (path === "/directory") return reply(200, { organizerUrl });
        if (path === "/election") return reply(200, box.trust);
        if (path === "/record" && existsSync(result)) return send(result, "application/x-ndjson");
      }
      if (req.method === "POST" && ["/status", "/cast"].includes(path)) {
        if (active >= 8) throw Error("busy");
        active++;
        try {
          const data = await body(req);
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
          active--;
        }
      }
      reply(404, { error: "unavailable" });
    } catch (err) {
      const known = Object.hasOwn(codes, err.message);
      reply(known ? codes[err.message] : 400, { error: known ? err.message : "request-failed" });
    }
  };
  const options = { requestTimeout: 30000, headersTimeout: 10000, keepAliveTimeout: 5000 };
  const server = tls
    ? httpsServer({ ...options, cert: readFileSync(tls.cert), key: readFileSync(tls.key) }, handle)
    : httpServer(options, handle);
  server.on("close", box.close);
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, tls ? tls.bind : "127.0.0.1", resolve);
  });
  origin = tls
    ? new URL(tls.origin).origin
    : "http://127.0.0.1:" + (server.address() as AddressInfo).port;
  if (tls && !origin.startsWith("https://")) {
    server.close();
    throw Error("https-required");
  }
  return { server, origin, box };
}
