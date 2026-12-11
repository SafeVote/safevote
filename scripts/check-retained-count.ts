// Offline triage only. No live primary, login, transfer decision or signing key.
import { lstatSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { digest, readStoppedCheckpoint } from "../remote/format2/count-signer-checkpoint.ts";
import { readStoppedSigner } from "../remote/format2/count-signer-store.ts";
import { copyCountSignerBinding } from "../remote/format2/count-signer.ts";
import { verifyRetainedCount } from "../remote/format2/frozen-evidence.ts";
import { readRetainedSnapshot } from "../remote/format2/prefix.ts";
import { historyLimit } from "../remote/format2/prefix-delta.ts";
import { frozenLedgerRow } from "../remote/format2/sqlite-close-custody.ts";
import { frozenReservationRow } from "../remote/format2/sqlite-custody.ts";
import { stoppedSQLite } from "../remote/format2/stopped-sqlite.ts";
import { compareStoppedRecorder, type StoppedInput } from "./compare-stopped-recorder.ts";
import { readBoundedFile } from "./read-bounded-file.ts";

function trustedScope(path: string) {
  const fields = readBoundedFile(path, 1024).toString("utf8").split("\n");
  const [
    definition,
    election,
    size,
    root,
    historyDigest,
    reservationId,
    closeId,
    keyDigest,
    source,
    signerIdentity,
    end,
  ] = fields;
  if (
    fields.length !== 11 ||
    end !== "" ||
    !digest(definition) ||
    !digest(election) ||
    !size ||
    !/^[1-9][0-9]{0,2}$/.test(size) ||
    !digest(root) ||
    !digest(historyDigest) ||
    !digest(reservationId) ||
    !digest(closeId) ||
    !digest(keyDigest) ||
    !source ||
    !/^[a-z_][a-z0-9_]{0,62}$/.test(source) ||
    !digest(signerIdentity)
  )
    throw Error("invalid-scope");
  const binding = copyCountSignerBinding({
    pins: { definition, election },
    head: { size: Number(size), root },
    historyDigest,
    reservationId,
    closeId,
    keyDigest,
  });
  return { binding, source, signerIdentity };
}

function stopped(path: string) {
  const file = stoppedSQLite(path);
  const info = lstatSync(file.file);
  if (info.nlink !== 1 || info.mode & 0o077) throw Error("invalid-copy");
  return file;
}

function read<T>(file: ReturnType<typeof stopped>, inspect: (db: DatabaseSync) => T) {
  const db = new DatabaseSync(file.uri, { readOnly: true });
  try {
    db.exec("PRAGMA trusted_schema=OFF; PRAGMA query_only=ON");
    return inspect(db);
  } finally {
    db.close();
  }
}

type Compare = (input: StoppedInput) => ReturnType<typeof readRetainedSnapshot>;

async function check(args: string[], compare?: Compare) {
  const [
    scopeFile,
    openingFile,
    prefixFile,
    reservationFile,
    ledgerFile,
    signerFile,
    checkpointFile,
    option,
    candidateFile,
  ] = args;
  if (
    !(
      args.length === 7 ||
      (!compare && args.length === 9 && option === "--candidate" && candidateFile)
    ) ||
    !scopeFile ||
    !openingFile ||
    !prefixFile ||
    !reservationFile ||
    !ledgerFile ||
    !signerFile ||
    !checkpointFile
  )
    throw Error("invalid-arguments");
  const scope = trustedScope(scopeFile);
  const { binding } = scope;
  const opening = readBoundedFile(openingFile, historyLimit);
  const prefix = stopped(prefixFile);
  const reservation = stopped(reservationFile);
  const ledger = stopped(ledgerFile);
  const signer = stopped(signerFile);
  const checkpoint = stopped(checkpointFile);
  const anchor = read(checkpoint, readStoppedCheckpoint);
  const snapshot = read(signer, (db) => readStoppedSigner(db, binding));
  const journals = read(ledger, (db) => {
    db.prepare("ATTACH DATABASE ? AS reservation").run(reservation.uri);
    const pin = { ...binding, id: binding.closeId };
    return {
      custody: frozenReservationRow(db, pin).state,
      ledger: frozenLedgerRow(db, pin).state,
    };
  });
  const candidate = candidateFile && stopped(candidateFile);
  const input = { ...journals, prefix: prefix.file, opening, binding, source: scope.source };
  const retained = compare
    ? await compare(input)
    : candidate
      ? await compareStoppedRecorder(candidate.uri, input)
      : await readRetainedSnapshot(prefix.file, binding.pins, opening);
  const report = await verifyRetainedCount(scope, anchor, {
    ...journals,
    retained,
    signer: snapshot,
    opening,
  });
  for (const file of [prefix, reservation, ledger, signer, checkpoint]) file.check();
  if (!candidate && !compare) return report;
  if (candidate) candidate.check();
  return { ...report, candidate: "matched" };
}

function fail() {
  console.error("Retained count could not be confirmed. Keep the count paused. Authority unknown.");
  process.exitCode = 1;
}

export async function checkRetainedCount(compare?: Compare): Promise<void> {
  try {
    const report = await check(process.argv.slice(2), compare);
    process.stdout.once("error", fail);
    process.stdout.write(JSON.stringify(report) + "\n");
  } catch {
    fail();
  }
}
if (import.meta.main) await checkRetainedCount();
