// One local operator controls every role and a simulated clock. Keep this
// separate from deployed servers. No route accepts a path, command or key file.
import { randomBytes, timingSafeEqual } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type IncomingMessage } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { openIntake } from "../../remote/intake.ts";
import { finish, setup, type Manifest } from "../../remote/operations.ts";
import { auditRecord } from "../../remote/evidence.ts";
import { audit, read } from "../../remote/shared.ts";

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
const types = {
  html: "text/html; charset=utf-8",
  css: "text/css; charset=utf-8",
  js: "text/javascript; charset=utf-8",
  woff2: "font/woff2",
};
const openTime = 1_700_000_000;

class RequestError extends Error {
  status: number;
  constructor(status: number, code: string) {
    super(code);
    this.status = status;
  }
}

async function body(req: IncomingMessage): Promise<unknown> {
  if (req.headers["content-type"] !== "application/json")
    throw new RequestError(415, "content-type");
  const chunks: Buffer[] = [];
  let n = 0;
  for await (const chunk of req) {
    n += chunk.length;
    if (n > 65536) throw new RequestError(413, "request-too-large");
    chunks.push(chunk);
  }
  const text = Buffer.concat(chunks).toString("utf8");
  // This demo only accepts canonical arrays and strings in the ballot protocol.
  if (/[^a-zA-Z0-9".,_[\]\-]/.test(text)) throw new RequestError(400, "invalid-request");
  try {
    const value = JSON.parse(text);
    if (JSON.stringify(value) !== text) throw Error();
    return value;
  } catch {
    throw new RequestError(400, "invalid-request");
  }
}

type Run = {
  dir: string;
  pin: string;
  stop: number;
  voter: string;
  receipts: string[][];
  closed: boolean;
  result?: Awaited<ReturnType<typeof evidence>>;
};

async function evidence(run: Run) {
  const original = join(run.dir, "public", "result.ndjson");
  const record = readFileSync(original, "utf8");
  const proofs = await Promise.all(
    run.receipts.map(async (ticket) => (await auditRecord(run.pin, original, ticket)).result),
  );
  if (
    proofs[0].receipt !== "superseded" ||
    proofs[1].receipt !== "counted" ||
    proofs[1].turnout !== 1 ||
    proofs[1].admissions !== 2
  )
    throw Error("unexpected-recount");

  // Preserve the sum, syntax, proofs and receipts. Only the claimed winner changes.
  const lines = record.trimEnd().split("\n");
  const tally = JSON.parse(lines.pop()!);
  const totals: string[] = tally[2];
  const winner = totals.indexOf("1");
  if (tally[0] !== "tally" || totals.length !== 3 || winner < 0) throw Error("unexpected-tally");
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

export async function startDev({ port = 0 } = {}) {
  const root = mkdtempSync(join(tmpdir(), "safevote-dev-"));
  const token = randomBytes(32).toString("base64url");
  const expected = Buffer.from("Bearer " + token);
  let active: Run | undefined, origin: string, host: string;
  let running: Promise<unknown> | undefined, closing: Promise<void> | undefined;

  async function operate(path: string, input: unknown) {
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
        const trust = read(join(dir, "public", "election.json"));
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
      if (
        !Array.isArray(input) ||
        !Array.isArray(input[0]) ||
        input[0][0] !== run.voter ||
        !["1", "2"].includes(input[0][1])
      )
        throw new RequestError(400, "invalid-packet");
      const box = await openIntake(
        join(run.dir, "intake"),
        () => openTime + run.receipts.length + 1,
      );
      try {
        const receipt = await box.accept(input);
        run.receipts[Number(receipt[1])] = receipt;
        return receipt;
      } catch {
        throw new RequestError(400, "cast-rejected");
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

  const server = createServer(
    { requestTimeout: 15000, headersTimeout: 10000, keepAliveTimeout: 3000 },
    async (req, res) => {
      res.setHeader("Cache-Control", "no-store");
      res.setHeader("Referrer-Policy", "no-referrer");
      res.setHeader("X-Content-Type-Options", "nosniff");
      res.setHeader("Cross-Origin-Resource-Policy", "same-origin");
      res.setHeader(
        "Content-Security-Policy",
        "default-src 'none'; script-src 'self'; style-src 'self'; font-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
      );
      function send(status: number, value: unknown) {
        res.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
        res.end(JSON.stringify(value));
      }
      try {
        if (req.headers.host !== host) throw new RequestError(403, "wrong-host");
        const path = req.url ?? "";
        const asset = assets.get(path);
        if (req.method === "GET" && asset) {
          const bytes = readFileSync(new URL("../../build/web/" + asset, import.meta.url));
          res.writeHead(200, { "Content-Type": types[asset.split(".").at(-1)!] });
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
        running = operate(path, input);
        try {
          send(200, await running);
        } finally {
          running = undefined;
        }
      } catch (error) {
        if (error instanceof RequestError) send(error.status, { error: error.message });
        else send(500, { error: "rehearsal-failed" });
      }
    },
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
  host = "127.0.0.1:" + (server.address() as AddressInfo).port;
  origin = "http://" + host;
  function close() {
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
