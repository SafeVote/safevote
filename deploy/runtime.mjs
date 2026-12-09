// Resolve explicit pin and per-process credentials. Never log the connection
// string. Avoid URL-derived overrides of pg's certificate verification.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { Pool } from "pg";
import { B, read, verify } from "../remote/shared.mjs";
const { need } = B;
export function connectionOptions(env) {
  const raw = env.SV_DATABASE_URL_FILE
    ? readFileSync(env.SV_DATABASE_URL_FILE, "utf8").trim()
    : env.SV_DATABASE_URL;
  need(raw, "missing-database-url");
  let u;
  try {
    u = new URL(raw);
  } catch {
    throw Error("invalid-database-url");
  }
  need(
    ["postgres:", "postgresql:"].includes(u.protocol) &&
      u.username &&
      u.password &&
      u.hostname &&
      !u.hash &&
      /^\/[a-zA-Z0-9_.-]+$/.test(u.pathname),
    "invalid-database-url",
  );
  for (const [k, v] of u.searchParams)
    need(
      (k === "sslmode" && ["require", "verify-full"].includes(v)) ||
        (k === "channel_binding" && v === "require"),
      "unsupported-database-parameter",
    );
  const ssl = { rejectUnauthorized: true, servername: u.hostname };
  if (env.SV_CA_FILE) ssl.ca = readFileSync(env.SV_CA_FILE, "utf8");
  return {
    host: u.hostname,
    port: Number(u.port || 5432),
    database: u.pathname.slice(1),
    user: decodeURIComponent(u.username),
    password: decodeURIComponent(u.password),
    ssl,
    enableChannelBinding: true,
    connectionTimeoutMillis: 5000,
    query_timeout: 30000,
    keepAlive: true,
    max: 6,
  };
}
export function database(env = process.env) {
  const pool = new Pool(connectionOptions(env));
  pool.on("error", () => console.error("Database connection lost"));
  return pool;
}
export function configuration(dir, pin) {
  const trust = read(join(dir, "election.json"));
  need(pin && trust[0] === pin, "wrong-deployment-pin");
  verify("box-config", trust, []);
  return trust;
}
export function guarded(fn) {
  process.umask(0o077);
  fn().catch((err) => {
    // Avoid echoing database errors, parameters, identities or a credential URL.
    const reason = /^[a-z]+(?:-[a-z]+)+$/.test(err.message) ? err.message : "operation-failed";
    console.error("SafeVote stopped", reason);
    process.exitCode = 1;
  });
}
