// Synthetic signing only. Lean checks the request and supplies all component
// inputs. Only public messages, keys and binding data enter the native process.
import { spawnSync } from "node:child_process";
import { sign, type KeyObject } from "node:crypto";
import { fileURLToPath } from "node:url";

const exe = fileURLToPath(new URL("../../.lake/build/bin/safevote", import.meta.url));
type Kind = "row" | "record" | "checkpoint";
type Keys = { readonly mlDsa: KeyObject; readonly p384: KeyObject };
const validScope = (value: unknown): value is string =>
  typeof value === "string" && /^[0-9a-f]{64}$/.test(value);
const invalidInput = (kind: Kind) =>
  kind === "checkpoint" ? "Invalid test checkpoint input" : "Invalid test signing input";

// Bound the representative to the fixed composite framing plus a one-byte
// context length. The two platform contexts are 33 and 20 bytes respectively.
const success = /^ok ((?:[0-9a-f]{2}){130,385}) ([0-9a-f]{66}) (-|[0-9a-f]{40})\n$/;

export function signComposite(
  kind: Kind,
  role: string,
  input: Uint8Array,
  keys: Keys,
  scope?: string,
  third?: KeyObject,
): Buffer {
  // Only bounded text arguments cross argv. Lean selects the permitted roles.
  if (typeof role !== "string" || !/^[a-z-]{1,64}$/.test(role))
    throw Error("Invalid test signing role");
  if (
    !(input instanceof Uint8Array) ||
    !input.length ||
    input.length > 16 * 1024 * 1024 ||
    (scope !== undefined && !validScope(scope))
  )
    throw Error(invalidInput(kind));
  return signChecked(kind, ["signing-input", "test", kind, role, scope ?? "-"], input, keys, third);
}

/** The device provides its own raw public key. The statement alone enters
 * the representative after Lean checks its binding to the handle and key. */
export function signDeviceBallot(
  code: string,
  handle: Uint8Array,
  publicKey: Uint8Array,
  input: Uint8Array,
  keys: Keys,
  beforeSign?: () => true,
): Buffer {
  if (
    !validScope(code) ||
    !(handle instanceof Uint8Array) ||
    handle.length !== 32 ||
    !(publicKey instanceof Uint8Array) ||
    publicKey.length !== 2049 ||
    !(input instanceof Uint8Array) ||
    !input.length ||
    input.length > 1048576
  )
    throw Error(invalidInput("row"));
  return signChecked(
    "row",
    ["device-signing-input", "test", code],
    Buffer.concat([handle, publicKey, input]),
    keys,
    undefined,
    beforeSign,
  );
}

function signChecked(
  kind: Kind,
  args: string[],
  input: Uint8Array,
  keys: Keys,
  third?: KeyObject,
  beforeSign?: () => true,
) {
  const child = spawnSync(exe, args, {
    env: {},
    input: Buffer.from(input),
    encoding: "utf8",
    maxBuffer: 1024,
    timeout: 120000,
  });
  if (child.error || child.signal || child.stderr) throw Error("verifier-failure");
  if (child.status === 1 && child.stdout === "refuse signing.role\n")
    throw Error("Invalid test signing role");
  if (child.status === 1 && child.stdout === "refuse signing.input\n")
    throw Error(invalidInput(kind));
  const [, value, ml, slh] = success.exec(child.stdout) ?? [];
  if (child.status !== 0 || !value || !ml || !slh || (kind === "record") !== (slh !== "-"))
    throw Error("verifier-failure");
  const representative = Buffer.from(value, "hex");
  const mlContext = Buffer.from(ml, "hex");
  const slhContext = slh === "-" ? undefined : Buffer.from(slh, "hex");
  if (!!third !== !!slhContext) throw Error("verifier-failure");
  // A durable device must commit the spend after Lean validation, before
  // either private key is used. An async or missing acknowledgement fails.
  if (beforeSign) {
    const spent: unknown = beforeSign();
    if (spent !== true) throw Error("device-refused");
  }
  const signatures = [
    sign(null, representative, { key: keys.mlDsa, context: mlContext }),
    sign("sha384", representative, { key: keys.p384, dsaEncoding: "ieee-p1363" }),
  ];
  if (third && slhContext)
    signatures.push(sign(null, representative, { key: third, context: slhContext }));
  return Buffer.concat(signatures);
}
