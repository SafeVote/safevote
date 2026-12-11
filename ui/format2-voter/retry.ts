// Device-local recovery of an already signed, encrypted submission. The caller
// must supply a dedicated high-entropy key on every open. The key is never
// persisted. This cannot protect against same-origin script or storage loss.
import { pack, type Pending } from "./pending.ts";

export type { Pending } from "./pending.ts";
export interface Retry {
  read(): Promise<Pending | undefined>;
  save(pending: Pending): Promise<void>;
  clear(pending: Pending): Promise<void>;
  close(): void;
}

type Bytes = Uint8Array<ArrayBuffer>;
const database = "safevote.format2.retry";
const store = "pending";
const digest = /^[a-f0-9]{64}$/;
const limit = 16 * 1024 * 1024;
const header = 4 + 32 + 32;
const ivSize = 12;
const tagSize = 16;
export const maxRetryBytes: number = ivSize + header + tagSize + limit;
const unavailable = () => Error("retry-unavailable");

// Only pass owned temporary buffers. WebCrypto snapshots BufferSource inputs
// synchronously, so import/encrypt need not keep these copies until settlement.
// This cannot erase a CryptoKey, a caller's bytes or browser-internal copies.
function consume<T>(bytes: Bytes, use: (value: Bytes) => T): T {
  try {
    return use(bytes);
  } finally {
    bytes.fill(0);
  }
}

function hex(bytes: Bytes) {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}
function unpack(bytes: Bytes): Pending {
  const size = new DataView(bytes.buffer).getUint32(0);
  if (size < 1 || size > 256) throw unavailable();
  return {
    head: { size, root: hex(bytes.subarray(4, 36)) },
    tracker: bytes.slice(36, header),
    submission: bytes.slice(header),
  };
}
function same(a: Bytes, b: Bytes) {
  return a.length === b.length && a.every((byte, i) => byte === b[i]);
}

function connect(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(database, 1);
    let blocked = false;
    request.addEventListener("upgradeneeded", () => request.result.createObjectStore(store));
    request.addEventListener("blocked", () => {
      blocked = true;
      reject(unavailable());
    });
    request.addEventListener("error", () => reject(unavailable()));
    request.addEventListener("success", () => {
      const db = request.result;
      if (blocked) {
        db.close();
        return;
      }
      db.addEventListener("versionchange", () => db.close());
      resolve(db);
    });
  });
}

export type RetryChange = { add: Bytes } | { remove: Bytes };
/** Add only to an empty slot. Remove only the exact ciphertext supplied. */
export interface RetryStorage {
  access(change?: RetryChange): Promise<Bytes | undefined>;
  close(): void;
}
export type OpenRetryStorage = (index: string) => Promise<RetryStorage>;
// WebCrypto must run outside IDB transactions. An atomic add arbitrates
// competing writers. Deletion rechecks the exact encrypted version that was
// authenticated and compared, so a later save cannot be erased by a stale tab.
function access(db: IDBDatabase, index: string, change?: RetryChange): Promise<Bytes | undefined> {
  return new Promise((resolve, reject) => {
    let value: Bytes | undefined;
    let conflict = false;
    try {
      const tx = db.transaction(store, change ? "readwrite" : "readonly", { durability: "strict" });
      const table = tx.objectStore(store);
      tx.addEventListener("complete", () => resolve(value));
      tx.addEventListener("abort", () =>
        reject(conflict ? Error("retry-conflict") : unavailable()),
      );
      if (change && "add" in change) {
        const add = table.add(change.add, index);
        add.addEventListener("error", () => {
          conflict = add.error?.name === "ConstraintError";
        });
        return;
      }
      // A cursor distinguishes missing data from a stored undefined value.
      const lookup = table.openCursor(index);
      lookup.addEventListener("success", () => {
        const cursor = lookup.result;
        if (cursor) {
          const raw: unknown = cursor.value;
          if (
            !(raw instanceof Uint8Array) ||
            !(raw.buffer instanceof ArrayBuffer) ||
            raw.length <= ivSize + header + tagSize ||
            raw.length > maxRetryBytes
          ) {
            tx.abort();
            return;
          }
          value = new Uint8Array(raw);
        }
        if (change) {
          if (!cursor || !value || !same(value, change.remove)) {
            conflict = true;
            tx.abort();
          } else cursor.delete();
        }
      });
    } catch {
      reject(unavailable());
    }
  });
}

