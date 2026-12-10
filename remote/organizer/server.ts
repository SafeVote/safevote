/* The identity and candidate roll service has no access to the ballot database,
   polling keys, signing shares, or a voter's private credential. */
import type { IncomingMessage, Server, ServerResponse } from "node:http";
import { createServer as http } from "node:http";
import { createServer as https } from "node:https";
import { isIPv4, isIPv6 } from "node:net";
import { existsSync, readFileSync, mkdirSync, writeFileSync, createReadStream } from "node:fs";
import { join } from "node:path";
import { randomBytes, createHmac } from "node:crypto";
import { proposalInput, type ResolveProposal, type ResolveReview } from "./review-port.ts";
import { manageFormat2, readOperation, type ManageFormat2 } from "./format2.ts";
import { identity, peerHeader } from "./identity.ts";
import type { GoogleConfig, Identity } from "./identity.ts";
import type { Control, ControlLimits, Principal } from "../control/index.ts";

const html = "text/html; charset=utf-8",
  script = "text/javascript",
  font = "font/woff2";
const commonAssets = new Map<string, [file: string, type: string]>([
  ["/", ["index.html", html]],
  ["/register", ["index.html", html]],
  ["/organizer.js", ["organizer.js", script]],
  ["/organizer.css", ["organizer.css", "text/css"]],
]);
const reviewAssets = new Map<string, [file: string, type: string]>([
  ...commonAssets,
  ["/sans.woff2", ["sans.woff2", font]],
  ["/serif.woff2", ["serif.woff2", font]],
]);
const workspaceAssets = new Map<string, [file: string, type: string]>([
  ...commonAssets,
  ["/protocol.js", ["../protocol.js", script]],
  ["/verifier.js", ["../../ui/web/verifier.js", script]],
  ["/example.js", ["../../ui/web/example.js", script]],
  ["/sans.woff2", ["../../ui/web/fonts/source-sans-3.woff2", font]],
  ["/serif.woff2", ["../../ui/web/fonts/stix-two-text.woff2", font]],
]);
// Each of these appends permanent rows to the private store.
const writes = new Set([
  "/manage/approve",
  "/manage/propose",
  "/manage/create",
  "/manage/import-roster",
  "/manage/invite",
  "/manage/withdraw",
  "/manage/reissue",
  "/manage/freeze",
]);
const now = (): number => Math.floor(Date.now() / 1000);

// A failure whose code is safe to show to the caller.
class Problem extends Error {
  readonly status: number;
  constructor(code: string, status: number) {
    super(code);
    this.status = status;
  }
}
function problem(code: string, status = 400): never {
  throw new Problem(code, status);
}
async function input(req: IncomingMessage, limit = 65536): Promise<Record<string, unknown>> {
  if (req.headers["content-type"] !== "application/json") problem("invalid-request", 415);
  const chunks: Buffer[] = [];
  let n = 0;
  for await (const chunk of req) {
    const bytes: unknown = chunk;
    if (!Buffer.isBuffer(bytes)) problem("invalid-request");
    n += bytes.length;
    if (n > limit) problem("request-too-large", 413);
    chunks.push(bytes);
  }
  let v: unknown;
  try {
    v = JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    problem("invalid-request");
  }
  if (!v || Array.isArray(v) || typeof v !== "object") problem("invalid-request");
  return { ...v };
}

const words = (part: string): number[] =>
  part === "" ? [] : part.split(":").map((group) => Number.parseInt(group, 16));
// The 16-bit groups of a valid IPv6 address, with any dotted tail converted.
function groups(address: string): number[] {
  const dotted = /^(.*:)(\d+)\.(\d+)\.(\d+)\.(\d+)$/.exec(address);
  const text = dotted
    ? dotted[1] +
      ((Number(dotted[2]) << 8) | Number(dotted[3])).toString(16) +
      ":" +
      ((Number(dotted[4]) << 8) | Number(dotted[5])).toString(16)
    : address;
  const [head = "", tail] = text.split("::");
  const left = words(head);
  if (tail === undefined) return left;
  const right = words(tail);
  return [...left, ...Array<number>(8 - left.length - right.length).fill(0), ...right];
}

/**
 * The key one network client is rate limited under, or null when the text is
 * not an IP address. IPv4 and IPv4-mapped addresses give the dotted address.
 * Any other IPv6 address gives its /64 network, written as an address ending
 * in `::`, because one subscriber can choose the remaining 64 bits at will.
 */
