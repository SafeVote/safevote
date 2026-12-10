// Synthetic signing only. Lean checks the request and supplies all component
// inputs. Only the original public message goes to the native process.
import { spawnSync } from "node:child_process";
import { sign, type KeyObject } from "node:crypto";
import { fileURLToPath } from "node:url";

const exe = fileURLToPath(new URL("../../.lake/build/bin/safevote", import.meta.url));
type Kind = "row" | "record" | "checkpoint";

// Bound the representative to the fixed composite framing plus a one-byte
// context length. The two platform contexts are 33 and 20 bytes respectively.
const success = /^ok ((?:[0-9a-f]{2}){130,385}) ([0-9a-f]{66}) (-|[0-9a-f]{40})\n$/;

function signingInput(kind: Kind, role: string, input: Uint8Array, scope?: string) {
  // Only bounded text arguments cross argv. Lean selects the permitted roles.
  if (typeof role !== "string" || !/^[a-z-]{1,64}$/.test(role))
    throw Error("Invalid test signing role");
  const invalid =
    kind === "checkpoint" ? "Invalid test checkpoint input" : "Invalid test signing input";
  if (
    !(input instanceof Uint8Array) ||
    !input.length ||
    input.length > 16 * 1024 * 1024 ||
    (scope !== undefined && (typeof scope !== "string" || !/^[0-9a-f]{64}$/.test(scope)))
  )
    throw Error(invalid);
  const child = spawnSync(exe, ["signing-input", "test", kind, role, scope ?? "-"], {
    env: {},
    input: Buffer.from(input),
    encoding: "utf8",
    maxBuffer: 1024,
    timeout: 120000,
  });
  if (child.error || child.signal || child.stderr) throw Error("verifier-failure");
  if (child.status === 1 && child.stdout === "refuse signing.role\n")
    throw Error("Invalid test signing role");
  if (child.status === 1 && child.stdout === "refuse signing.input\n") throw Error(invalid);
  const [, value, ml, slh] = success.exec(child.stdout) ?? [];
  if (child.status !== 0 || !value || !ml || !slh || (kind === "record") !== (slh !== "-"))
    throw Error("verifier-failure");
  return {
    representative: Buffer.from(value, "hex"),
    mlContext: Buffer.from(ml, "hex"),
    slhContext: slh === "-" ? undefined : Buffer.from(slh, "hex"),
  };
}

export function signComposite(
  kind: Kind,
  role: string,
  input: Uint8Array,
  keys: { readonly mlDsa: KeyObject; readonly p384: KeyObject },
  scope?: string,
  third?: KeyObject,
): Buffer {
  const { representative, mlContext, slhContext } = signingInput(kind, role, input, scope);
  if (!!third !== !!slhContext) throw Error("verifier-failure");
  const signatures = [
    sign(null, representative, { key: keys.mlDsa, context: mlContext }),
    sign("sha384", representative, { key: keys.p384, dsaEncoding: "ieee-p1363" }),
  ];
  if (third && slhContext)
    signatures.push(sign(null, representative, { key: third, context: slhContext }));
  return Buffer.concat(signatures);
}
