// Container health probe. Requests "/" on a loopback HTTP port using the
// localhost Host header the practice services expect. One-shot jobs leave
// SV_HEALTH_PORT unset and report healthy.
import { request } from "node:http";

const text = process.env["SV_HEALTH_PORT"];
if (text === undefined || text === "") process.exit(0);
const port = Number(text);
if (!Number.isSafeInteger(port) || port < 1 || port > 65535) process.exit(1);

const probe = request(
  { host: "127.0.0.1", port, path: "/", method: "GET", headers: { Host: `localhost:${port}` } },
  (response) => {
    response.resume();
    process.exit(response.statusCode !== undefined && response.statusCode < 500 ? 0 : 1);
  },
);
probe.setTimeout(4000, () => process.exit(1));
probe.on("error", () => process.exit(1));
probe.end();
