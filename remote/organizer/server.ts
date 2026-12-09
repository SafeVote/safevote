/* The identity and candidate roll service has no access to the ballot database,
   polling keys, signing shares, or a voter's private credential. */
import type { AddressInfo } from "node:net";
import { createServer as http } from "node:http";
import { createServer as https } from "node:https";
import { existsSync, readFileSync, mkdirSync, writeFileSync, createReadStream } from "node:fs";
import { join } from "node:path";
import { randomBytes, createHmac } from "node:crypto";
import { identity } from "./identity.ts";
import { openControl } from "../control/index.ts";

const assets = new Map([
  ["/", "index.html"],
  ["/register", "index.html"],
  ["/organizer.js", "organizer.js"],
  ["/organizer.css", "organizer.css"],
  ["/protocol.js", "../protocol.js"],
  ["/verifier.js", "../../ui/web/verifier.js"],
  ["/example.js", "../../ui/web/example.js"],
  ["/sans.woff2", "../../ui/web/fonts/source-sans-3.woff2"],
  ["/serif.woff2", "../../ui/web/fonts/stix-two-text.woff2"],
]);
const mime = {
  html: "text/html; charset=utf-8",
  js: "text/javascript",
  css: "text/css",
  woff2: "font/woff2",
};
const now = () => Math.floor(Date.now() / 1000);
function problem(code, status = 400) {
  throw Object.assign(Error(code), { status, publicCode: code });
}
async function input(req, limit = 65536) {
  if (req.headers["content-type"] !== "application/json") problem("invalid-request", 415);
  const chunks = [];
  let n = 0;
  for await (const chunk of req) {
    n += chunk.length;
    if (n > limit) problem("request-too-large", 413);
    chunks.push(chunk);
  }
  let v;
  try {
    v = JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    problem("invalid-request");
  }
  if (!v || Array.isArray(v) || typeof v !== "object") problem("invalid-request");
  return v;
}

