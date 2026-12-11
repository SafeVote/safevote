// The organizer session is confined to this service. It is never a voter
// credential. Only Better Auth's server-side session creates an actor.
import { DatabaseSync } from "node:sqlite";
import { randomBytes } from "node:crypto";
import { text } from "node:stream/consumers";
import { APIError, betterAuth } from "better-auth";
import { getMigrations } from "better-auth/db/migration";
import { fromNodeHeaders } from "better-auth/node";
import { passkey } from "@better-auth/passkey";
import type { BetterAuthOptions } from "better-auth";
import type { IncomingMessage, ServerResponse } from "node:http";

/** The issuer and subject established by the verified server session. */
export interface Principal {
  issuer: string;
  subject: string;
}

/** Both values come from the environment, so either may be missing until checked. */
export interface GoogleConfig {
  clientId?: string | undefined;
  clientSecret?: string | undefined;
}
export interface IdentityOptions {
  /** Canonical portal origin. It is the issuer of every organizer principal. */
  origin: string;
  /** SQLite file for accounts, passkeys and sessions. */
  file: string;
  /** At least 32 bytes. */
  secret: string | undefined;
  google?: GoogleConfig | undefined;
}
/** The header the portal overwrites with the client address it derived for rate limiting. */
export const peerHeader = "x-safevote-peer";
// The refusal a browser meets when it asks for a new account while it is signed in to one.
const signedIn = "already-signed-in";
// Better Auth names its refusals in words of its own, and a release can add to
// them. The portal answers each one in a code of its own, which its page has a
// sentence for. These are the refusals a person can meet. Any other is answered
// as invalid-request, or as request-failed when the fault is the service's.
const refusals = new Map([
  // No challenge is waiting for this step. It took too long, it was answered
  // already, or the browser did not send the cookie that names it.
  ["CHALLENGE_NOT_FOUND", "passkey-step-expired"],
  // No account here holds the passkey that answered.
  ["PASSKEY_NOT_FOUND", "unknown-passkey"],
  // What the passkey sent does not verify.
  ["AUTHENTICATION_FAILED", "passkey-refused"],
  ["FAILED_TO_VERIFY_REGISTRATION", "passkey-refused"],
  // A session appeared after the handler looked for one: the library's own
  // check of the sign-up, and the one in afterVerification below.
  ["YOU_ARE_NOT_ALLOWED_TO_REGISTER_THIS_PASSKEY", signedIn],
  [signedIn, signedIn],
]);
export interface OrganizerSession {
  actor: Principal;
  /** Unix seconds at which this session was created by a sign-in. */
  authenticatedAt: number;
}
export interface Identity {
  /**
   * Serves the allowed account routes under /manage/auth. The caller must
   * first replace the `peerHeader` request header with one address it trusts:
   * the limiter keys on it and never reads X-Forwarded-For itself.
   */
  handler(req: IncomingMessage, res: ServerResponse): Promise<void>;
  resolve(req: IncomingMessage): Promise<OrganizerSession | null>;
  close(): void;
}

