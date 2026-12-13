// Test-mode transport. Hosts authenticate before reading a request body.
// The caller cannot choose a database, signer, guardian mode or election.
import type { IncomingMessage, ServerResponse } from "node:http";
import { isFields, type Fields } from "../fields.ts";
import type { Head, Pins, Reissued } from "./recording.ts";
import type { ElectionService } from "./service.ts";
import type { Outcome } from "./operator.ts";

export const mib: number = 1024 * 1024;
const encodedLimit = (bytes: number) => Math.ceil(bytes / 3) * 4;

export class RequestError extends Error {
  status: number;
  constructor(status: number, code: string) {
    super(code);
    this.status = status;
  }
}
export function invalid(): never {
  throw new RequestError(400, "invalid-request");
}
export function shape(x: Fields, ...keys: string[]): void {
  if (Object.keys(x).length !== keys.length || !keys.every((key) => Object.hasOwn(x, key)))
    invalid();
}
export function hex(value: unknown): string {
  if (typeof value !== "string" || !/^[a-f0-9]{64}$/.test(value)) invalid();
  return value;
}
export function head(value: unknown): Head {
  if (!isFields(value)) invalid();
  const { size, root } = value;
  shape(value, "size", "root");
  if (typeof size !== "number" || !Number.isInteger(size) || size < 1 || size > 256) invalid();
  return { size, root: hex(root) };
}
export function binary(value: unknown, max: number): Buffer {
  if (typeof value !== "string" || !value.length) invalid();
  if (value.length > encodedLimit(max)) throw new RequestError(413, "request-too-large");
  const data = Buffer.from(value, "base64");
  if (data.length > max) throw new RequestError(413, "request-too-large");
  // Re-encode on three-byte boundaries so padding occurs only at the end.
  // Avoid materializing a second full base64 string for a 16 MiB ballot.
  if (encodedLimit(data.length) !== value.length) invalid();
  const block = 3 * 16384;
  for (let i = 0; i < data.length; i += block) {
    if (!value.startsWith(data.toString("base64", i, i + block), (i / 3) * 4)) invalid();
  }
  return data;
}
// A runtime or database fault must not be reported as a rejected ballot.
// Do not echo exceptions, paths, headers, credentials, or submitted bytes.
const conflict = new Set([
  "outside-window",
  "still-open",
  "recording-frozen",
  "recording-pending",
  "stale-head",
  "unexpected-revision",
  "journal-conflict",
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
  "credential.webauthn",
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
export function failure(step: string, error: unknown): RequestError {
  if (error instanceof RequestError) return error;
  const name =
    error instanceof Error && error.name === "Error" && !("code" in error) ? error.message : "";
  if (name === "release-suspended") return new RequestError(503, name);
  if (conflict.has(name)) return new RequestError(409, name);
  if (name === "Invalid test signing input") return new RequestError(400, "invalid-request");
  if (name === "verifier-failure" || name === "verifier-timeout" || name === "verifier-unavailable")
    return new RequestError(503, "verifier-unavailable");
  if (refused.has(name))
    return new RequestError(422, step === "/api/cast" ? "cast-rejected" : "check-failed");
  return new RequestError(500, "rehearsal-failed");
}
// Inspect headers without starting the upload. A chunked body can grow to
// the full route limit. The reader enforces the same bound as the host.
export function bodyLimit(req: IncomingMessage, path: string): number | RequestError {
  if (req.headers["content-type"] !== "application/json")
    return new RequestError(415, "content-type");
  const max =
    path === "/api/cast"
      ? encodedLimit(16 * mib) + 512
      : path === "/api/sign"
        ? encodedLimit(mib) + 256
        : 512;
  const length = Number(req.headers["content-length"]);
  if (length > max) return new RequestError(413, "request-too-large");
  return Number.isSafeInteger(length) && length >= 0 ? length : max;
}
function canonical(text: string): Fields {
  const x: unknown = JSON.parse(text);
  // Reject duplicate fields, alternate numeric spellings, and escapes.
  if (!isFields(x) || JSON.stringify(x) !== text) invalid();
  return x;
}

// A normal cast ends with one large unescaped string. Parse and round-trip
// just the surrounding JSON when its contents cannot affect JSON syntax.
// Other field orders and spellings still take the general path. binary()
// checks canonical base64 and the decoded limit after the usual pin checks.
function castFields(text: string): Fields {
  const key = ',"submission":"';
  const offset = text.slice(0, 512).indexOf(key);
  if (offset >= 0 && text.endsWith('"}')) {
    const start = offset + key.length;
    const value = text.slice(start, -2);
    if (!/[^A-Za-z0-9+/=]/.test(value)) {
      const fields = canonical(text.slice(0, start) + '"}');
      if (fields["submission"] !== "") invalid();
      fields["submission"] = value;
      return fields;
    }
  }
  return canonical(text);
}

export async function body(req: IncomingMessage, path: string): Promise<Fields> {
  const max = bodyLimit(req, path);
  if (max instanceof RequestError) throw max;
  // A declared length is already bounded. Fill a single buffer as bytes
  // arrive instead of retaining every chunk and concatenating a second copy.
  // Never allocate the route maximum up front for a tiny chunked request.
  const declared = req.headers["content-length"] !== undefined;
  const chunks: Buffer[] = [];
  let bytes: Buffer | undefined;
  let size = 0;
  for await (const chunk of req) {
    const part: unknown = chunk;
    if (!Buffer.isBuffer(part)) invalid();
    if (size + part.length > max) throw new RequestError(413, "request-too-large");
    if (!declared) chunks.push(part);
    else {
      bytes ??= Buffer.alloc(max);
      bytes.set(part, size);
    }
    size += part.length;
  }
  try {
    const text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(
      bytes?.subarray(0, size) ?? Buffer.concat(chunks, size),
    );
    return path === "/api/cast" ? castFields(text) : canonical(text);
  } catch {
    return invalid();
  }
}

// The host resolves exactly one role for the authenticated principal and
// election. Supply only the capability for that role. An approved reissue
// is selected by the registrar, never by an untrusted JSON parameter.
export type Grant = { pins: Pins } & (
  | { role: "voter"; port: ElectionService["voter"] }
  | { role: "registrar"; port: { readonly replace: (expected: Head) => Promise<Reissued> } }
  | {
      role: "operator";
      port: { readonly finish: (expected: Head) => Promise<Outcome> };
      report?: (
        expected: Head,
        tally: Uint8Array,
      ) => Promise<{ counted: number; totals: number[] }>;
    }
);
export type Authorize = (req: IncomingMessage) => Promise<Grant | undefined>;
const roles = new Map([
  ["/api/head", "voter"],
  ["/api/cast", "voter"],
  ["/api/replace", "registrar"],
  ["/api/finish", "operator"],
]);
// Detach the approved operation from mutable session state before a slow
// upload yields. Service ports are immutable and bound to one store.
function snapshot(grant: Grant): Grant {
  const pins = { ...grant.pins };
  return { ...grant, pins };
}
async function dispatch(path: string, grant: Grant, input: Fields) {
  const keys = ["definition", "election"];
  if (path !== "/api/head") keys.push("head");
  if (path === "/api/cast") keys.push("submission");
  shape(input, ...keys);
  if (
    hex(input["definition"]) !== grant.pins.definition ||
    hex(input["election"]) !== grant.pins.election
  )
    throw new RequestError(409, "stale-election");
  if (grant.role === "voter" && path === "/api/head") {
    const { size, root, history } = await grant.port.head();
    return { size, root, history: history.toString("base64") };
  }
  const expected = head(input["head"]);
  if (grant.role === "operator") {
    const result = await grant.port.finish(expected);
    const tally = Buffer.from(result.tally);
    if (grant.report) {
      const { counted, totals } = await grant.report(expected, tally);
      return { tally: tally.toString("base64"), counted, totals };
    }
    return { tally: tally.toString("base64") };
  }
  const result =
    grant.role === "voter"
      ? await grant.port.cast(expected, binary(input["submission"], 16 * mib))
      : await grant.port.replace(expected);
  return { history: result.history.toString("base64") };
}

/** Mount only behind an origin- and session-checking authorizer. No default
 * identity, development session token, signing route or public listener. */
export function format2Routes(
  authorize: Authorize,
): (req: IncomingMessage, res: ServerResponse) => Promise<void> {
  return async (req, res) => {
    const path = req.url ?? "";
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Cross-Origin-Resource-Policy", "same-origin");
    try {
      const role = roles.get(path);
      if (req.method !== "POST" || !role) throw new RequestError(404, "not-found");
      const grant = await authorize(req);
      if (!grant || grant.role !== role) throw new RequestError(403, "unauthorized");
      const result = await dispatch(path, snapshot(grant), await body(req, path));
      res.end(JSON.stringify(result));
    } catch (error) {
      const problem = failure(path, error);
      res.statusCode = problem.status;
      res.end(
        JSON.stringify({ error: problem.status === 500 ? "service-failed" : problem.message }),
      );
    }
  };
}
