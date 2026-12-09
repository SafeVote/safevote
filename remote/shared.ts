/* oxlint-disable import/no-unassigned-import -- these classic scripts register the SafeVote* globals when loaded */
import "../ui/web/example.ts";
import "../ui/web/verifier.ts";
import "./protocol.ts";
/* oxlint-enable import/no-unassigned-import */
import { spawn, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { readFileSync, writeFileSync, openSync, closeSync } from "node:fs";
import type { PathLike } from "node:fs";
import { generateKeyPairSync, createPublicKey, constants, sign } from "node:crypto";
import type { CipherWire, GroupWire, WebVerifier } from "../ui/web/verifier.ts";
import type { BoxProtocol } from "./protocol.ts";
import type { Aggregate, BoardSummary, ProposedClose, RecountSummary } from "./recount.ts";

export type * from "../ui/web/verifier.ts";
export type * from "./protocol.ts";
export type * from "./recount.ts";

/** What the Lean verifier returns for each one-shot `safevote-1` operation. */
export interface VerifierChecks {
  "box-config": { check: "box-config"; electionPin: string; key: GroupWire; slope: GroupWire };
  "box-envelope": { check: "box-envelope"; electionPin: string; tracker: string; revision: number };
  "box-receipt": { check: "box-receipt"; electionPin: string; tracker: string; position: number };
  "box-recount": RecountSummary;
}
export type VerifierOperation = keyof VerifierChecks;
/** What the Lean verifier returns for each streaming mode over a record file. */
export interface AuditSummaries {
  inspect: ProposedClose;
  aggregate: Aggregate;
  recount: RecountSummary;
}
export type AuditMode = keyof AuditSummaries;

export const B: BoxProtocol = globalThis.SafeVoteBox,
  W: WebVerifier = globalThis.SafeVoteWeb;
/** Reads a JSON file. The caller must narrow the result before trusting its shape. */
export const read = (file: PathLike): unknown => JSON.parse(readFileSync(file, "utf8"));
/** Writes a new owner-only JSON file and refuses to replace an existing one. */
export const save = (file: PathLike, value: unknown): void =>
  writeFileSync(file, JSON.stringify(value) + "\n", { mode: 0o600, flag: "wx", flush: true });
const exe = fileURLToPath(new URL("../.lake/build/bin/safevote", import.meta.url));
// One-shot checks sit on the hosted request path, so a stuck verifier must not hold it.
const verifyTimeoutMs = 30000;
/** A fresh 2048-bit RSA private key as PKCS#8 PEM. */
export const privateKey = (): string => {
  const pem = generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey.export({
    format: "pem",
    type: "pkcs8",
  });
  if (typeof pem !== "string") throw Error("invalid-key");
  return pem;
};
/** The hex modulus of a PEM private or public key. */
export const publicKey = (secret: string): string => {
  const { n } = createPublicKey(secret).export({ format: "jwk" });
  if (n === undefined) throw Error("invalid-key");
  return Buffer.from(n, "base64url").toString("hex");
};
/** An RSA-PSS SHA-256 signature in hex, as every SafeVote role signs. */
export const signature = (secret: string, bytes: Uint8Array): string =>
  sign("sha256", bytes, {
    key: secret,
    padding: constants.RSA_PKCS1_PSS_PADDING,
    saltLength: 32,
  }).toString("hex");

type Guard<T> = (value: unknown) => value is T;
type Fields = Record<string, unknown>;
const isFields = (x: unknown): x is Fields =>
  typeof x === "object" && x !== null && !Array.isArray(x);
const isText = (x: unknown): x is string => typeof x === "string";
const isCount = (x: unknown): x is number => Number.isSafeInteger(x);
const isGroup = (x: unknown): x is GroupWire =>
  Array.isArray(x) && x.length === 2 && x.every(isText);
const isCipher = (x: unknown): x is CipherWire =>
  Array.isArray(x) && x.length === 2 && x.every(isGroup);
const isBoard = (r: unknown): r is Fields & BoardSummary =>
  isFields(r) &&
  isText(r["electionPin"]) &&
  isText(r["close"]) &&
  isCount(r["admissions"]) &&
  isCount(r["turnout"]);
const isChecked = <Op extends string>(r: unknown, op: Op): r is Fields & { check: Op } =>
  isFields(r) && r["check"] === op && isText(r["electionPin"]);
const outcomes: readonly unknown[] = [
  "not-requested",
  "outside-close",
  "slot-conflict",
  "counted",
  "superseded",
] satisfies RecountSummary["receipt"][];
const isRecount: Guard<RecountSummary> = (r): r is RecountSummary =>
  isBoard(r) &&
  r["check"] === "verified-recount" &&
  outcomes.includes(r["receipt"]) &&
  Array.isArray(r["totals"]) &&
  r["totals"].every(isCount);
const checks: { [Op in VerifierOperation]: Guard<VerifierChecks[Op]> } = {
  "box-config": (r): r is VerifierChecks["box-config"] =>
    isChecked(r, "box-config") && isGroup(r["key"]) && isGroup(r["slope"]),
  "box-envelope": (r): r is VerifierChecks["box-envelope"] =>
    isChecked(r, "box-envelope") && isText(r["tracker"]) && isCount(r["revision"]),
  "box-receipt": (r): r is VerifierChecks["box-receipt"] =>
    isChecked(r, "box-receipt") && isText(r["tracker"]) && isCount(r["position"]),
  "box-recount": isRecount,
};
const summaries: { [Mode in AuditMode]: Guard<AuditSummaries[Mode]> } = {
  inspect: (r): r is ProposedClose => isBoard(r) && r["check"] === "proposed-close",
  aggregate: (r): r is Aggregate =>
    isBoard(r) &&
    r["check"] === "witnessed-aggregate" &&
    Array.isArray(r["aggregate"]) &&
    r["aggregate"].every(isCipher),
  recount: isRecount,
};

// Returns the verifier's own result object untouched: callers save and compare it byte for byte.
function result<T>(bytes: Uint8Array, code: number | null, guard: Guard<T>): T {
  const r: unknown = JSON.parse(Buffer.from(bytes).toString("utf8"));
  if (!isFields(r) || !r["ok"] || code !== 0)
    throw Error((isFields(r) && isText(r["error"]) && r["error"]) || "verifier-failure");
  const checked = r["result"];
  if (!guard(checked)) throw Error("verifier-failure");
  return checked;
}
/** Runs one check in the Lean verifier. Throws `verifier-timeout` if it does not answer in time. */
export function verify<Op extends VerifierOperation>(
  op: Op,
  trust: unknown,
  body: unknown,
): VerifierChecks[Op] {
  const p = spawnSync(exe, [], {
    input: JSON.stringify(["safevote-1", op, trust, body]),
    timeout: verifyTimeoutMs,
  });
  if (p.error)
    throw "code" in p.error && p.error.code === "ETIMEDOUT" ? Error("verifier-timeout") : p.error;
  return result(p.stdout, p.status, checks[op]);
}
/** Streams a record file through the Lean verifier in the given mode. */
export function audit<Mode extends AuditMode>(
  mode: Mode,
  pin: string,
  file: PathLike,
): AuditSummaries[Mode] {
  const fd = openSync(file, "r");
  try {
    const args = [mode, pin];
    const p = spawnSync(exe, args, { stdio: [fd, "pipe", "inherit"], timeout: 3600000 });
    if (p.error) throw p.error;
    return result(p.stdout, p.status, summaries[mode]);
  } finally {
    closeSync(fd);
  }
}
/** Checks a signed ballot envelope without blocking the event loop. */
export function checkEnvelope(
  trust: unknown,
  body: unknown,
): Promise<VerifierChecks["box-envelope"]> {
  return new Promise((resolve, reject) => {
    const p = spawn(exe, [], { timeout: 30000 });
    const chunks: Buffer[] = [];
    p.on("error", reject);
    p.stdout.on("data", (chunk: Buffer) => chunks.push(chunk));
    p.stderr.resume();
    p.stdin.on("error", reject);
    p.once("close", (code) => {
      try {
        resolve(result(Buffer.concat(chunks), code, checks["box-envelope"]));
      } catch (err) {
        reject(err);
      }
    });
    p.stdin.end(JSON.stringify(["safevote-1", "box-envelope", trust, body]));
  });
}