export async function identity({
  origin,
  file,
  secret,
  google,
}: IdentityOptions): Promise<Identity> {
  const base = new URL(origin);
  if (!secret || Buffer.byteLength(secret) < 32) throw Error("missing-auth-secret");
  const { clientId, clientSecret } = google ?? {};
  if (google && !(clientId && clientSecret)) throw Error("incomplete-google-config");
  const db = new DatabaseSync(file);
  const settings: BetterAuthOptions = {
    appName: "SafeVote organizers",
    database: db,
    secret,
    baseURL: origin,
    basePath: "/manage/auth",
    // Provider error strings can contain identifiers, callback URLs or invite data.
    logger: { disabled: true },
    trustedOrigins: [origin],
    telemetry: { enabled: false },
    session: { expiresIn: 8 * 3600, updateAge: 3600, cookieCache: { enabled: false } },
    advanced: {
      // One address per request, set by the portal. IPv6 clients share a limit per /64.
      ipAddress: { ipAddressHeaders: [peerHeader], ipv6Subnet: 64 },
      cookiePrefix: "sv-organizer",
      useSecureCookies: base.protocol === "https:",
      defaultCookieAttributes: { httpOnly: true, sameSite: "lax", path: "/manage" },
    },
    account: { accountLinking: { enabled: false }, encryptOAuthTokens: true },
    // This service starts an authorization-code redirect. A caller-supplied
    // provider token must never mint a fresh organizer session.
    socialProviders:
      clientId && clientSecret
        ? { google: { clientId, clientSecret, disableIdTokenSignIn: true } }
        : {},
    rateLimit: { enabled: true, window: 60, max: 60 },
    plugins: [
      passkey({
        rpID: base.hostname,
        rpName: "SafeVote organizers",
        origin,
        authenticatorSelection: { residentKey: "required", userVerification: "required" },
        registration: {
          requireSession: false,
          resolveUser: async () => {
            // No unverified email address or client-supplied subject can claim an existing account.
            const handle = randomBytes(20).toString("hex");
            return { id: "pending-" + handle, name: "Organizer " + handle.slice(0, 8) };
          },
          afterVerification: async ({ ctx, user }) => {
            // Existing sessions cannot turn this sign-up flow into account linking.
            // The handler below refuses them before the browser asks for a passkey.
            // Should one still arrive here, it meets the same coded refusal. A plain
            // Error would be answered as a failure of the service.
            if (!/^pending-[0-9a-f]{40}$/.test(user.id))
              throw APIError.from("CONFLICT", { code: signedIn, message: signedIn });
            const created = await ctx.context.internalAdapter.createUser(
              {
                name: user.name,
                email: user.id + "@organizer.invalid",
                emailVerified: false,
              },
              { method: "passkey" },
            );
            return { userId: created.id };
          },
        },
      }),
    ],
  };
  async function initialize() {
    try {
      // Switching to WAL can itself wait on a writer finishing a commit.
      db.exec("PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON;");
      const migrations = await getMigrations(settings);
      await migrations.runMigrations();
      return betterAuth(settings);
    } catch (error) {
      db.close();
      throw error;
    }
  }
  const auth = await initialize();
  const routes = new Set([
    "GET /passkey/generate-register-options",
    "POST /passkey/verify-registration",
    "GET /passkey/generate-authenticate-options",
    "POST /passkey/verify-authentication",
    "POST /sign-out",
  ]);
  if (google) {
    routes.add("POST /sign-in/social");
    routes.add("GET /callback/google");
  }
  const signUp = new Set([
    "GET /passkey/generate-register-options",
    "POST /passkey/verify-registration",
  ]);
  const resolve = async (req: IncomingMessage): Promise<OrganizerSession | null> => {
    const session = await auth.api.getSession({
      headers: fromNodeHeaders(req.headers),
      query: { disableCookieCache: true, disableRefresh: true },
    });
    if (!session || session.session.userId !== session.user.id) return null;
    return {
      actor: { issuer: origin, subject: session.user.id },
      authenticatedAt: Math.floor(+new Date(session.session.createdAt) / 1000),
    };
  };
  return {
    handler: async (req, res) => {
      const url = new URL(req.url ?? "/", origin);
      const path = url.pathname.slice("/manage/auth".length);
      const route = req.method + " " + path;
      // Every refusal leaves as the rest of the portal's do: a status and one code.
      const refuse = (status: number, code: string): void => {
        res.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
        res.end(JSON.stringify({ error: code }));
      };
      // Better Auth can put provider details in the error query. Return only
      // a fixed local destination and a one-shot flag, never the query itself.
      const signInFailure = (target: URL): boolean => {
        if (!google || target.origin !== origin) return false;
        if (
          target.pathname !== "/manage/auth/error" &&
          target.pathname !== "/manage/auth/error/register"
        )
          return false;
        const page = target.pathname.endsWith("/register") ? "/register" : "/";
        res.writeHead(303, { Location: page + "#signin=failed" });
        res.end();
        return true;
      };
      if (req.method === "GET" && signInFailure(url)) return;
      if (!routes.has(route)) return refuse(404, "not-found");
      // An account is made only for a browser that is signed in to none. The
      // library would begin the ceremony for the account of the session, the
      // browser would ask its owner for a new passkey, and only then would the
      // passkey be refused. Refuse before anything is asked of the person.
      if (signUp.has(route) && (await resolve(req))) return refuse(409, signedIn);
      // The portal has already bounded the body and checked the host and the origin.
      const response = await auth.handler(
        new Request(url, {
          method: req.method ?? "GET",
          headers: fromNodeHeaders(req.headers),
          ...(req.method === "POST" && { body: await text(req) }),
        }),
      );
      // A refusal can still clear the cookie of the step it ended.
      const cookies = response.headers.getSetCookie();
      if (cookies.length > 0) res.setHeader("Set-Cookie", cookies);
      if (response.status < 400) {
        const location = response.headers.get("location");
        if (
          route === "GET /callback/google" &&
          location &&
          signInFailure(new URL(location, origin))
        )
          return;
        for (const [name, value] of response.headers)
          if (name !== "set-cookie") res.setHeader(name, value);
        res.writeHead(response.status);
        res.end(Buffer.from(await response.arrayBuffer()));
        return;
      }
      if (response.status === 429) {
        // Better Auth's limiter answers with a sentence of its own and no code.
        // Say what the portal's limiter says, and when to come back.
        const wait = response.headers.get("x-retry-after");
        if (wait !== null) res.setHeader("Retry-After", wait);
        return refuse(429, "slow-down");
      }
      // A fault of the service is not put down to the passkey, whatever it is called.
      if (response.status >= 500) return refuse(response.status, "request-failed");
      const body: unknown = await response.json().catch(() => null);
      const named = typeof body === "object" && body !== null && "code" in body ? body.code : null;
      refuse(
        response.status,
        (typeof named === "string" ? refusals.get(named) : undefined) ?? "invalid-request",
      );
    },
    resolve,
    close: () => db.close(),
  };
}
