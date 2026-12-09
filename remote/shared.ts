import "../ui/web/example.ts";
import "../ui/web/verifier.ts";
import "./protocol.ts";
import { spawn, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { readFileSync, writeFileSync, openSync, closeSync } from "node:fs";
import { generateKeyPairSync, createPublicKey, constants, sign } from "node:crypto";
export const B = globalThis.SafeVoteBox,
  W = globalThis.SafeVoteWeb;
export const read = (file) => JSON.parse(readFileSync(file, "utf8"));
export const save = (file, value) =>
  writeFileSync(file, JSON.stringify(value) + "\n", { mode: 0o600, flag: "wx", flush: true });
const exe = fileURLToPath(new URL("../.lake/build/bin/safevote", import.meta.url));
export const privateKey = () =>
  generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey.export({
    format: "pem",
    type: "pkcs8",
  });
export const publicKey = (secret) =>
  Buffer.from(createPublicKey(secret).export({ format: "jwk" }).n, "base64url").toString("hex");
export const signature = (secret, bytes) =>
  sign("sha256", bytes, {
    key: secret,
    padding: constants.RSA_PKCS1_PSS_PADDING,
    saltLength: 32,
  }).toString("hex");

function result(bytes, code) {
  const r = JSON.parse(bytes);
  if (!r.ok || code !== 0) throw Error(r.error || "verifier-failure");
  return r.result;
}
export function verify(op, trust, body) {
  const p = spawnSync(exe, [], { input: JSON.stringify(["safevote-1", op, trust, body]) });
  if (p.error) throw p.error;
  return result(p.stdout, p.status);
}
export function audit(mode: string, pin: string, file: string, receipt?: unknown) {
  const fd = openSync(file, "r");
  try {
    const args = [mode, pin];
    if (receipt) args.push(JSON.stringify(receipt));
    const p = spawnSync(exe, args, { stdio: [fd, "pipe", "inherit"], timeout: 3600000 });
    if (p.error) throw p.error;
    return result(p.stdout, p.status);
  } finally {
    closeSync(fd);
  }
}
export function checkEnvelope(trust, body) {
  return new Promise<{ tracker: string; electionPin: string }>((resolve, reject) => {
    const p = spawn(exe, [], { timeout: 30000 });
    const chunks = [];
    p.on("error", reject);
    p.stdout.on("data", (chunk) => chunks.push(chunk));
    p.stderr.resume();
    p.stdin.on("error", reject);
    p.once("close", (code) => {
      try {
        resolve(result(Buffer.concat(chunks), code));
      } catch (err) {
        reject(err);
      }
    });
    p.stdin.end(JSON.stringify(["safevote-1", "box-envelope", trust, body]));
  });
}
