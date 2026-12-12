// Trust comes from a separately provisioned private folder. No certificate
// offered by a connecting party is ever added to the trust set.
import { createPrivateKey, X509Certificate } from "node:crypto";
import { lstat } from "node:fs/promises";
import { join } from "node:path";
import { privateFolder, readRequestFile } from "./file-signer.ts";
import type { HolderIdentity } from "./holder-channel.ts";

export async function readHolderIdentity(folder: string): Promise<HolderIdentity> {
  if (!folder || /[\p{C}\p{Zl}\p{Zp}]/u.test(folder)) throw Error("holder-identity");
  const initial = await privateFolder(folder);
  const path = join(folder, "key.pem");
  async function checkKey() {
    const info = await lstat(path, { bigint: true });
    if (
      !info.isFile() ||
      info.nlink !== 1n ||
      info.uid !== initial.uid ||
      (info.mode & 0o077n) !== 0n
    )
      throw Error("holder-identity");
    return info;
  }
  const before = await checkKey();
  const cert = await readRequestFile(join(folder, "cert.pem"), 16384);
  const peer = await readRequestFile(join(folder, "peer.pem"), 16384);
  const key = await readRequestFile(path, 16384);
  try {
    const after = await checkKey();
    const current = await privateFolder(folder);
    if (
      initial.dev !== current.dev ||
      initial.ino !== current.ino ||
      before.dev !== after.dev ||
      before.ino !== after.ino ||
      before.ctimeNs !== after.ctimeNs
    )
      throw Error("holder-identity");
    const local = new X509Certificate(cert);
    const remote = new X509Certificate(peer);
    if (!local.checkPrivateKey(createPrivateKey(key)) || local.publicKey.equals(remote.publicKey))
      throw Error("holder-identity");
    return { cert, key, peer };
  } catch {
    key.fill(0);
    throw Error("holder-identity");
  }
}
