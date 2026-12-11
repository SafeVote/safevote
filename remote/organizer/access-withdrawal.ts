// The supervisor pins this authority's identity separately from both role
// databases. A saved digest is no substitute for reading the current file.
import { hash, randomBytes } from "node:crypto";
import { digest, privateFile } from "../format2/count-signer-checkpoint.ts";
import type { pollValues } from "./approval-store.ts";
import type { Succession } from "./succession.ts";

const schema = `CREATE TABLE access_withdrawal(
  slot INTEGER PRIMARY KEY CHECK(slot=1), identity TEXT NOT NULL, checksum TEXT NOT NULL
) STRICT`;

function mismatch(): never {
  throw Error("access-checkpoint-mismatch");
}

type Values = ReturnType<typeof pollValues>;

// Preserve the pre-existing private digest for two-copy control rehearsals.
// Protected roster handoffs commit the authority ID alongside the poll.
export function pollCommitment(poll: Values, withdrawalId: string | undefined): string {
  const [proposal, registrar, definition, roll, code, issuer, operator, body, credential] = poll;
  return hash(
    "sha256",
    (withdrawalId ? "SafeVote/roster-poll/v2\0" : "SafeVote/roster-poll/v1\0") +
      JSON.stringify([
        proposal,
        registrar,
        definition,
        roll,
        code,
        issuer,
        operator,
        hash("sha256", body),
        hash("sha256", credential),
        ...(withdrawalId ? [withdrawalId] : []),
      ]),
  );
}

interface Withdrawal {
  readonly id: string;
  check(poll: Values, current: Succession): void;
  save(poll: Values, current: Succession | null, next: Succession): void;
  close(): void;
}

export function openWithdrawal(
  create: boolean,
  options: { path: string; id?: string },
): Withdrawal {
  if (create && "id" in options) mismatch();
  const id = create ? randomBytes(32).toString("hex") : (options.id ?? mismatch());
  if (!digest(id)) mismatch();
  const { db, atomic } = privateFile(options.path, create, 0x53564157, schema); // SVAW

  // Include both successors even after retirement. Neither a matching serial
  // nor matching current holders suffice to distinguish alternative histories.
  function checksum(poll: Values, state: Succession) {
    return hash(
      "sha256",
      "SafeVote/access-withdrawal/v1\0" +
        JSON.stringify([
          pollCommitment(poll, id),
          state.registrar,
          state.operator,
          state.registrarSuccessor,
          state.operatorSuccessor,
          state.serial,
        ]),
    );
  }
  function check(poll: Values, state: Succession) {
    if (
      !db
        .prepare(`SELECT 1 FROM access_withdrawal WHERE slot=1 AND identity=? AND checksum=?
      AND (SELECT count(*) FROM access_withdrawal)=1`)
        .get(id, checksum(poll, state))
    )
      mismatch();
  }
  return {
    id,
    check: (poll, state) => atomic(() => check(poll, state)),
    save(poll, current, next) {
      atomic(() => {
        if (current) {
          check(poll, current);
          if (next.serial !== current.serial + 1) mismatch();
          db.prepare("UPDATE access_withdrawal SET checksum=? WHERE slot=1").run(
            checksum(poll, next),
          );
        } else {
          if (!create || next.serial !== 0) mismatch();
          db.prepare("INSERT INTO access_withdrawal VALUES(1,?,?)").run(id, checksum(poll, next));
        }
        check(poll, next);
      });
    },
    close: () => db.close(),
  };
}
