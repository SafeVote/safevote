// One supervisor-owned authorization for a frozen election. The operator
// protects this store independently and provisions it before starting A.
import { digest, privateFile } from "./count-signer-checkpoint.ts";

export interface FrozenDecision {
  read(): string | null;
  authorize(evidence: string): void;
}

const schema = `CREATE TABLE transfer(
  id INTEGER PRIMARY KEY CHECK(id=1),
  evidence TEXT CHECK(evidence IS NULL OR length(evidence)=64)
) STRICT`;

export function openFrozenDecision(
  path: string,
  create = false,
): FrozenDecision & { close(): void } {
  const { db, atomic } = privateFile(path, create, 0x53564644, schema); // SVFD
  try {
    const row = db.prepare("SELECT id,evidence FROM transfer LIMIT 2");
    function read() {
      const rows = row.all();
      const value = rows[0]?.["evidence"];
      if (rows.length !== 1 || rows[0]?.["id"] !== 1 || (value !== null && !digest(value)))
        throw Error("custody-mismatch");
      return value;
    }
    atomic(() => {
      if (create) db.exec("INSERT INTO transfer VALUES(1,NULL)");
      read();
    });
    return {
      read: () => atomic(read),
      authorize(evidence) {
        if (!digest(evidence)) throw Error("custody-mismatch");
        atomic(() => {
          const prior = read();
          if (prior === evidence) return;
          if (prior !== null) throw Error("custody-mismatch");
          db.prepare("UPDATE transfer SET evidence=? WHERE id=1 AND evidence IS NULL").run(
            evidence,
          );
          if (read() !== evidence) throw Error("custody-mismatch");
        });
      },
      close: () => db.close(),
    };
  } catch (error) {
    db.close();
    throw error;
  }
}
