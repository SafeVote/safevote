// One local operator controls every role and a simulated clock. Keep this
// separate from deployed servers. No route accepts a path, command or key file.
import { randomBytes, timingSafeEqual } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { openIntake } from "../../remote/intake.ts";
import { finish, setup, type Manifest } from "../../remote/operations.ts";
import { auditRecord, type Recount } from "../../remote/evidence.ts";
import { audit, read, type Receipt } from "../../remote/shared.ts";

const manifest: Manifest = {
  title: "Cedar County library vote",
  contests: [["Should the library open on Sundays?", ["Yes", "No"]]],
};
const assets = new Map([
  ["/", "scripts/dev/index.html"],
  ...[
    "scripts/dev/style.css",
    "scripts/dev/app.js",
    "remote/protocol.js",
    "remote/recount.js",
    "ui/web/example.js",
    "ui/web/verifier.js",
    "ui/web/fonts/source-sans-3.woff2",
    "ui/web/fonts/stix-two-text.woff2",
  ].map((name): [string, string] => ["/" + name, name]),
]);
const types = new Map([
  ["html", "text/html; charset=utf-8"],
  ["css", "text/css; charset=utf-8"],
  ["js", "text/javascript; charset=utf-8"],
  ["woff2", "font/woff2"],
]);
const openTime = 1_700_000_000;
const isList = (value: unknown): value is unknown[] => Array.isArray(value);

class RequestError extends Error {
  status: number;
  constructor(status: number, code: string) {
    super(code);
    this.status = status;
  }
}

// The shared intake and verifier report refusals as plain Errors. Keep the
// recognized names explicit. A new error, a runtime exception or a database
// fault is never evidence against a ballot. Never log an exception, URL,
// header, path, packet or verifier output.
const ballotChecks = new Set([
  "unknown-key",
  "invalid-envelope",
  "invalid-voter-signature",
  "revision-conflict",
  "outside-window",
  "invalid-ballot-shape",
  "invalid-contest",
  "wrong-contest-size",
  "invalid-selection-proof",
  "invalid-contest-proof",
  "invalid-wire",
  "invalid-hex",
  "invalid-group-width",
  "invalid-chunk",
  "collection-limit",
  "invalid-rsa-width",
]);
class BallotRefusal extends Error {}

// During close the same ballot rules apply to rows read back from the board.
const evidenceChecks = new Set([
  ...ballotChecks,
  "invalid-header",
  "invalid-roll",
  "incomplete-roll",
  "invalid-admission",
  "invalid-order",
  "invalid-share",
  "invalid-share-proof",
  "invalid-share-set",
  "duplicate-guardian",
  "need-two-guardians",
  "wrong-total-size",
  "contest-total-mismatch",
  "noncanonical-record",
  "truncated-record",
  "unexpected-row",
  "wrong-record-stage",
  "unexpected-recount",
  "unexpected-tally",
  "tampering-not-detected",
  "election-pin-mismatch",
  "roll-mismatch",
  "wrong-intake-key",
  "verifier-disagreement",
  "invalid-quorum",
  "invalid-receipt",
  "wrong-total",
  "frozen-board-changed",
  "conflicting-close",
]);
const systemCodes = new Set(["ENOENT", "EACCES", "ENOSPC", "ERR_SQLITE_ERROR", "ETIMEDOUT"]);
function ruleName(error: unknown): string {
  return error instanceof Error && error.name === "Error" && !("code" in error)
    ? error.message
    : "";
}

function failure(step: string, error: unknown): { status: number; code: string } {
  const name = ruleName(error);
  const system =
    error instanceof Error && "code" in error && typeof error.code === "string" ? error.code : "";
  const report = (status: number, code: string, detail: string) => {
    console.error(`SafeVote rehearsal: ${step} ${status} ${code} (${detail})`);
    return { status, code };
  };
  if (error instanceof BallotRefusal) return report(422, "cast-rejected", error.message);
  if (evidenceChecks.has(name)) return report(422, "check-failed", name);
  if (name === "verifier-timeout" || name === "verifier-failure" || name === "verifier-unavailable")
    return report(503, "verifier-unavailable", name);
  return report(500, "rehearsal-failed", systemCodes.has(system) ? system : "unexpected-fault");
}