export function clientNetwork(address: string): string | null {
  const bare = address.replace(/%.*$/, "");
  if (isIPv4(bare)) return bare;
  if (!isIPv6(bare)) return null;
  const [a = 0, b = 0, c = 0, d = 0, e = 0, f = 0, g = 0, h = 0] = groups(bare);
  if (a === 0 && b === 0 && c === 0 && d === 0 && e === 0 && f === 0xffff)
    return [g >> 8, g & 255, h >> 8, h & 255].join(".");
  return [a, b, c, d].map((group) => group.toString(16)).join(":") + "::";
}

/**
 * The address in one X-Forwarded-For entry. Some proxies append the source
 * port, as `198.51.100.9:55123` or `[2001:db8::9]:443`, and some bracket an
 * IPv6 address without one. Anything else is returned unchanged.
 */
function hopAddress(entry: string): string {
  const text = entry.trim();
  const bracketed = /^\[([^\]]+)\](?::\d{1,5})?$/.exec(text);
  if (bracketed?.[1] !== undefined) return bracketed[1];
  const withPort = /^(\d{1,3}(?:\.\d{1,3}){3}):\d{1,5}$/.exec(text);
  return withPort?.[1] ?? text;
}

/**
 * Derive the client address that rate limits are keyed on.
 *
 * With `trustedProxies` 0 the X-Forwarded-For header is ignored and the TCP
 * peer is used. With n > 0, exactly the n nearest hops are believed: each
 * trusted proxy appends the address it received the request from, so the
 * client is the n-th entry from the right of the header. Anything further left
 * was supplied by the client and is never read. If the header has fewer than n
 * entries, or the chosen entry is not an IP address with an optional port, the
 * request did not come through the configured chain and the TCP peer is used
 * instead.
 *
 * All requests with no usable address share the single key `0.0.0.0`.
 */
export function clientAddress(
  peer: string | undefined,
  forwarded: string | string[] | undefined,
  trustedProxies: number,
): string {
  const direct = clientNetwork(peer ?? "") ?? "0.0.0.0";
  if (trustedProxies === 0 || forwarded === undefined) return direct;
  const hops = [forwarded].flat().flatMap((line) => line.split(","));
  const claimed = hops.at(-trustedProxies);
  return (claimed === undefined ? null : clientNetwork(hopAddress(claimed))) ?? direct;
}

function recipient(origin: string, code: unknown): Principal {
  if (typeof code !== "string" || !/^[A-Za-z0-9_-]{43}$/.test(code)) problem("invalid-reference");
  return { issuer: origin + "/registration", subject: code };
}

/** Whether HSTS should name this host: a DNS name that is not a loopback name. */
function pinnable(hostname: string): boolean {
  const host = hostname.replace(/^\[|\]$/g, "").toLowerCase();
  return !isIPv4(host) && !isIPv6(host) && host !== "localhost" && !host.endsWith(".localhost");
}

// Allows `perMinute` requests for each key in the minute after its first one.
function limiter(perMinute: number): (key: string) => void {
  // A key is inserted when its minute starts and never moved, so the table is
  // ordered oldest first and the expired entries are all at the front.
  const hits = new Map<string, { since: number; count: number }>();
  return (key) => {
    const at = performance.now();
    // Costs time in proportion to what is dropped, never to the table’s size.
    for (const [other, value] of hits) {
      if (at - value.since < 60000) break;
      hits.delete(other);
    }
    let entry = hits.get(key);
    if (!entry) hits.set(key, (entry = { since: at, count: 0 }));
    if (++entry.count > perMinute) problem("slow-down", 429);
  };
}

