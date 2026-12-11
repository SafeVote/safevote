// This database contains public fingerprints only. Never open or change the
// encrypted retry store here. The generation survives a deliberate clear so
// that even a review begun against an empty store cannot put old data back.
import type { ApprovalMemory, ApprovalSnapshot } from "./observer.ts";

const table = "approvals";

function connect(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open("safevote.format2.approvals", 1);
    let blocked = false;
    request.addEventListener("upgradeneeded", () => {
      request.result.createObjectStore(table).add(crypto.randomUUID(), "generation");
    });
    request.addEventListener("error", () => reject(Error("approval-storage")));
    request.addEventListener("blocked", () => {
      blocked = true;
      reject(Error("approval-storage"));
    });
    request.addEventListener("success", () => {
      const db = request.result;
      db.addEventListener("versionchange", () => db.close());
      if (blocked) db.close();
      else resolve(db);
    });
  });
}

async function access<T>(
  write: boolean,
  work: (store: IDBObjectStore, finish: (result: T) => void) => void,
): Promise<T> {
  const db = await connect();
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction(table, write ? "readwrite" : "readonly", { durability: "strict" });
      let result: T;
      tx.addEventListener("complete", () => resolve(result));
      tx.addEventListener("abort", () => reject(Error("approval-storage")));
      work(tx.objectStore(table), (value) => {
        result = value;
      });
    });
  } finally {
    db.close();
  }
}

function inspect(
  index: string,
  change?: { before: ApprovalSnapshot; next: string | null; active: () => boolean },
): Promise<ApprovalSnapshot> {
  return access(!!change?.next, (store, finish) => {
    const version = store.get("generation");
    // A cursor distinguishes an absent record from a corrupt undefined value.
    const lookup = store.openCursor(index);
    lookup.addEventListener("success", () => {
      const generation: unknown = version.result;
      const saved: unknown = lookup.result ? lookup.result.value : null;
      if (
        typeof generation !== "string" ||
        !generation ||
        (lookup.result && typeof saved !== "string") ||
        (change &&
          (!change.active() ||
            generation !== change.before.generation ||
            saved !== change.before.saved))
      ) {
        store.transaction.abort();
        return;
      }
      if (change?.next) store.put(change.next, index);
      finish({ generation, saved: typeof saved === "string" ? saved : null });
    });
  });
}

export const browserApprovals: ApprovalMemory = {
  read: (index) => inspect(index),
  async confirm(index, before, next, active) {
    await inspect(index, { before, next, active });
  },
  clear: () =>
    access<void>(true, (store, finish) => {
      const generation = crypto.randomUUID();
      store.clear();
      store.add(generation, "generation");
      finish();
    }),
};
