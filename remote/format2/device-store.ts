// Private second-device evidence and its durable per-tracker download budget.
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { privateFolderSync } from "../private-folder.ts";
import { statement } from "../sqlite.ts";
import { digest, privateFile } from "./count-signer-checkpoint.ts";
import { decideDeviceFetch, devicePacketLimit, verifyDevicePacket } from "./device-check.ts";
import type { Pins } from "./recording.ts";

export interface DeviceStore {
  install(packet: Uint8Array): Promise<void>;
  fetch(query: Uint8Array): Buffer | undefined;
  close(): void;
}

interface Budget {
  received: number;
  window: number;
  fetches: number;
  high: number;
  used: number;
}

interface Row extends Budget {
  packet: Uint8Array;
  digest: Uint8Array;
  state_digest: Uint8Array;
}

const queryLength = 36;
const application = 0x53564642; // SVFB

// Include mutable counters in the integrity check so accidental damage to an
// otherwise valid integer cannot restore a spent download or rewind the clock.
function budgetDigest(scope: string, packetDigest: Uint8Array, budget: Budget) {
  const values = [budget.received, budget.window, budget.fetches, budget.high, budget.used];
  const fields = Buffer.alloc(values.length * 8);
  for (const [i, value] of values.entries()) {
    if (!Number.isSafeInteger(value) || value < 0) throw Error("invalid-device-store");
    fields.writeBigUInt64BE(BigInt(value), i * 8);
  }
  return createHash("sha256").update(scope).update(packetDigest).update(fields).digest();
}

export function openDeviceStore(
  path: string,
  pins: Pins,
  clock: () => number,
  mode: "install" | "existing" = "install",
): DeviceStore {
  if (!digest(pins.definition) || !digest(pins.election)) throw Error("invalid-pin");
  if (!path || path === ":memory:" || /^file:/i.test(path)) throw Error("invalid-device-store");
  const trusted = { definition: pins.definition, election: pins.election };
  const folder = dirname(resolve(path));
  const identity = privateFolderSync(folder);
  // privateFile checks the exact schema string at open and inside every
  // transaction. The signed election pins bind even an empty database.
  const scope = trusted.definition + ":" + trusted.election;
  const schema = `CREATE TABLE device_fetch(
    tracker BLOB PRIMARY KEY CHECK(length(tracker)=32),
    scope TEXT NOT NULL DEFAULT '${scope}' CHECK(scope='${scope}'),
    packet BLOB NOT NULL CHECK(length(packet) BETWEEN 45 AND ${devicePacketLimit}),
    digest BLOB NOT NULL CHECK(length(digest)=32),
    received INTEGER NOT NULL, window INTEGER NOT NULL, fetches INTEGER NOT NULL,
    high INTEGER NOT NULL, used INTEGER NOT NULL,
    state_digest BLOB NOT NULL CHECK(length(state_digest)=32)
  ) STRICT`;
  // The serving process may only reopen. Provisioning can initialize a missing
  // file with O_EXCL. An empty, damaged or concurrently created file is never reset.
  const { db, atomic } = privateFile(
    path,
    mode === "install" && !existsSync(path),
    application,
    schema,
  );
  function checkFolder() {
    const current = privateFolderSync(folder);
    if (identity.dev !== current.dev || identity.ino !== current.ino)
      throw Error("invalid-device-store");
  }
  try {
    const insert = db.prepare(
      "INSERT INTO device_fetch(tracker,packet,digest,received,window,fetches,high,used,state_digest) VALUES(?,?,?,?,?,?,?,?,?)",
    );
    const read = statement<Row>(
      db,
      "SELECT packet,digest,received,window,fetches,high,used,state_digest FROM device_fetch WHERE tracker=?",
    );
    const update = db.prepare(
      "UPDATE device_fetch SET high=?,used=?,state_digest=? WHERE tracker=?",
    );
    return {
      async install(packet) {
        if (
          !(packet instanceof Uint8Array) ||
          packet.length <= 44 ||
          packet.length > devicePacketLimit
        )
          throw Error("invalid-wire");
        const copy = Buffer.from(packet);
        const { received, window, fetches } = await verifyDevicePacket(trusted, copy);
        const budget = { received, window, fetches, high: received, used: 0 };
        const packetDigest = createHash("sha256").update(copy).digest();
        const stateDigest = budgetDigest(scope, packetDigest, budget);
        atomic(() => {
          checkFolder();
          // A unique tracker prevents reinstallation with any revision or budget.
          insert.run(
            copy.subarray(0, 32),
            copy,
            packetDigest,
            received,
            window,
            fetches,
            received,
            0,
            stateDigest,
          );
        });
      },
      fetch(query) {
        if (!(query instanceof Uint8Array) || query.length !== queryLength)
          throw Error("invalid-wire");
        const requested = Buffer.from(query);
        return atomic(() => {
          checkFolder();
          const tracker = requested.subarray(0, 32);
          const row = read.get(tracker);
          if (!row) return undefined;
          const packetDigest = createHash("sha256").update(row.packet).digest();
          const packet = Buffer.from(
            row.packet.buffer,
            row.packet.byteOffset,
            row.packet.byteLength,
          );
          if (
            !packetDigest.equals(row.digest) ||
            !budgetDigest(scope, packetDigest, row).equals(row.state_digest) ||
            !packet.subarray(0, 32).equals(tracker)
          )
            throw Error("invalid-device-store");
          if (!packet.subarray(0, queryLength).equals(requested)) return undefined;
          // Sample the clock after obtaining the writer lock, for this query.
          const decision = decideDeviceFetch({
            received: row.received,
            window: row.window,
            fetches: row.fetches,
            high: row.high,
            used: row.used,
            now: clock(),
          });
          const nextHash = budgetDigest(scope, packetDigest, {
            ...row,
            high: decision.high,
            used: decision.used,
          });
          if (update.run(decision.high, decision.used, nextHash, tracker).changes !== 1)
            throw Error("invalid-device-store");
          return decision.status === "served" ? packet : undefined;
        });
      },
      close: () => db.close(),
    };
  } catch (error) {
    db.close();
    throw error;
  }
}