/** Certificate files and the public name for a directly served HTTPS portal. */
export interface TlsOptions {
  /** Canonical origin, such as `https://register.example`. */
  origin?: string;
  /** Local address to listen on. */
  bind?: string;
  cert?: string;
  key?: string;
}
/** Requests allowed per minute before the portal answers 429 `slow-down`. */
export interface RateLimits {
  /** Invitation preview, challenge and enrollment, for each client address. Default 60. */
  join: number;
  /** Organizer writes (create, import, invite, reissue, withdraw, lock), counted separately for each account and each client address. Default 120. */
  manage: number;
}
export interface OrganizerOptions {
  /** Default 9090. Use 0 for any free port. */
  port?: number;
  /** Omit for the loopback practice workspace on http://localhost. */
  tls?: TlsOptions | undefined;
  /** Session secret of at least 32 bytes. Required with `tls`. Loopback generates one. */
  secret?: string | undefined;
  google?: GoogleConfig | undefined;
  /** Signed-roster trust policy. Required with `tls`. */
  policy?: unknown;
  /**
   * Number of reverse proxies between clients and this process whose
   * X-Forwarded-For entries are believed. Default 0: the header is ignored and
   * limits are keyed on the TCP peer, which is correct only when clients
   * connect directly. Behind a load balancer or CDN every client shares the
   * balancer's address, so one client could exhaust sign-in and enrollment for
   * all. Set this to the exact number of proxies you operate that append to
   * the header (1 for a single load balancer, 2 for a CDN in front of one).
   * Too high a value lets clients choose their own address; too low makes
   * clients share a proxy's. The portal must then be reachable only through
   * those proxies. See `clientAddress`. IPv6 clients are limited per /64. The
   * same derived address feeds the account (Better Auth) limiter.
   */
  trustedProxies?: number;
  /** Caps on permanent rows per account. See `ControlLimits` for defaults and error codes. */
  limits?: Partial<ControlLimits>;
  rateLimits?: Partial<RateLimits>;
  /** Opt in to the authenticated registrar and operator routes for a pinned election. */
  format2?: ManageFormat2;
  /** Public review and consent only, assigned to an authenticated organizer. */
  review?: ResolveReview;
  propose?: ResolveProposal;
}
export interface Organizer {
  origin: string;
  server: Server;
}

