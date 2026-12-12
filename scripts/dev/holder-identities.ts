// Disposable loopback credentials for a one-machine rehearsal. Each peer trusts precisely the opposite leaf certificate.
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { HolderIdentity } from "./holder-channel.ts";

export function holderIdentities(): { authority: HolderIdentity; voter: HolderIdentity } {
  const directory = mkdtempSync(join(tmpdir(), "safevote-holder-tls-"));
  try {
    const config = join(directory, "test.cnf");
    writeFileSync(
      config,
      [
        "[req]",
        "distinguished_name = dn",
        "prompt = no",
        "x509_extensions = leaf",
        "[dn]",
        "CN = localhost",
        "[leaf]",
        "basicConstraints = critical,CA:FALSE",
        "keyUsage = critical,digitalSignature",
        "extendedKeyUsage = serverAuth,clientAuth",
        "subjectAltName = DNS:localhost,IP:127.0.0.1",
      ].join("\n") + "\n",
      { mode: 0o600 },
    );
    function leaf(role: string) {
      const key = join(directory, role + ".key"),
        cert = join(directory, role + ".crt");
      execFileSync(
        "openssl",
        [
          "req",
          "-new",
          "-x509",
          "-newkey",
          "ec",
          "-pkeyopt",
          "ec_paramgen_curve:prime256v1",
          "-sha256",
          "-nodes",
          "-days",
          "1",
          "-config",
          config,
          "-subj",
          "/CN=safevote-test-" + role,
          "-keyout",
          key,
          "-out",
          cert,
        ],
        { stdio: ["ignore", "pipe", "pipe"] },
      );
      return { cert: readFileSync(cert), key: readFileSync(key) };
    }
    const authority = leaf("authority"),
      voter = leaf("voter");
    return {
      authority: { ...authority, peer: voter.cert },
      voter: { ...voter, peer: authority.cert },
    };
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

/** Each participant receives one key and exactly one trusted peer leaf. */
export function writeHolderIdentity(folder: string, identity: HolderIdentity): void {
  mkdirSync(folder, { mode: 0o700 });
  for (const name of ["cert", "key", "peer"] as const) {
    writeFileSync(join(folder, name + ".pem"), identity[name], { mode: 0o600, flag: "wx" });
  }
}

if (import.meta.main) {
  if (process.argv.length !== 2) throw Error("Use node scripts/dev/holder-identities.ts");
  process.umask(0o077);
  const folder = mkdtempSync(join(tmpdir(), "safevote-pair-"));
  try {
    const pair = holderIdentities();
    try {
      writeHolderIdentity(join(folder, "authority"), pair.authority);
      writeHolderIdentity(join(folder, "voter"), pair.voter);
    } finally {
      pair.authority.key.fill(0);
      pair.voter.key.fill(0);
    }
    console.log("Authority identity folder " + join(folder, "authority"));
    console.log("Voter identity folder " + join(folder, "voter"));
    console.log("These local test identities expire in one day. Keep the folders private.");
  } catch {
    rmSync(folder, { recursive: true, force: true });
    console.error("Could not generate local test certificates. Check that OpenSSL is available.");
    process.exitCode = 1;
  }
}
