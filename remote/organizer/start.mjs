import { readFileSync } from "node:fs";
import { startOrganizer } from "./server.mjs";
process.umask(0o077);
const [dir = "organizer-data", port = "9090", tlsFile] = process.argv.slice(2);
const {
  GOOGLE_CLIENT_ID: clientId,
  GOOGLE_CLIENT_SECRET: clientSecret,
  SAFEVOTE_AUTH_SECRET: secret,
} = process.env;
const { origin } = await startOrganizer(dir, {
  port: Number(port),
  tls: tlsFile ? JSON.parse(readFileSync(tlsFile, "utf8")) : null,
  secret,
  google: clientId || clientSecret ? { clientId, clientSecret } : null,
});
console.log("SafeVote organizer workspace at " + origin);