export async function startOrganizer(
  directory: string,
  {
    port = 9090,
    tls,
    secret,
    google,
    policy,
    trustedProxies = 0,
    limits,
    rateLimits,
    format2,
    review,
    propose,
  }: OrganizerOptions = {},
): Promise<Organizer> {
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  if (tls && !secret) throw Error("missing-auth-secret");
  if (tls && !policy) throw Error("missing-roster-policy");
  if (!Number.isSafeInteger(trustedProxies) || trustedProxies < 0 || trustedProxies > 16)
    throw Error("invalid-trusted-proxies");
  const rates: RateLimits = { join: 60, manage: 120, ...rateLimits };
  if (![rates.join, rates.manage].every((rate) => Number.isSafeInteger(rate) && rate >= 1))
    throw Error("invalid-rate-limits");
  if (!secret) {
    // Only for the loopback workspace. Hosted instances use a stable external secret.
    const path = join(directory, "session-secret");
    if (!existsSync(path))
      writeFileSync(path, randomBytes(48).toString("base64url"), { mode: 0o600, flag: "wx" });
    secret = readFileSync(path, "utf8");
  }
  const sessionSecret = secret;
  const host = tls ? URL.parse(tls.origin ?? "") : null;
  if (tls && (!host || host.protocol !== "https:" || host.origin !== tls.origin || !tls.bind))
    throw Error("invalid-origin");
  if (tls && !(tls.key && tls.cert)) throw Error("missing-tls-files");
  // A browser that pinned localhost or an address would refuse every other
  // plain HTTP service a developer runs there, on any port.
  const strict = host !== null && pinnable(host.hostname);
  // A management-only poll has no proposal port. It still uses the Format 2
  // dashboard and must never create a legacy election database.
  const managed = !!format2 || !!propose || !!review;
  const assets = managed ? reviewAssets : workspaceAssets;
  const publicFiles = new URL(
    managed ? "../../build/organizer-review/" : "../../build/web/remote/organizer/",
    import.meta.url,
  );
  // Set once the listening port, and with it the origin, is known.
  let ready: { origin: string; control: Control | undefined; auth: Identity } | undefined;
  const joinLimit = limiter(rates.join),
    manageLimit = limiter(rates.manage);
  // This reference is meaningful only in the registration service. The
  // private account identifier and email never enter the public roll.
  const reference = (actor: Principal): string =>
    createHmac("sha256", sessionSecret)
      .update("SafeVote/registration-account/1\0")
      .update(JSON.stringify([actor.issuer, actor.subject]))
      .digest("base64url");
  async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("Referrer-Policy", "no-referrer");
    res.setHeader("X-Content-Type-Options", "nosniff");
    if (strict) res.setHeader("Strict-Transport-Security", "max-age=63072000");
    res.setHeader(
      "Permissions-Policy",
      "camera=(), microphone=(), geolocation=(), publickey-credentials-get=(self), publickey-credentials-create=(self)",
    );
    res.setHeader(
      "Content-Security-Policy",
      "default-src 'none'; script-src 'self'; style-src 'self'; font-src 'self'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'",
    );
    const send = (status: number, data: unknown): void => {
      res.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
      res.end(JSON.stringify(data));
    };
    try {
      if (!ready) return send(503, { error: "starting" });
      const { origin, control, auth } = ready;
      if (req.headers.host !== new URL(origin).host) problem("wrong-host", 403);
      if (req.method === "POST" && req.headers.origin !== origin) problem("wrong-origin", 403);
      const path = new URL(req.url ?? "/", origin).pathname;
      const asset = assets.get(path);
      if (req.method === "GET" && asset) {
        const [file, type] = asset;
        res.setHeader("Content-Type", type);
        createReadStream(new URL(file, publicFiles))
          .on("error", () => res.destroy())
          .pipe(res);
        return;
      }
      const address = clientAddress(
        req.socket.remoteAddress,
        req.headers["x-forwarded-for"],
        trustedProxies,
      );
      if (path.startsWith("/manage/auth/")) {
        if (
          req.method === "POST" &&
          (!Number.isSafeInteger(Number(req.headers["content-length"])) ||
            Number(req.headers["content-length"]) > 65536)
        )
          problem("request-too-large", 413);
        // Replace any caller-supplied value. The account limiter reads only this header.
        req.headers[peerHeader] = address;
        return await auth.handler(req, res);
      }
      if (req.method === "POST" && /^\/(manage\/)?join\/(challenge|enroll|preview)$/.test(path)) {
        if (!control) problem("not-found", 404);
        let who: Principal | undefined;
        if (path.startsWith("/manage/")) {
          const session = await auth.resolve(req);
          if (!session) problem("sign-in-required", 401);
          who = recipient(origin, reference(session.actor));
        } else if (policy) problem("sign-in-required", 401);
        joinLimit(address);
        const { token, voter, signature } = await input(req);
        if (path.endsWith("/preview")) return send(200, control.preview(token, who));
        return send(
          200,
          path.endsWith("/challenge")
            ? control.challenge(token, voter, who)
            : control.enroll(token, voter, signature, who),
        );
      }
      if (!path.startsWith("/manage/")) problem("not-found", 404);
      const action =
        path === "/manage/api/replace"
          ? "replace"
          : path === "/manage/api/finish"
            ? "finish"
            : undefined;
      if (
        path.startsWith("/manage/api/") &&
        (!action || !format2 || req.method !== "POST" || req.url !== path)
      )
        problem("not-found", 404);
      const session = await auth.resolve(req);
      if (req.method === "GET" && path === "/manage/session") {
        return send(200, { name: session?.name ?? null, google: !!google, boundOnly: !!policy });
      }
      if (!session) problem("sign-in-required", 401);
      const { actor } = session;
      if (req.method === "GET" && req.url === "/manage/operation") {
        const operation = format2 ? await readOperation(format2, actor, reference(actor)) : null;
        return send(200, { operation });
      }
      if (req.method === "GET" && req.url === "/manage/review") {
        const ref = reference(actor);
        const assigned = review?.(actor.issuer, ref);
        if (!assigned && review && propose?.(actor.issuer, ref))
          return send(200, { review: null, canPropose: true });
        return send(200, { review: assigned?.read() ?? null });
      }
      if (req.method === "GET" && path === "/manage/reference")
        return send(200, { reference: reference(actor) });
      if (control && req.method === "GET" && path === "/manage/elections")
        return send(200, control.list(actor));
      if (req.method !== "POST") problem("not-found", 404);
      if (action || writes.has(path)) {
        // Sign-up is open, so an address is limited across all of its accounts too.
        manageLimit("address " + address);
        manageLimit("account " + actor.subject);
      }
      if (path === "/manage/approve" || path === "/manage/propose") {
        if (req.url !== path || !review) problem("not-found", 404);
        const creating = path === "/manage/propose";
        const data = await input(req, creating ? 4096 : 512);
        const age = now() - session.authenticatedAt;
        if (!Number.isSafeInteger(age) || age < 0 || age > 900)
          problem("fresh-sign-in-required", 403);
        const ref = reference(actor);
        if (creating) {
          const creator = propose?.(actor.issuer, ref);
          if (!creator) problem("review-forbidden", 403);
          const proposal = proposalInput(data);
          if (!proposal) problem("invalid-request");
          if (!(await creator.propose(proposal))) problem("stale-review", 409);
          const created = review(actor.issuer, ref);
          if (!created) problem("stale-review", 409);
          return send(200, { review: created.read() });
        }
        const { definition, roll, code } = data;
        if (
          Object.keys(data).length !== 3 ||
          typeof definition !== "string" ||
          typeof roll !== "string" ||
          typeof code !== "string" ||
          ![definition, roll, code].every((pin) => /^[a-f0-9]{64}$/.test(pin))
        )
          problem("invalid-request");
        const assigned = review(actor.issuer, ref);
        if (!assigned) problem("review-forbidden", 403);
        const approved = assigned.approve({ definition, roll, code });
        if (!approved) problem("stale-review", 409);
        return send(200, { review: approved });
      }
      if (action && format2) {
        const age = now() - session.authenticatedAt;
        if (!Number.isSafeInteger(age) || age < 0 || age > 900)
          problem("fresh-sign-in-required", 403);
        return await manageFormat2(req, res, format2, actor, action, reference(actor));
      }
      if (!control) problem("not-found", 404);
      const data = await input(req, path === "/manage/import-roster" ? 1048576 : 65536),
        { id, label, seatId, revision } = data;
      switch (path) {
        case "/manage/create":
          return send(
            201,
            control.create(actor, {
              title: data["title"],
              contests: data["contests"],
              start: data["start"],
              stop: data["stop"],
            }),
          );
        case "/manage/view":
          return send(200, control.get(actor, id));
        case "/manage/roster-request":
          return send(200, control.request(actor, id));
        case "/manage/import-roster":
          return send(200, control.importRoster(actor, id, data["signed"]));
        case "/manage/review":
          return send(200, control.review(actor, id, revision));
        case "/manage/invite":
          return send(
            201,
            control.invite(
              actor,
              id,
              label,
              data["reference"] ? recipient(origin, data["reference"]) : undefined,
            ),
          );
        case "/manage/withdraw":
          return send(200, control.withdraw(actor, id, seatId));
        case "/manage/reissue":
          return send(200, control.reissue(actor, id, seatId));
        case "/manage/freeze":
          if (!Number.isFinite(session.authenticatedAt) || now() - session.authenticatedAt > 900)
            problem("fresh-sign-in-required", 403);
          return send(200, control.freeze(actor, id, revision, data["approval"]));
        case "/manage/export":
          return send(200, control.exportElection(actor, id));
        default:
          problem("not-found", 404);
      }
    } catch (err) {
      if (res.headersSent) {
        res.destroy();
        return;
      }
      if (err instanceof Problem) return send(err.status, { error: err.message });
      // Domain errors carry a stable lowercase code. Anything else stays private.
      const code = err instanceof Error && "code" in err ? err.code : null;
      if (code === "invalid-stored-roll") return send(500, { error: code });
      if (typeof code === "string" && /^[a-z]+(-[a-z]+)+$/.test(code))
        return send(400, { error: code });
      send(500, { error: "request-failed" });
    }
  }
  const listener = (req: IncomingMessage, res: ServerResponse): void => {
    handle(req, res).catch(() => res.destroy());
  };
  const options = { requestTimeout: 30000, headersTimeout: 10000, keepAliveTimeout: 5000 };
  const server =
    tls?.key && tls.cert
      ? https({ ...options, key: readFileSync(tls.key), cert: readFileSync(tls.cert) }, listener)
      : http(options, listener);
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, tls?.bind ?? "127.0.0.1", resolve);
  });
  const bound = server.address();
  if (bound === null || typeof bound === "string") throw Error("not-listening");
  const origin = host ? host.origin : "http://localhost:" + bound.port;
  let control: Control | undefined, auth: Identity | undefined;
  server.on("close", () => {
    control?.close();
    auth?.close();
  });
  try {
    if (!managed) {
      const { openControl } = await import("../control/index.ts");
      control = openControl(join(directory, "roll.sqlite"), {
        policy,
        origin,
        ...(limits && { limits }),
      });
    }
    auth = await identity({
      origin,
      file: join(directory, "identity.sqlite"),
      secret: sessionSecret,
      google,
    });
    ready = { origin, control, auth };
  } catch (err) {
    server.close();
    throw err;
  }
  return { origin, server };
}
