// Trusted, stopped handoff only. The supervisor owns the independent transfer
// decision, signer checkpoint and primary reconciliation. No live recorder
// receives these operations through its reservation or close handles.
import { lstatSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath, pathToFileURL } from "node:url";
import { partialCounts, sameClose, type CloseState } from "./close-custody.ts";
import type { CountSignerBinding } from "./count-signer.ts";
import type { CloseBinding } from "./persistence.ts";
import {
  advanceCustody,
  copyCustody,
  initialCustody,
  sameCustody,
  type CustodyState,
} from "./reservation-custody.ts";
import { frozenLedgerRow } from "./sqlite-close-custody.ts";
import { frozenReservationRow } from "./sqlite-custody.ts";

export interface FrozenCountState {
  custody: CustodyState;
  ledger: CloseState;
}

type Action = "fence" | "rebind" | "activate";
interface CustodyScope {
  source: string;
  destination: string;
  binding: Omit<CountSignerBinding, "keyDigest">;
}
export interface FrozenCountCustody {
  snapshot(scope: CustodyScope): FrozenCountState;
  change(
    prior: FrozenCountState,
    action: Action,
    beforeChange: () => void,
    scope: CustodyScope,
  ): FrozenCountState;
}

function match(ok: boolean): asserts ok {
  if (!ok) throw Error("custody-mismatch");
}

function privateStore(path: string) {
  if (!path || path === ":memory:" || /^file:/i.test(path)) throw Error("invalid-custody");
  const url = pathToFileURL(path);
  const name = fileURLToPath(url);
  const { dev, ino } = lstatSync(name, { bigint: true });
  function check() {
    const file = lstatSync(name, { bigint: true });
    if (
      !file.isFile() ||
      file.dev !== dev ||
      file.ino !== ino ||
      file.nlink !== 1n ||
      file.mode & 0o077n
    )
      throw Error("invalid-custody");
  }
  return { uri: url.href + "?mode=rw", check };
}

function same(a: FrozenCountState, b: FrozenCountState) {
  return sameCustody(a.custody, b.custody) && sameClose(a.ledger, b.ledger);
}

export function frozenCountCustody(
  custodyPath: string,
  ledgerPath: string,
  binding: CloseBinding,
  source: string,
  destination: string,
): FrozenCountCustody {
  const { pins, head } = initialCustody(binding.pins, source, binding.head);
  initialCustody(pins, destination, head);
  match(source !== destination);
  const expected = { ...binding, pins, head };
  for (const digest of [expected.id, expected.reservationId, expected.historyDigest]) {
    if (typeof digest !== "string" || !/^[0-9a-f]{64}$/.test(digest))
      throw Error("invalid-custody");
  }
  const ledgerFile = privateStore(ledgerPath);
  const custodyFile = privateStore(custodyPath);

  function read(db: DatabaseSync) {
    const reservation = frozenReservationRow(db, expected);
    const journal = frozenLedgerRow(db, expected);
    const custody = reservation.state;
    const ledger = journal.state;
    for (const state of [custody, ledger]) {
      match(
        state.pins.definition === pins.definition &&
          state.pins.election === pins.election &&
          state.head.size === head.size &&
          state.head.root === head.root,
      );
    }
    match(custody.freeze === "frozen" && custody.pending === null && partialCounts(ledger));
    if (custody.writer === source) {
      match(custody.retired.length === 0);
      match(ledger.writer === source || (custody.fenced && ledger.writer === destination));
    } else {
      match(
        custody.writer === destination &&
          !custody.fenced &&
          ledger.writer === destination &&
          custody.retired.length === 1 &&
          custody.retired[0] === source,
      );
    }
    return { reservation, journal, state: { custody, ledger } };
  }

  // Before rebind, both files still name the source. Their contents cannot
  // establish which successor the supervisor approved for this transfer.
  function checkScope(scope: CustodyScope) {
    match(
      scope?.source === source &&
        scope.destination === destination &&
        scope.binding?.closeId === expected.id &&
        scope.binding.reservationId === expected.reservationId &&
        scope.binding.historyDigest === expected.historyDigest &&
        scope.binding.pins?.definition === pins.definition &&
        scope.binding.pins.election === pins.election &&
        scope.binding.head?.size === head.size &&
        scope.binding.head.root === head.root,
    );
  }

  function access(
    scope: CustodyScope,
    change?: { prior: FrozenCountState; action: Action; beforeChange: () => void },
  ) {
    // Take the ledger lock before reservation custody, as a live close does.
    // Each transition writes only one database. Both stay locked through readback.
    ledgerFile.check();
    custodyFile.check();
    const db = new DatabaseSync(ledgerFile.uri);
    try {
      db.exec("PRAGMA busy_timeout=5000; PRAGMA trusted_schema=OFF; PRAGMA synchronous=FULL");
      db.prepare("ATTACH DATABASE ? AS reservation").run(custodyFile.uri);
      db.exec("PRAGMA reservation.synchronous=FULL; BEGIN IMMEDIATE");
      checkScope(scope);
      const { state, journal, reservation } = read(db);
      const { custody, ledger } = state;
      if (change) {
        const { prior, action, beforeChange } = change;
        match(
          typeof beforeChange === "function" && same(state, prior) && custody.writer === source,
        );
        if (action === "rebind") {
          match(custody.fenced && ledger.writer === source);
          match(beforeChange() === undefined);
          const result = db
            .prepare("UPDATE main.close_custody SET writer=?,checksum=? WHERE id=1 AND checksum=?")
            .run(destination, journal.checksumFor(destination), journal.checksum);
          match(result.changes === 1);
          ledger.writer = destination;
        } else {
          let next: CustodyState;
          if (action === "fence") {
            next = advanceCustody(custody, { kind: "fence" });
          } else {
            match(action === "activate" && custody.fenced && ledger.writer === destination);
            next = copyCustody({
              ...custody,
              fenced: false,
              writer: destination,
              retired: [source],
              serial: custody.serial + 1,
            });
          }
          match(beforeChange() === undefined);
          const result = db
            .prepare(
              "UPDATE reservation.custody SET writer=?,retired=?,serial=?,fenced=?,checksum=? WHERE id=1 AND checksum=?",
            )
            .run(
              next.writer,
              JSON.stringify(next.retired),
              next.serial,
              Number(next.fenced),
              reservation.checksumFor(next),
              reservation.checksum,
            );
          match(result.changes === 1);
          state.custody = next;
        }
        checkScope(scope);
        match(same(read(db).state, state));
      }
      ledgerFile.check();
      custodyFile.check();
      db.exec("COMMIT");
      return state;
    } finally {
      if (db.isTransaction) db.exec("ROLLBACK");
      db.close();
    }
  }
  return {
    snapshot: (scope) => access(scope),
    change: (prior, action, beforeChange, scope) => access(scope, { prior, action, beforeChange }),
  };
}
