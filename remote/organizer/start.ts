import { readFileSync } from "node:fs";
import { startOrganizer } from "./server.ts";
import type { TlsOptions } from "./server.ts";
process.umask(0o077);
const [dir = "organizer-data", port = "9090", tlsFile] = process.argv.slice(2);
// Optional settings, each a whole number:
//   SAFEVOTE_TRUSTED_PROXIES  reverse proxies in front of this process whose
//                             X-Forwarded-For entries are believed. Default 0.
//   SAFEVOTE_MAX_ELECTIONS    elections one account may create. Default 256.
//   SAFEVOTE_MAX_INVITATIONS  invitation links issued per election. Default 16384.
const {
  GOOGLE_CLIENT_ID: clientId,
  GOOGLE_CLIENT_SECRET: clientSecret,
  SAFEVOTE_AUTH_SECRET: secret,
  SAFEVOTE_ROSTER_POLICY: policyFile,
  SAFEVOTE_TRUSTED_PROXIES: trustedProxies,
  SAFEVOTE_MAX_ELECTIONS: elections,
  SAFEVOTE_MAX_INVITATIONS: invitations,
} = process.env;
const json = (file: string): unknown => JSON.parse(readFileSync(file, "utf8"));
function count(name: string, value: string | undefined): number | undefined {
  if (value === undefined || value === "") return undefined;
  if (!/^\d{1,9}$/.test(value)) throw Error("invalid-" + name);
  return Number(value);
}
// startOrganizer checks the origin, bind address and file paths before use.
function tlsOptions(file: string): TlsOptions {
  const value = json(file);
  if (typeof value !== "object" || value === null) throw Error("invalid-tls-config");
  const fields: Record<string, unknown> = { ...value };
  const options: TlsOptions = {};
  for (const name of ["origin", "bind", "cert", "key"] as const) {
    const text = fields[name];
    if (typeof text === "string") options[name] = text;
    else if (text !== undefined) throw Error("invalid-tls-config");
  }
  return options;
}
const proxies = count("trusted-proxies", trustedProxies),
  maxElections = count("max-elections", elections),
  maxInvitations = count("max-invitations", invitations);
const { origin } = await startOrganizer(dir, {
  port: Number(port),
  tls: tlsFile ? tlsOptions(tlsFile) : undefined,
  policy: policyFile ? json(policyFile) : undefined,
  secret,
  google: clientId || clientSecret ? { clientId, clientSecret } : undefined,
  ...(proxies !== undefined && { trustedProxies: proxies }),
  limits: {
    ...(maxElections !== undefined && { elections: maxElections }),
    ...(maxInvitations !== undefined && { invitations: maxInvitations }),
  },
});
console.log("SafeVote organizer workspace at " + origin);
