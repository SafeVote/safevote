// Loopback only. The bearer lets one local user exercise every synthetic
// role. Routes never accept a key, executable or filesystem path.
import { randomBytes, timingSafeEqual } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { isFields, type Fields } from "../../remote/results.ts";
import { openRehearsal, type PublicAccount, type Rehearsal, type View } from "./election.ts";

const assets = new Map([
  ["/", "scripts/dev/index.html"],
  ...[
    "scripts/dev/style.css",
    "scripts/dev/app.js",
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
const routes = new Set(["/api/start", "/api/sign", "/api/cast", "/api/replace", "/api/finish"]);
const mib = 1024 * 1024;
const encodedLimit = (bytes: number) => Math.ceil(bytes / 3) * 4;

class RequestError extends Error {
  status: number;
  constructor(status: number, code: string) {
    super(code);
    this.status = status;
  }
}
function invalid(): never {
  throw new RequestError(400, "invalid-request");
}
function shape(x: Fields, ...keys: string[]) {
  if (Object.keys(x).length !== keys.length || !keys.every((key) => Object.hasOwn(x, key)))
    invalid();
}
function hex(value: unknown): string {
  if (typeof value !== "string" || !/^[a-f0-9]{64}$/.test(value)) invalid();
  return value;
}
function head(value: unknown) {
  if (!isFields(value)) invalid();
  const { size, root } = value;
  shape(value, "size", "root");
  if (typeof size !== "number" || !Number.isInteger(size) || size < 1 || size > 256) invalid();
  return { size, root: hex(root) };
}
function binary(value: unknown, max: number) {
  if (typeof value !== "string" || !value.length) invalid();
  if (value.length > encodedLimit(max)) throw new RequestError(413, "request-too-large");
  const data = Buffer.from(value, "base64");
  if (data.length > max) throw new RequestError(413, "request-too-large");
  if (data.toString("base64") !== value) invalid();
  return data;
}
function voter({ handle, credential }: PublicAccount) {
  return { handle: handle.toString("base64"), credential: credential.toString("base64") };
}
function view({ size, root, history }: View) {
  return { size, root, history: history.toString("base64") };
}

// A runtime or database fault must not be reported as a rejected ballot.
// Do not echo exceptions, paths, headers, credentials, or submitted bytes.
const conflict = new Set([
  "recording-frozen",
  "recording-pending",
  "stale-head",
  "unexpected-revision",
]);
const refused = new Set([
  "invalid-wire",
  "limits.exceeded",
  "encoding.shape",
  "encoding.truncated",
  "encoding.trailing",
  "encoding.not-shortest",
  "encoding.indefinite",
  "encoding.reserved",
  "encoding.bad-utf8",
  "encoding.major-type",
  "encoding.depth",
  "encoding.size",
  "encoding.control-char",
  "encoding.token",
  "row.unknown-critical",
  "row.id",
  "row.public",
  "row.body-digest",
  "ballot.handle",
  "ballot.state",
  "ballot.replacement",
  "ballot.revision",
  "ballot.credential",
  "ballot.signature",
  "ballot.style",
  "ballot.part",
  "ballot.shape",
  "ballot.column-count",
  "row.oversize",
  "row.missing",
  "suite.element",
  "proof.selection",
  "proof.limit",
]);
function failure(step: string, error: unknown): RequestError {
  if (error instanceof RequestError) return error;
  const name =
    error instanceof Error && error.name === "Error" && !("code" in error) ? error.message : "";
  if (conflict.has(name)) return new RequestError(409, name);
  if (name === "Invalid test signing input") return new RequestError(400, "invalid-request");
  if (name === "verifier-failure" || name === "verifier-timeout" || name === "verifier-unavailable")
    return new RequestError(503, "verifier-unavailable");
  if (refused.has(name))
    return new RequestError(422, step === "/api/cast" ? "cast-rejected" : "check-failed");
  return new RequestError(500, "rehearsal-failed");
}
async function body(req: IncomingMessage, path: string): Promise<Fields> {
  if (req.headers["content-type"] !== "application/json")
    throw new RequestError(415, "content-type");
  const max =
    path === "/api/cast"
      ? encodedLimit(16 * mib) + 512
      : path === "/api/sign"
        ? encodedLimit(mib) + 256
        : 512;
  if (Number(req.headers["content-length"]) > max) throw new RequestError(413, "request-too-large");
  let size = 0;
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    const part: unknown = chunk;
    if (!Buffer.isBuffer(part)) invalid();
    size += part.length;
    if (size > max) throw new RequestError(413, "request-too-large");
    chunks.push(part);
  }
  try {
    const text = Buffer.concat(chunks).toString("utf8");
    const x: unknown = JSON.parse(text);
    // Reject duplicate fields, alternate numeric spellings, and escapes.
    if (!isFields(x) || JSON.stringify(x) !== text) invalid();
    return x;
  } catch {
    return invalid();
  }
}

type Run = {
  dir: string;
  election: Rehearsal;
  second: boolean;
  signature?: { revision: number; message: Buffer; signature: string };
};
function dispose(run: Run | undefined) {
  if (!run) return;
  try {
    run.election.close();
  } finally {
    rmSync(run.dir, { recursive: true, force: true });
  }
}
export type DevServer = {
  origin: string;
  url: string;
  server: Server;
  close: () => Promise<void>;
  directory: string;
};

export async function startDev({ port = 0 }: { port?: number } = {}): Promise<DevServer> {
  const root = mkdtempSync(join(tmpdir(), "safevote-dev-"));
  const token = randomBytes(32).toString("base64url");
  const authorization = Buffer.from("Bearer " + token);
  let active: Run | undefined,
    origin = "",
    host = "";
  let running: Promise<unknown> | undefined, closing: Promise<void> | undefined;

  async function operate(path: string, input: Fields): Promise<unknown> {
    if (path === "/api/start") {
      shape(input);
      const dir = mkdtempSync(join(root, "election-"));
      let election: Rehearsal;
      try {
        election = await openRehearsal(join(dir, "recording.sqlite"));
      } catch (error) {
        rmSync(dir, { recursive: true, force: true });
        throw error;
      }
      const prior = active;
      active = { dir, election, second: false };
      dispose(prior);
      return { pins: election.pins, view: view(election.initial), voter: voter(election.voter) };
    }
    const run = active;
    if (!run) throw new RequestError(409, "start-first");
    const { election } = run;
    if (hex(input["definition"]) !== election.pins.definition)
      throw new RequestError(409, "stale-election");
    if (path === "/api/sign") {
      shape(input, "definition", "revision", "message");
      const revision = input["revision"];
      if (revision !== 1 && revision !== 2) invalid();
      if (run.second) throw new RequestError(409, "unexpected-revision");
      const message = binary(input["message"], mib);
      // A lost signing response must not randomize the same pending return.
      // Retire the cached response as soon as its revision is admitted.
      const prior = run.signature;
      if (prior && prior.revision === revision && prior.message.equals(message))
        return { signature: prior.signature };
      const signature = election.sign(revision, message).toString("base64");
      run.signature = { revision, message, signature };
      return { signature };
    }
    const expected = head(input["head"]);
    if (path === "/api/cast") {
      shape(input, "definition", "head", "submission");
      const receipt = await election.cast(expected, binary(input["submission"], 16 * mib));
      if (receipt.revision === 2) run.second = true;
      if (run.signature?.revision === receipt.revision) delete run.signature;
      return { history: receipt.history.toString("base64") };
    }
    shape(input, "definition", "head");
    if (path === "/api/replace") {
      const result = await election.replace(expected);
      return { view: view(result.view), voter: voter(result.voter) };
    }
    if (!run.second) throw new RequestError(409, "two-returns-required");
    const { tally } = await election.finish(expected);
    return { tally: tally.toString("base64") };
  }

  async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("Referrer-Policy", "no-referrer");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Cross-Origin-Resource-Policy", "same-origin");
    res.setHeader(
      "Content-Security-Policy",
      `default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; worker-src blob:; style-src 'self'; font-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`,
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
      if (req.method !== "POST" || !routes.has(path)) throw new RequestError(404, "not-found");
      const credential = Buffer.from(req.headers.authorization ?? "");
      if (
        req.headers.origin !== origin ||
        credential.length !== authorization.length ||
        !timingSafeEqual(credential, authorization)
      )
        throw new RequestError(403, "unauthorized");
      const input = await body(req, path);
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
      const problem = failure(step, error);
      send(problem.status, { error: problem.message });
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
      try {
        dispose(active);
        active = undefined;
      } finally {
        rmSync(root, { recursive: true, force: true });
      }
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
