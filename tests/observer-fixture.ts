// Disposable observer keys for local tests. Only public artifacts survive.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { amendedFixture } from "./amended-fixture.ts";
import { fieldsOf, item, parse } from "./helpers.ts";

const script = join(import.meta.dirname, "..", "scripts", "observer_history.py");
const namespace = "safevote-observer-history-v1";
const identity = "observer@example.test";
const source = "observer-west";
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

function allowedKey(observer: ObserverKey) {
  return identity + ' namespaces="' + namespace + '" ' + observer.publicKey.toString("ascii");
}

function signedHistory(
  cwd: string,
  observer: ObserverKey,
  allowed: string,
  pins: { definition: string; election: string },
  history: Uint8Array,
  collectedAt: string,
): ObserverFixture {
  writeFileSync(join(cwd, "allowed"), allowed);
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
}

export function observerFixture(
  pins: { definition: string; election: string },
  history: Uint8Array,
  collectedAt = "2026-04-03T08:09:10Z",
): ObserverFixture {
  return temporaryKey((cwd, observer) =>
    signedHistory(cwd, observer, allowedKey(observer), pins, history, collectedAt),
  );
}

/** Create the notice from the separately retained public key, without the evidence. */
export function observerNotice(
  pins: { definition: string; election: string },
  publicKey: Buffer,
): Buffer {
  const cwd = mkdtempSync(join(tmpdir(), "sv-observer-notice-"));
  try {
    writeFileSync(join(cwd, "trusted.pub"), publicKey);
    execFileSync(
      "python3",
      [
        "-IB",
        script,
        "notice",
        pins.definition,
        pins.election,
        identity,
        source,
        "trusted.pub",
        "notice.json",
      ],
      { cwd },
    );
    return readFileSync(join(cwd, "notice.json"));
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}

function request(keyCode: string, bundle: Buffer) {
  return Buffer.concat([Buffer.from(keyCode, "hex"), bundle]);
}

function attestedFields(fixture: ObserverFixture) {
  const fields = fieldsOf(parse(fixture.attestation.toString()));
  delete fields["signature"];
  return fields;
}

/** Both signers are allowed for one identity. The voter still pins a single key. */
export function observerRotation(): {
  definition: string;
  election: string;
  prefixes: Buffer[];
  first: ObserverFixture;
  original: Buffer;
  rotated: Buffer;
  oldCodeNewFile: Buffer;
  newCodeOldFile: Buffer;
} {
  const { pin: definition, election, prefixes } = amendedFixture();
  const pins = { definition, election };
  const history = item(prefixes, 0);
  const collectedAt = "2027-01-15T08:00:09Z";
  return temporaryKey((one, oldKey) =>
    temporaryKey((two, newKey) => {
      const allowed = allowedKey(oldKey) + allowedKey(newKey);
      const first = signedHistory(one, oldKey, allowed, pins, history, collectedAt);
      const second = signedHistory(two, newKey, allowed, pins, history, collectedAt);
      assert.notEqual(first.code, second.code);
      assert.deepEqual(attestedFields(first), attestedFields(second));
      return {
        definition,
        election,
        prefixes,
        first,
        original: request(first.code, first.bundle),
        rotated: request(second.code, second.bundle),
        oldCodeNewFile: request(first.code, second.bundle),
        newCodeOldFile: request(second.code, first.bundle),
      };
    }),
  );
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

// Generate one shared public corpus for scripts/check-clients.sh.
if (import.meta.main) {
  assert.equal(process.argv.length, 3);
  const directory = item(process.argv, 2);
  const { definition, election, original, rotated, oldCodeNewFile, newCodeOldFile } =
    observerRotation();
  for (const [name, value] of Object.entries({
    definition: Buffer.from(definition, "hex"),
    election: Buffer.from(election, "hex"),
    original,
    rotated,
    oldCodeNewFile,
    newCodeOldFile,
  }))
    writeFileSync(join(directory, name + ".bin"), value, { flag: "wx" });
}
