// Disposable observer keys for local tests. Only public artifacts survive.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const script = join(import.meta.dirname, "..", "scripts", "observer_history.py");
const namespace = "safevote-observer-history-v1";
const identity = "observer@example.test";
const source = "observer-west";
const collectedAt = "2026-04-03T08:09:10Z";
const key = "observer";
interface ObserverKey {
  code: string;
  publicKey: Buffer;
}

function temporaryKey<T>(use: (cwd: string, observer: ObserverKey) => T) {
  const cwd = mkdtempSync(join(tmpdir(), "sv-observer-key-"));
  try {
    execFileSync("ssh-keygen", ["-q", "-t", "ed25519", "-N", "", "-C", "test", "-f", key], { cwd });
    const publicKey = readFileSync(join(cwd, key + ".pub"));
    const line = execFileSync("python3", ["-IB", script, "code", identity, source, key + ".pub"], {
      cwd,
      encoding: "ascii",
    });
    assert.match(line, /^[0-9a-f]{64}\n$/);
    return use(cwd, { publicKey, code: line.slice(0, -1) });
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}

export interface ObserverFixture extends ObserverKey {
  bundle: Buffer;
  attestation: Buffer;
  identity: string;
  source: string;
  collectedAt: string;
}

export function observerFixture(
  pins: { definition: string; election: string },
  history: Uint8Array,
): ObserverFixture {
  return temporaryKey((cwd, observer) => {
    writeFileSync(
      join(cwd, "allowed"),
      identity + ' namespaces="' + namespace + '" ' + observer.publicKey.toString("ascii"),
    );
    writeFileSync(join(cwd, "history.sva"), history);
    const scope = [pins.definition, pins.election, identity, source, "allowed", "history.sva"];
    execFileSync("python3", ["-IB", script, "sign", ...scope, collectedAt, key, "observer.json"], {
      cwd,
      timeout: 120000,
    });
    execFileSync("python3", ["-IB", script, "bundle", ...scope, "observer.json", "observer.svj"], {
      cwd,
      timeout: 120000,
    });
    return {
      ...observer,
      identity,
      source,
      collectedAt,
      attestation: readFileSync(join(cwd, "observer.json")),
      bundle: readFileSync(join(cwd, "observer.svj")),
    };
  });
}

/** Make a genuine signature on intentionally invalid test statements. */
export function signObserverStatement(statement: Uint8Array): ObserverKey & { signature: string } {
  return temporaryKey((cwd, observer) => ({
    ...observer,
    signature: execFileSync("ssh-keygen", ["-q", "-Y", "sign", "-f", key, "-n", namespace], {
      cwd,
      input: statement,
      encoding: "ascii",
    }),
  }));
}