type OrganizerOptions = {
  port?: number;
  tls?: { origin?: string; bind?: string; cert?: string; key?: string };
  secret?: string;
  google?: { clientId?: string; clientSecret?: string };
  policy?: unknown;
};
export async function startOrganizer(
  directory: string,
  { port = 9090, tls, secret, google, policy }: OrganizerOptions = {},
) {
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  if (tls && !secret) throw Error("missing-auth-secret");
  if (tls && !policy) throw Error("missing-roster-policy");
  if (!secret) {
    // Only for the loopback workspace. Hosted instances use a stable external secret.
    const path = join(directory, "session-secret");
    if (!existsSync(path))
      writeFileSync(path, randomBytes(48).toString("base64url"), { mode: 0o600, flag: "wx" });
    secret = readFileSync(path, "utf8");
  }
  const host = tls ? new URL(tls.origin) : null;
  if (tls && (host.protocol !== "https:" || host.origin !== tls.origin || !tls.bind))
    throw Error("invalid-origin");
  let origin, controllers, auth;
  const hits = new Map();
  // This reference is meaningful only in the registration service. The
  // private account identifier and email never enter the public roll.
  const reference = (actor) =>
    createHmac("sha256", secret)
      .update("SafeVote/registration-account/1\0")
      .update(JSON.stringify([actor.issuer, actor.subject]))
      .digest("base64url");
  const recipient = (code) => {
    if (typeof code !== "string" || !/^[A-Za-z0-9_-]{43}$/.test(code)) problem("invalid-reference");
    return { issuer: origin + "/registration", subject: code };
  };
  async function handle(req, res) {
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("Referrer-Policy", "no-referrer");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader(
      "Permissions-Policy",
      "camera=(), microphone=(), geolocation=(), publickey-credentials-get=(self), publickey-credentials-create=(self)",
    );
    res.setHeader(
      "Content-Security-Policy",
      "default-src 'none'; script-src 'self'; style-src 'self'; font-src 'self'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'",
    );
    const send = (status, data) => {
      res.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
      res.end(JSON.stringify(data));
    };
    try {
      if (!auth) return send(503, { error: "starting" });
      if (req.headers.host !== new URL(origin).host) problem("wrong-host", 403);
      if (req.method === "POST" && req.headers.origin !== origin) problem("wrong-origin", 403);
      const path = new URL(req.url, origin).pathname;
      if (req.method === "GET" && assets.has(path)) {
        const asset = assets.get(path);
        res.setHeader("Content-Type", mime[asset.split(".").at(-1)]);
        createReadStream(new URL("../../build/web/remote/organizer/" + asset, import.meta.url))
          .on("error", () => res.destroy())
          .pipe(res);
        return;
      }
      if (path.startsWith("/manage/auth/")) {
        if (
          req.method === "POST" &&
          (!Number.isSafeInteger(Number(req.headers["content-length"])) ||
            Number(req.headers["content-length"]) > 65536)
        )
          problem("request-too-large", 413);
        // Do not trust X-Forwarded-For or a caller's peer header.
        req.headers["x-safevote-peer"] = req.socket.remoteAddress;
        return await auth.handler(req, res);
      }
      if (req.method === "POST" && /^\/(manage\/)?join\/(challenge|enroll|preview)$/.test(path)) {
        let who;
        if (path.startsWith("/manage/")) {
          const session = await auth.resolve(req);
          if (!session) problem("sign-in-required", 401);
          who = recipient(reference(session.actor));
        } else if (policy) problem("sign-in-required", 401);
        const ip = req.socket.remoteAddress;
        const bucket = Math.floor(now() / 60);
        if (hits.get(ip)?.bucket !== bucket) hits.set(ip, { bucket, count: 0 });
        if (++hits.get(ip).count > 60) problem("slow-down", 429);
        if (hits.size > 4096)
          for (const [key, value] of hits) if (value.bucket !== bucket) hits.delete(key);
        const { token, voter, signature } = await input(req);
        if (path.endsWith("/preview")) return send(200, controllers.preview(token, who));
        return send(
          200,
          path.endsWith("/challenge")
            ? controllers.challenge(token, voter, who)
            : controllers.enroll(token, voter, signature, who),
        );
      }
      if (!path.startsWith("/manage/")) problem("not-found", 404);
      const session = await auth.resolve(req);
      if (req.method === "GET" && path === "/manage/session") {
        return send(200, { name: session?.name ?? null, google: !!google, boundOnly: !!policy });
      }
      if (!session) problem("sign-in-required", 401);
      const { actor } = session;
      if (req.method === "GET" && path === "/manage/reference")
        return send(200, { reference: reference(actor) });
      if (req.method === "GET" && path === "/manage/elections")
        return send(200, controllers.list(actor));
      if (req.method !== "POST") problem("not-found", 404);
      const data = await input(req, path === "/manage/import-roster" ? 1048576 : 65536),
        { id, label, seatId, revision } = data;
      switch (path) {
        case "/manage/create":
          return send(
            201,
            controllers.create(actor, {
              title: data.title,
              contests: data.contests,
              start: data.start,
              stop: data.stop,
            }),
          );
        case "/manage/view":
          return send(200, controllers.get(actor, id));
        case "/manage/roster-request":
          return send(200, controllers.request(actor, id));
        case "/manage/import-roster":
          return send(200, controllers.importRoster(actor, id, data.signed));
        case "/manage/review":
          return send(200, controllers.review(actor, id, revision));
        case "/manage/invite":
          return send(
            201,
            controllers.invite(
              actor,
              id,
              label,
              data.reference ? recipient(data.reference) : undefined,
            ),
          );
        case "/manage/withdraw":
          return send(200, controllers.withdraw(actor, id, seatId));
        case "/manage/reissue":
          return send(200, controllers.reissue(actor, id, seatId));
        case "/manage/freeze":
          if (!Number.isFinite(session.authenticatedAt) || now() - session.authenticatedAt > 900)
            problem("fresh-sign-in-required", 403);
          return send(200, controllers.freeze(actor, id, revision, data.approval));
        case "/manage/export":
          return send(200, controllers.exportElection(actor, id));
        default:
          problem("not-found", 404);
      }
    } catch (err) {
      if (res.headersSent) return res.destroy();
      const code = err.publicCode || (/^[a-z]+(-[a-z]+)+$/.test(err.code) ? err.code : null);
      send(err.status || (code ? 400 : 500), { error: code || "request-failed" });
    }
  }
  const options = { requestTimeout: 30000, headersTimeout: 10000, keepAliveTimeout: 5000 };
  const server = tls
    ? https({ ...options, key: readFileSync(tls.key), cert: readFileSync(tls.cert) }, handle)
    : http(options, handle);
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, tls ? tls.bind : "127.0.0.1", resolve);
  });
  origin = tls ? host.origin : "http://localhost:" + (server.address() as AddressInfo).port;
  server.on("close", () => {
    controllers?.close();
    auth?.close();
  });
  try {
    controllers = openControl(join(directory, "roll.sqlite"), { policy, origin });
    auth = await identity({ origin, file: join(directory, "identity.sqlite"), secret, google });
  } catch (err) {
    server.close();
    throw err;
  }
  return { origin, server };
}
