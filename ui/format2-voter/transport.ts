// Voter-origin transport only. The caller still needs independent pins and
// Lean verification of the returned public history, head and own receipt.
export interface Pins {
  definition: string;
  election: string;
}
export interface Head {
  size: number;
  root: string;
}

const limit = 16 * 1024 * 1024;
const encoded = (n: number) => 4 * Math.ceil(n / 3);
const maxReply = encoded(limit) + 512;

function invalid(): never {
  throw Error("invalid-response");
}

export function encode(bytes: Uint8Array): string {
  if (!(bytes instanceof Uint8Array) || !bytes.length || bytes.length > limit)
    throw Error("invalid-request");
  // Keep each call below browser argument limits and pad only the last chunk.
  const chunk = 3 * 8192;
  let text = "";
  for (let i = 0; i < bytes.length; i += chunk)
    text += btoa(String.fromCharCode(...bytes.subarray(i, i + chunk)));
  return text;
}

export function decode(text: string, maxBytes: number): Uint8Array {
  if (
    !Number.isSafeInteger(maxBytes) ||
    maxBytes < 1 ||
    maxBytes > limit ||
    typeof text !== "string" ||
    !text.length ||
    text.length % 4 ||
    text.length > encoded(maxBytes)
  )
    invalid();
  let raw: string;
  try {
    raw = atob(text);
  } catch {
    return invalid();
  }
  if (raw.length > maxBytes || btoa(raw) !== text) invalid();
  const result = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) result[i] = raw.charCodeAt(i);
  return result;
}

function digest(value: unknown): value is string {
  return typeof value === "string" && /^[0-9a-f]{64}$/.test(value);
}
function size(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= 256;
}

function context({ definition, election }: Pins): Pins {
  if (!digest(definition) || !digest(election)) throw Error("invalid-request");
  // Project the two public fields explicitly. Callers may also hold a signer.
  return { definition, election };
}

async function bounded(response: Response, status: 200 | 409) {
  const length = response.headers.get("content-length");
  if (
    response.status !== status ||
    response.redirected ||
    !response.body ||
    response.headers.get("cache-control") !== "no-store" ||
    !/^application\/json(?:;\s*charset=utf-8)?$/i.test(
      response.headers.get("content-type") ?? "",
    ) ||
    (length !== null && (!/^[1-9]\d*$/.test(length) || Number(length) > maxReply))
  )
    invalid();

  // Enforce the bound even for chunked and compressed responses. Never hand
  // an unbounded body to Response.json() or Response.arrayBuffer().
  const reader = response.body.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
  let received = 0,
    text = "";
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      received += value.byteLength;
      if (received > maxReply) invalid();
      text += decoder.decode(value, { stream: true });
    }
    if (length !== null && !response.headers.has("content-encoding") && Number(length) !== received)
      invalid();
    return text + decoder.decode();
  } finally {
    reader.releaseLock();
  }
}

/** Same compact, bounded JSON framing on the two separate origins. */
export async function boundedJson(
  response: Response,
  expectedStatus: 200 | 409 = 200,
): Promise<unknown> {
  try {
    const text = await bounded(response, expectedStatus);
    const value: unknown = JSON.parse(text);
    if (JSON.stringify(value) !== text) invalid();
    return value;
  } catch {
    void response.body?.cancel().catch(() => undefined);
    return invalid();
  }
}

type Path = "/api/head" | "/api/cast";
type FetchPort = (
  path: Path,
  request: {
    method: "POST";
    headers: { "Content-Type": "application/json" };
    signal: AbortSignal;
    body: string;
  },
) => Promise<Response>;
export interface VoterTransport {
  readonly current: (pins: Pins) => Promise<{ head: Head; history: Uint8Array }>;
  readonly cast: (pins: Pins, head: Head, submission: Uint8Array) => Promise<Uint8Array>;
}

async function post(send: FetchPort, path: Path, body: string) {
  let response: Response;
  try {
    response = await send(path, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      signal: AbortSignal.timeout(120000),
      body,
    });
  } catch {
    throw Error("unavailable");
  }
  if (path === "/api/cast" && response.status === 409) {
    const reason = await boundedJson(response, 409);
    if (
      reason &&
      typeof reason === "object" &&
      Object.keys(reason).length === 1 &&
      "error" in reason &&
      reason.error === "outside-window"
    )
      throw Error("outside-window");
    return invalid();
  }
  const value = await boundedJson(response);
  if (
    !value ||
    typeof value !== "object" ||
    Array.isArray(value) ||
    !("history" in value) ||
    typeof value.history !== "string"
  )
    invalid();
  return { ...value, history: value.history };
}

/** The host binds the destination once. Calls can supply only protocol fields. */
export function voterTransport(send: FetchPort): VoterTransport {
  return {
    async current(pins) {
      const data = await post(send, "/api/head", JSON.stringify(context(pins)));
      if (
        Object.keys(data).length !== 3 ||
        !("size" in data) ||
        !size(data.size) ||
        !("root" in data) ||
        !digest(data.root)
      )
        invalid();
      return { head: { size: data.size, root: data.root }, history: decode(data.history, limit) };
    },
    async cast(pins, { size: count, root }, submission) {
      if (!size(count) || !digest(root)) throw Error("invalid-request");
      const data = await post(
        send,
        "/api/cast",
        JSON.stringify({
          ...context(pins),
          head: { size: count, root },
          submission: encode(submission),
        }),
      );
      if (Object.keys(data).length !== 1) invalid();
      return decode(data.history, limit);
    },
  };
}

const browser = voterTransport((path, request) =>
  fetch(path, {
    ...request,
    mode: "same-origin",
    credentials: "omit",
    cache: "no-store",
    redirect: "error",
    referrerPolicy: "origin",
  }),
);
export const readHead: VoterTransport["current"] = browser.current;
export const castBallot: VoterTransport["cast"] = browser.cast;
