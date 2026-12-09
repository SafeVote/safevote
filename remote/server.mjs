import { createServer as httpServer } from "node:http";
import { createServer as httpsServer } from "node:https";
import { createReadStream, readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { openIntake, maximum } from "./intake.mjs";

const assets = new Map(
  ["index.html", "style.css", "client.js", "protocol.js", "recount.js"].map((name) => [
    name === "index.html" ? "/" : "/" + name,
    new URL(name, import.meta.url),
  ]),
);
for (const name of ["verifier.js", "example.js"])
  assets.set("/ui/web/" + name, new URL("../ui/web/" + name, import.meta.url));
const codes = {
  "unknown-key": 403,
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
export async function serve(root, { port = 8080, tls, clock } = {}) {
  const box = await openIntake(root, clock);
  const result = join(root, "result.ndjson");
  let active = 0,
    origin;
  const handle = async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader(
      "Content-Security-Policy",
      "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'",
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
      if (
        req.headers.host !== new URL(origin).host ||
        (req.headers.origin && req.headers.origin !== origin)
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
                : "text/javascript",
          );
        if (path === "/election") return reply(200, box.trust);
        if (path === "/record" && existsSync(result)) return send(result, "application/x-ndjson");
      }
      if (req.method === "POST" && ["/status", "/cast"].includes(path)) {
        if (active >= 8) throw Error("busy");
        active++;
        try {
          const data = await body(req);
          if (path === "/status") return reply(200, box.lookup(data));
          return reply(200, await box.accept(data));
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
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, tls ? tls.bind : "127.0.0.1", resolve);
  });
  origin = tls ? new URL(tls.origin).origin : "http://127.0.0.1:" + server.address().port;
  if (tls && !origin.startsWith("https://")) {
    server.close();
    throw Error("https-required");
  }
  return { server, origin, box };
}
