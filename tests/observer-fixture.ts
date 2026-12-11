// Disposable observer keys for local tests. Only public artifacts survive.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { amendedFixture } from "./amended-fixture.ts";
import { signatureEncodingCases } from "./signature-encoding-fixture.ts";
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

function temporaryKey<T>(
  use: (cwd: string, observer: ObserverKey) => T,
  who: string = identity,
  where: string = source,
) {
  const cwd = mkdtempSync(join(tmpdir(), "sv-observer-key-"));
  try {
    execFileSync("ssh-keygen", ["-q", "-t", "ed25519", "-N", "", "-C", "test", "-f", key], { cwd });
    const publicKey = readFileSync(join(cwd, key + ".pub"));
    const line = execFileSync("python3", ["-IB", script, "code", who, where, key + ".pub"], {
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

function allowedKey(observer: ObserverKey, who = identity) {
  return who + ' namespaces="' + namespace + '" ' + observer.publicKey.toString("ascii");
}

function signedHistory(
  cwd: string,
  observer: ObserverKey,
  allowed: string,
  pins: { definition: string; election: string },
  history: Uint8Array,
  collectedAt: string,
  who: string = identity,
  where: string = source,
): ObserverFixture {
  writeFileSync(join(cwd, "allowed"), allowed);
  writeFileSync(join(cwd, "history.sva"), history);
  const scope = [pins.definition, pins.election, who, where, "allowed", "history.sva"];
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
    identity: who,
    source: where,
    collectedAt,
    attestation: readFileSync(join(cwd, "observer.json")),
    bundle: readFileSync(join(cwd, "observer.svj")),
  };
}

export function observerFixture(
  pins: { definition: string; election: string },
  history: Uint8Array,
  collectedAt = "2026-04-03T08:09:10Z",
  who: string = identity,
  where: string = source,
): ObserverFixture {
  return temporaryKey(
    (cwd, observer) =>
      signedHistory(
        cwd,
        observer,
        allowedKey(observer, who),
        pins,
        history,
        collectedAt,
        who,
        where,
      ),
    who,
    where,
  );
}

/** Create the notice from the separately retained public key, without the evidence. */
export function observerNotice(
  pins: { definition: string; election: string },
  publicKey: Buffer,
  who: string = identity,
  where: string = source,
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
        who,
        where,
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

interface Handout {
  handout: Buffer;
  digest: string;
  revision: number;
}

/** Pin the office's approval digest before collecting the distributed copy. */
export function observerHandout(
  pins: { definition: string; election: string },
  observer: ObserverFixture,
  previous?: ObserverFixture,
): Handout & { previous?: Handout } {
  const cwd = mkdtempSync(join(tmpdir(), "sv-observer-handout-"));
  try {
    const approval = join(import.meta.dirname, "..", "scripts", "observer_authorization.py");
    const run = (...args: string[]) =>
      execFileSync("python3", ["-IB", approval, ...args], {
        cwd,
        encoding: "ascii",
        timeout: 120000,
      });
    execFileSync("ssh-keygen", ["-q", "-t", "ed25519", "-N", "", "-C", "office", "-f", "office"], {
      cwd,
    });
    mkdirSync(join(cwd, "independent"), { mode: 0o700 });
    mkdirSync(join(cwd, "authority"), { mode: 0o700 });
    const pair = [
      "--register",
      "register",
      "--reviewer",
      "independent/register",
      "--pause-store",
      "authority/stop",
    ];
    function issue(value: ObserverFixture, prior?: Handout): Handout {
      const revision = prior ? 2 : 1;
      const file = `approved-${revision}.json`;
      const output = `handout-${revision}.json`;
      writeFileSync(join(cwd, "observer.pub"), value.publicKey);
      writeFileSync(
        join(cwd, "notice.json"),
        observerNotice(pins, value.publicKey, value.identity, value.source),
      );
      writeFileSync(join(cwd, "sample.svj"), value.bundle);
      const scope = [
        pins.definition,
        pins.election,
        value.identity,
        value.source,
        "observer.pub",
        "notice.json",
        "sample.svj",
        "office.pub",
      ];
      const from = prior
        ? [
            "--prior-revision",
            "1",
            "--prior-authorization",
            "approved-1.json",
            "--prior-digest",
            prior.digest,
          ]
        : ["--prior-revision", "0"];
      const approved = run(
        "approve",
        ...scope,
        ...from,
        "--signing-key",
        "office",
        "--output",
        file,
      );
      const match = /^Approved revision ([12]) with SHA-256 ([a-f0-9]{64})\.\n$/.exec(approved);
      assert(match);
      assert.equal(Number(item(match, 1)), revision);
      const digest = item(match, 2);
      const current = [
        ...scope,
        "--current-revision",
        String(revision),
        "--authorization",
        file,
        "--current-digest",
        digest,
      ];
      if (prior)
        run(
          "advance",
          ...scope,
          ...from,
          "--authorization",
          file,
          "--next-digest",
          digest,
          ...pair,
        );
      else {
        const initial = run("initialize", ...current, ...pair);
        const id = /\nPause ID ([0-9a-f]{64})\.\n$/.exec(initial);
        assert(id);
        pair.push("--pause-id", item(id, 1));
      }
      run("distribute", ...current, ...pair, "--output", output);
      const handout = readFileSync(join(cwd, output));
      assert.deepEqual(handout, readFileSync(join(cwd, file)));
      return { handout, digest, revision };
    }
    if (!previous) return issue(observer);
    const prior = issue(previous);
    return { ...issue(observer, prior), previous: prior };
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
  const rotation = observerRotation();
  const { definition, election, original, rotated, oldCodeNewFile, newCodeOldFile } = rotation;
  const manifest = signatureEncodingCases(rotation).map(
    ({ name, definition: pin, input, refusal }) => {
      writeFileSync(join(directory, name + ".bin"), input, { flag: "wx" });
      return { name, definition: pin, refusal };
    },
  );
  writeFileSync(join(directory, "encodings.json"), JSON.stringify(manifest), { flag: "wx" });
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