async function browserStorage(index: string): Promise<RetryStorage> {
  const db = await connect().catch(() => {
    throw unavailable();
  });
  return { access: (change) => access(db, index, change), close: () => db.close() };
}

export async function openRetry(
  scope: string,
  key: Uint8Array,
  open: OpenRetryStorage = browserStorage,
): Promise<Retry> {
  if (
    typeof scope !== "string" ||
    !digest.test(scope) ||
    !(key instanceof Uint8Array) ||
    key.length !== 32
  )
    throw Error("retry-invalid");
  // Index depends on the assignment alone. A different key must detect the
  // existing ciphertext and fail authentication, never see an empty slot.
  const additionalData = new TextEncoder().encode("SafeVote/format2/retry/v1/" + scope);
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) throw unavailable();
  let secret: CryptoKey | undefined = await consume(new Uint8Array(key), (bytes) =>
    subtle.importKey("raw", bytes, "AES-GCM", false, ["encrypt", "decrypt"]),
  ).catch(() => {
    throw unavailable();
  });
  const index = hex(new Uint8Array(await subtle.digest("SHA-256", additionalData)));
  const storage = await open(index);
  const comparing = new Set<Bytes>();
  function activeKey() {
    if (!secret) throw unavailable();
    return secret;
  }
  async function decrypt<T>(raw: Bytes, use: (bytes: Bytes) => T) {
    try {
      if (raw.length <= ivSize + header + tagSize || raw.length > maxRetryBytes)
        throw unavailable();
      const plain = await subtle.decrypt(
        { name: "AES-GCM", iv: raw.subarray(0, ivSize), additionalData },
        activeKey(),
        raw.subarray(ivSize),
      );
      return consume(new Uint8Array(plain), (bytes) => {
        // A backgrounded session can close while decryption is still pending.
        activeKey();
        return use(bytes);
      });
    } catch {
      throw unavailable();
    }
  }
  return {
    async read() {
      activeKey();
      const raw = await storage.access();
      activeKey();
      return raw ? decrypt(raw, unpack) : undefined;
    },
    async save(pending) {
      const iv = new Uint8Array(ivSize);
      const encrypted = await consume(pack(pending), (plain) => {
        crypto.getRandomValues(iv);
        return subtle.encrypt({ name: "AES-GCM", iv, additionalData }, activeKey(), plain);
      }).catch(() => {
        throw unavailable();
      });
      // A retired review cannot initiate a storage write after encryption settles.
      activeKey();
      const raw = new Uint8Array(ivSize + encrypted.byteLength);
      raw.set(iv);
      raw.set(new Uint8Array(encrypted), ivSize);
      await storage.access({ add: raw });
      // Closing a handle cannot cancel a committed transaction. Only the
      // current review may act on its acknowledgement.
      activeKey();
    },
    async clear(pending) {
      activeKey();
      const expected = pack(pending);
      comparing.add(expected);
      let raw: Bytes | undefined;
      try {
        raw = await storage.access();
        if (!raw || !(await decrypt(raw, (bytes) => same(expected, bytes))))
          throw Error("retry-conflict");
      } finally {
        comparing.delete(expected);
        expected.fill(0);
      }
      activeKey();
      await storage.access({ remove: raw });
      activeKey();
    },
    close() {
      secret = undefined;
      for (const expected of comparing) expected.fill(0);
      comparing.clear();
      storage.close();
    },
  };
}
