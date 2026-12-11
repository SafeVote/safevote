// Local rehearsal only. A custodian provisions one synthetic record key in a
// private directory and exposes a role-scoped capability to its own process.
import { createPrivateKey, generateKeyPairSync } from "node:crypto";
import {
  closeSync,
  constants,
  fstatSync,
  fsyncSync,
  lstatSync,
  openSync,
  readSync,
  writeFileSync,
} from "node:fs";
import { dirname } from "node:path";
import type { AuthoritySigner } from "./authorities.ts";
import { generateTestKey } from "./checkpoint.ts";
import { signerFromTestKeys } from "./signing.ts";

const magic = Buffer.from("SV-test-count-key-1\n");
const maxBytes = 32768;

function directory(path: string): void {
  const stat = lstatSync(dirname(path));
  if (!stat.isDirectory() || stat.uid !== process.getuid?.() || stat.mode & 0o077)
    throw Error("test-count-key-directory");
}

export function provisionTestCountKey(path: string): Buffer {
  directory(path);
  const pair = generateTestKey();
  const third = generateKeyPairSync("slh-dsa-sha2-192s").privateKey;
  const signer = signerFromTestKeys("record", pair, third);
  const bytes = Buffer.concat([
    magic,
    ...[pair.mlDsa, pair.p384, third]
      .map((key) => key.export({ type: "pkcs8", format: "pem" }))
      .map((pem) => Buffer.from(pem)),
  ]);
  const fd = openSync(path, "wx", 0o600);
  try {
    writeFileSync(fd, bytes);
    fsyncSync(fd);
  } finally {
    bytes.fill(0);
    closeSync(fd);
  }
  const dir = openSync(dirname(path), constants.O_RDONLY);
  try {
    fsyncSync(dir);
  } finally {
    closeSync(dir);
  }
  return signer.publicKey;
}

export function openTestCountKey(
  path: string,
  role: "close-row" | "count-row" = "count-row",
): AuthoritySigner {
  directory(path);
  if (role !== "count-row" && role !== "close-row") throw Error("unexpected-role");
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  let bytes: Buffer;
  try {
    const st = fstatSync(fd);
    if (
      !st.isFile() ||
      st.uid !== process.getuid?.() ||
      st.mode & 0o077 ||
      st.size > maxBytes ||
      st.nlink !== 1
    )
      throw Error("test-count-key-file");
    bytes = Buffer.alloc(st.size);
    let offset = 0;
    while (offset < bytes.length) {
      const n = readSync(fd, bytes, offset, bytes.length - offset, null);
      if (!n) throw Error("test-count-key-file");
      offset += n;
    }
    if (readSync(fd, Buffer.alloc(1), 0, 1, null)) throw Error("test-count-key-file");
  } finally {
    closeSync(fd);
  }
  try {
    if (!bytes.subarray(0, magic.length).equals(magic) || bytes.length > maxBytes)
      throw Error("test-count-key-file");
    const pem = bytes.subarray(magic.length).toString("latin1");
    const keys = pem.match(
      /-----BEGIN PRIVATE KEY-----\n[A-Za-z0-9+/=\n]+-----END PRIVATE KEY-----\n/g,
    );
    if (!keys || keys.length !== 3 || keys.join("") !== pem) throw Error("test-count-key-file");
    const [mlDsa, p384, slhDsa] = keys;
    if (!mlDsa || !p384 || !slhDsa) throw Error("test-count-key-file");
    const signer = signerFromTestKeys(
      "record",
      { mlDsa: createPrivateKey(mlDsa), p384: createPrivateKey(p384) },
      createPrivateKey(slhDsa),
    );
    return {
      get publicKey() {
        return signer.publicKey;
      },
      async sign(kind, value, scope) {
        if (kind !== role) throw Error("unexpected-role");
        return signer.sign(kind, value, scope);
      },
    };
  } finally {
    bytes.fill(0);
  }
}