async function body(req: IncomingMessage): Promise<unknown> {
  if (req.headers["content-type"] !== "application/json")
    throw new RequestError(415, "content-type");
  const chunks: Buffer[] = [];
  let n = 0;
  for await (const chunk of req) {
    const part: unknown = chunk;
    if (!Buffer.isBuffer(part)) throw new RequestError(400, "invalid-request");
    n += part.length;
    if (n > 65536) throw new RequestError(413, "request-too-large");
    chunks.push(part);
  }
  const text = Buffer.concat(chunks).toString("utf8");
  // This demo only accepts canonical arrays and strings in the ballot protocol.
  if (/[^a-zA-Z0-9".,_[\]-]/.test(text)) throw new RequestError(400, "invalid-request");
  try {
    const value: unknown = JSON.parse(text);
    if (JSON.stringify(value) !== text) throw Error("not-canonical");
    return value;
  } catch {
    throw new RequestError(400, "invalid-request");
  }
}

export type Evidence = { record: string; changed: string; proofs: Recount[]; rejection: string };
type Run = {
  dir: string;
  pin: string;
  stop: number;
  voter: string;
  receipts: Receipt[];
  closed: boolean;
  result?: Evidence;
};
export type DevServer = {
  origin: string;
  url: string;
  server: Server;
  close: () => Promise<void>;
  directory: string;
};

async function evidence(run: Run): Promise<Evidence> {
  const original = join(run.dir, "public", "result.ndjson");
  const record = readFileSync(original, "utf8");
  const proofs = await Promise.all(
    run.receipts.map(async (ticket) => (await auditRecord(run.pin, original, ticket)).result),
  );
  const [first, second] = proofs;
  if (
    first?.receipt !== "superseded" ||
    second?.receipt !== "counted" ||
    second.turnout !== 1 ||
    second.admissions !== 2
  )
    throw Error("unexpected-recount");

  // Preserve the sum, syntax, proofs and receipts. Only the claimed winner changes.
  const lines = record.trimEnd().split("\n");
  const tally: unknown = JSON.parse(lines.pop() ?? "");
  const totals = isList(tally) ? tally[2] : undefined;
  if (!isList(tally) || tally[0] !== "tally" || !isList(totals) || totals.length !== 3)
    throw Error("unexpected-tally");
  const winner = totals.indexOf("1");
  if (winner < 0) throw Error("unexpected-tally");
  totals[winner] = "0";
  totals[(winner + 1) % totals.length] = "1";
  const changed = [...lines, JSON.stringify(tally), ""].join("\n");
  const copy = join(run.dir, "changed.ndjson");
  writeFileSync(copy, changed, { flag: "wx", mode: 0o600 });
  try {
    audit("recount", run.pin, copy);
  } catch (error) {
    if (error instanceof Error && error.message === "wrong-total")
      return { record, changed, proofs, rejection: error.message };
    throw error;
  }
  throw Error("tampering-not-detected");
}

export async function startDev({ port = 0 }: { port?: number } = {}): Promise<DevServer> {
  const root = mkdtempSync(join(tmpdir(), "safevote-dev-"));
  const token = randomBytes(32).toString("base64url");
  const expected = Buffer.from("Bearer " + token);
  let active: Run | undefined,
    origin = "",
    host = "";
  let running: Promise<unknown> | undefined, closing: Promise<void> | undefined;

  async function operate(path: string, input: unknown): Promise<unknown> {
    if (path === "/api/start") {
      if (typeof input !== "string" || !/^[89a-f][0-9a-f]{510}[13579bdf]$/.test(input))
        throw new RequestError(400, "invalid-voter-key");
      const dir = join(root, randomBytes(12).toString("hex"));
      try {
        const { pin, stop } = await setup(dir, {
          manifest,
          registered: [input],
          start: openTime,
          seconds: 60,
        });
        const trust: unknown = read(join(dir, "public", "election.json"));
        if (active) rmSync(active.dir, { recursive: true, force: true });
        active = { dir, pin, stop, voter: input, receipts: [], closed: false };
        return trust;
      } catch (error) {
        rmSync(dir, { recursive: true, force: true });
        throw error;
      }
    }
    const run = active;
    if (!run) throw new RequestError(409, "start-first");
    if (path === "/api/cast") {
      if (run.closed) throw new RequestError(409, "already-closed");
      const ballot = isList(input) ? input[0] : undefined;
      if (!isList(ballot) || ballot[0] !== run.voter || !(ballot[1] === "1" || ballot[1] === "2"))
        throw new RequestError(400, "invalid-packet");
      const box = await openIntake(
        join(run.dir, "intake"),
        () => openTime + run.receipts.length + 1,
      );
      try {
        const receipt = await box.accept(input);
        run.receipts[Number(receipt[1])] = receipt;
        return receipt;
      } catch (error) {
        const name = ruleName(error);
        if (ballotChecks.has(name)) throw new BallotRefusal(name);
        throw error;
      } finally {
        box.close();
      }
    }
    if (input !== run.pin || run.receipts.length !== 2)
      throw new RequestError(409, "two-returns-required");
    if (run.result) return run.result;
    run.closed = true;
    await finish(run.dir, () => run.stop);
    run.result = await evidence(run);
    return run.result;
  }

  const voterScript = existsSync(new URL("../../build/web/remote/wasm.enabled", import.meta.url))
    ? "script-src 'self' 'wasm-unsafe-eval'; worker-src blob:"
    : "script-src 'self'";
  async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("Referrer-Policy", "no-referrer");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Cross-Origin-Resource-Policy", "same-origin");
    res.setHeader(
      "Content-Security-Policy",
      `default-src 'none'; ${voterScript}; style-src 'self'; font-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`,
    );
    function send(status: number, value: unknown): void {
      res.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
      res.end(JSON.stringify(value));
    }
    let step = "request";
    try {
      if (req.headers.host !== host) throw new RequestError(403, "wrong-host");
      const path = req.url ?? "";
      const asset = assets.get(path);
      if (req.method === "GET" && asset) {
        step = "asset";
        const bytes = readFileSync(new URL("../../build/web/" + asset, import.meta.url));
        const type = types.get(asset.slice(asset.lastIndexOf(".") + 1));
        res.writeHead(200, type === undefined ? {} : { "Content-Type": type });
        res.end(bytes);
        return;
      }
      if (req.method !== "POST" || !["/api/start", "/api/cast", "/api/finish"].includes(path))
        throw new RequestError(404, "not-found");
      const credential = Buffer.from(req.headers.authorization ?? "");
      if (
        req.headers.origin !== origin ||
        credential.length !== expected.length ||
        !timingSafeEqual(credential, expected)
      )
        throw new RequestError(403, "unauthorized");
      const input = await body(req);
      if (running || closing) throw new RequestError(409, "busy");
      // The route allowlist above excludes arbitrary paths and query strings.
      step = path;
      running = operate(path, input);
      try {
        send(200, await running);
      } finally {
        running = undefined;
      }
    } catch (error) {
      if (error instanceof RequestError) send(error.status, { error: error.message });
      else {
        const { status, code } = failure(step, error);
        send(status, { error: code });
      }
    }
  }
  const server = createServer(
    { requestTimeout: 15000, headersTimeout: 10000, keepAliveTimeout: 3000 },
    (req, res) => void handle(req, res),
  );
  try {
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(port, "127.0.0.1", resolve);
    });
  } catch (error) {
    rmSync(root, { recursive: true, force: true });
    throw error;
  }
  const address = server.address();
  if (address === null || typeof address === "string") throw Error("not-listening");
  host = "127.0.0.1:" + address.port;
  origin = "http://" + host;
  function close(): Promise<void> {
    return (closing ??= (async () => {
      const stopped = new Promise<void>((resolve) => server.close(() => resolve()));
      server.closeAllConnections();
      await Promise.allSettled([stopped, running]);
      rmSync(root, { recursive: true, force: true });
    })());
  }
  return { origin, url: origin + "/#session=" + token, server, close, directory: root };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const app = await startDev();
  console.log(
    "\nOpen this private link in your browser\n\n  " +
      app.url +
      "\n\nKeep this terminal open. Press Ctrl-C to stop and remove the temporary election.\n",
  );
  for (const signal of ["SIGINT", "SIGTERM"] as const)
    process.once(signal, () => {
      void app.close();
    });
}
