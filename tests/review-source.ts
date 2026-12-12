// One synthetic SVT1 source per temporary directory. The parent retains the public
// pin and supplies an independent challenge; the source owns its key and journal.
import { createPrivateKey } from "node:crypto";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { pathToFileURL } from "node:url";
import { generateTestKey, testPublicKey, type TestKey } from "../remote/format2/checkpoint.ts";
import { rowAlgorithm, signComposite } from "./reference/composite.ts";
import { sourceDelivery } from "./review-fixture.ts";

function openSource(dir: string, initialize: boolean): DatabaseSync {
  const file = pathToFileURL(join(dir, "source.sqlite"));
  try {
    return new DatabaseSync(file.href + (initialize ? "?mode=rwc" : "?mode=rw"));
  } catch {
    throw Error("source-unavailable");
  }
}

function install(db: DatabaseSync, initialize: boolean): Uint8Array {
  const keys = generateTestKey();
  const priv = { type: "pkcs8", format: "der" } as const;
  db.exec("BEGIN IMMEDIATE");
  if (initialize) {
    db.exec(`CREATE TABLE signer (
        id INTEGER PRIMARY KEY CHECK (id = 1), lattice BLOB NOT NULL, curve BLOB NOT NULL
      ) STRICT;
      CREATE TABLE consumed (challenge BLOB PRIMARY KEY CHECK (length(challenge) = 32))
      STRICT, WITHOUT ROWID`);
    db.prepare("INSERT INTO signer VALUES (1, ?, ?)").run(
      keys.mlDsa.export(priv),
      keys.p384.export(priv),
    );
  } else {
    const result = db
      .prepare("UPDATE signer SET lattice = ?, curve = ? WHERE id = 1")
      .run(keys.mlDsa.export(priv), keys.p384.export(priv));
    if (result.changes !== 1) throw Error("source-unavailable");
  }
  db.exec("COMMIT");
  return testPublicKey(keys);
}

function activeKeys(db: DatabaseSync): TestKey {
  const row = db.prepare("SELECT lattice, curve FROM signer WHERE id = 1").get();
  const lattice = row?.["lattice"],
    curve = row?.["curve"];
  if (!(lattice instanceof Uint8Array && curve instanceof Uint8Array))
    throw Error("source-unavailable");
  const priv = { type: "pkcs8", format: "der" } as const;
  return {
    mlDsa: createPrivateKey({ ...priv, key: Buffer.from(lattice) }),
    p384: createPrivateKey({ ...priv, key: Buffer.from(curve) }),
  };
}

async function readPacket(): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of process.stdin as AsyncIterable<Buffer>) {
    size += chunk.length;
    if (size > 16 * 1024 * 1024) throw Error("invalid-request");
    chunks.push(chunk);
  }
  const packet = Buffer.concat(chunks);
  if (!packet.subarray(0, 4).equals(Buffer.from("SVT1"))) throw Error("invalid-request");
  return packet;
}

async function deliver(db: DatabaseSync, args: string[]): Promise<Buffer> {
  const [pin, election, challengeHex, time, stop] = args;
  const hex = /^[a-f0-9]{64}$/i;
  if (
    args.length < 4 ||
    args.length > 5 ||
    pin === undefined ||
    !hex.test(pin) ||
    election === undefined ||
    !hex.test(election) ||
    challengeHex === undefined ||
    !hex.test(challengeHex) ||
    /^0+$/.test(challengeHex) ||
    time === undefined ||
    !/^(0|[1-9][0-9]*)$/.test(time) ||
    !Number.isSafeInteger(Number(time)) ||
    (stop !== undefined && stop !== "before-commit" && stop !== "after-commit")
  )
    throw Error("invalid-request");
  const challenge = Buffer.from(challengeHex, "hex");
  const packet = await readPacket();

  // Pin the active key and reserve the challenge in the same writer transaction.
  // The unique index spans every key epoch. A failed signing attempt burns the challenge.
  db.exec("BEGIN IMMEDIATE");
  const keys = activeKeys(db);
  const claim = db
    .prepare("INSERT INTO consumed VALUES (?) ON CONFLICT(challenge) DO NOTHING")
    .run(challenge);
  if (claim.changes !== 1) throw Error("challenge-consumed");
  if (stop === "before-commit") process.exit(75);
  db.exec("COMMIT");
  if (stop === "after-commit") process.exit(75);
  return sourceDelivery({
    key: {
      pk: testPublicKey(keys),
      sign: (message, context) => ({
        sig: signComposite(rowAlgorithm, keys.mlDsa, keys.p384, message, context),
      }),
    },
    pin,
    election,
    challenge,
    issued: Number(time),
    packet,
    amended: false,
  }).reply;
}

async function main(): Promise<Uint8Array> {
  const [action, dir, ...args] = process.argv.slice(2);
  if (
    dir === undefined ||
    !["init", "rotate", "key", "deliver"].includes(action ?? "") ||
    (action !== "deliver" && args.length !== 0)
  )
    throw Error("invalid-request");
  process.umask(0o077);
  const db = openSource(dir, action === "init");
  try {
    db.exec("PRAGMA busy_timeout=5000; PRAGMA synchronous=FULL");
    if (action === "deliver") return await deliver(db, args);
    if (action === "key") return testPublicKey(activeKeys(db));
    return install(db, action === "init");
  } finally {
    db.close();
  }
}

try {
  process.stdout.write(await main());
} catch (err) {
  const message = err instanceof Error ? err.message : "source-error";
  process.stderr.write(message + "\n");
  process.exitCode = message === "source-unavailable" ? 69 : 1;
}
