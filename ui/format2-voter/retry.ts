// Device-local recovery of an already signed, encrypted submission. The caller
// must supply a dedicated high-entropy key on every open. The key is never
// persisted. This cannot protect against same-origin script or storage loss.
export interface Pending {
  head: { root: string; size: number };
  submission: Uint8Array;
  tracker: Uint8Array;
}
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
const unavailable = () => Error("retry-unavailable");

// Fixed-width framing includes only the expected head, tracker and packet.
// Do not serialize an arbitrary caller object or any extra properties.
function pack(value: Pending): Bytes {
  if (!value?.head) throw Error("retry-invalid");
  const { head, tracker, submission } = value;
  const { size, root } = head;
  if (
    typeof root !== "string" ||
    !digest.test(root) ||
    !Number.isInteger(size) ||
    size < 1 ||
    size > 256 ||
    !(tracker instanceof Uint8Array) ||
    tracker.length !== 32 ||
    !(submission instanceof Uint8Array) ||
    !submission.length ||
    submission.length > limit
  )
    throw Error("retry-invalid");
  const bytes = new Uint8Array(header + submission.length);
  new DataView(bytes.buffer).setUint32(0, size);
  for (let i = 0; i < 32; i++) bytes[4 + i] = Number.parseInt(root.slice(i * 2, i * 2 + 2), 16);
  bytes.set(tracker, 36);
  bytes.set(submission, header);
  return bytes;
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

type Change = { add: Bytes } | { remove: Bytes };
// WebCrypto must run outside IDB transactions. An atomic add arbitrates
// competing writers. Deletion rechecks the exact encrypted version that was
// authenticated and compared, so a later save cannot be erased by a stale tab.
function access(db: IDBDatabase, index: string, change?: Change): Promise<Bytes | undefined> {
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
            raw.length > ivSize + header + tagSize + limit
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

export async function openRetry(scope: string, key: Uint8Array): Promise<Retry> {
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
  let secret: CryptoKey | undefined = await subtle
    .importKey("raw", new Uint8Array(key), "AES-GCM", false, ["encrypt", "decrypt"])
    .catch(() => {
      throw unavailable();
    });
  const index = hex(new Uint8Array(await subtle.digest("SHA-256", additionalData)));
  const db = await connect().catch(() => {
    throw unavailable();
  });
  function activeKey() {
    if (!secret) throw unavailable();
    return secret;
  }
  async function decrypt(raw: Bytes) {
    try {
      const plain = await subtle.decrypt(
        { name: "AES-GCM", iv: raw.subarray(0, ivSize), additionalData },
        activeKey(),
        raw.subarray(ivSize),
      );
      return new Uint8Array(plain);
    } catch {
      throw unavailable();
    }
  }
  return {
    async read() {
      const raw = await access(db, index);
      return raw ? unpack(await decrypt(raw)) : undefined;
    },
    async save(pending) {
      const plain = pack(pending);
      const iv = crypto.getRandomValues(new Uint8Array(ivSize));
      const encrypted = await subtle
        .encrypt({ name: "AES-GCM", iv, additionalData }, activeKey(), plain)
        .catch(() => {
          throw unavailable();
        });
      const raw = new Uint8Array(ivSize + encrypted.byteLength);
      raw.set(iv);
      raw.set(new Uint8Array(encrypted), ivSize);
      await access(db, index, { add: raw });
    },
    async clear(pending) {
      const expected = pack(pending);
      const raw = await access(db, index);
      if (!raw || !same(expected, await decrypt(raw))) throw Error("retry-conflict");
      await access(db, index, { remove: raw });
    },
    close() {
      secret = undefined;
      db.close();
    },
  };
}
