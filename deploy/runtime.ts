// Resolve explicit pin and per-process credentials. Never log the connection
// string. Avoid URL-derived overrides of pg's certificate verification.
import type { ConnectionOptions } from "node:tls";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { PoolConfig } from "pg";
import { read, type BoxTrust } from "../remote/shared.ts";
import { checkedTrust, need } from "./postgres/wire.ts";

type Env = Record<string, string | undefined>;
export type DatabaseOptions = PoolConfig & { ssl: ConnectionOptions };
export function connectionOptions(env: Env): DatabaseOptions {
  const file = env["SV_DATABASE_URL_FILE"];
  const raw = file ? readFileSync(file, "utf8").trim() : env["SV_DATABASE_URL"];
  need(raw, "missing-database-url");
  let u: URL;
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
  const ssl: ConnectionOptions = { rejectUnauthorized: true, servername: u.hostname };
  const ca = env["SV_CA_FILE"];
  if (ca) ssl.ca = readFileSync(ca, "utf8");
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
export function configuration(dir: string, pin: string | undefined): BoxTrust {
  const trust: unknown = read(join(dir, "election.json"));
  need(pin && Array.isArray(trust) && trust[0] === pin, "wrong-deployment-pin");
  return checkedTrust(trust);
}
