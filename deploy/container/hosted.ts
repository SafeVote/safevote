// SYNTHETIC DATA ONLY. The archive worker and the freeze of the hosted container rehearsal,
// with the stand-ins of standin.ts where deploy/worker.ts uses AWS. Reads the same database,
// authority and writer-token settings as deploy/worker.ts.
//
//   node deploy/container/hosted.ts retain PUBLIC KEY ARCHIVE     runs until stopped
//   node deploy/container/hosted.ts freeze PUBLIC ARCHIVE BOARD   prints the freeze summary
import { join } from "node:path";
import { setTimeout as pause } from "node:timers/promises";
import type { Pool } from "pg";
import { read } from "../../remote/shared.ts";
import { drainArchive, freeze } from "../postgres/intake.ts";
import { writerGate } from "../postgres/recovery.ts";
import { need, strings } from "../postgres/wire.ts";
import { authorityDatabase, configuration, database, guarded, writerToken } from "../runtime.ts";
import { directoryArchive, fileSigner } from "./standin.ts";

guarded(async () => {
  const [mode, dir, first, second] = process.argv.slice(2);
  need((mode === "retain" || mode === "freeze") && dir && first && second, "missing-argument");
  const trust = configuration(dir, process.env["SV_ELECTION_PIN"]);
  const pool = database();
  let authority: Pool | undefined;
  try {
    authority = authorityDatabase();
    const gate = writerGate(authority, trust[0], writerToken());
    if (mode === "freeze") {
      const roll = strings(read(join(dir, "roll.json")), "invalid-roll");
      const summary = await freeze(
        pool,
        trust,
        roll,
        directoryArchive(first, trust[0]),
        second,
        gate,
      );
      console.log(JSON.stringify(summary));
      return;
    }
    const sign = fileSigner(first, trust[1][8]);
    const archive = directoryArchive(second, trust[0]);
    const stop = new AbortController();
    for (const signal of ["SIGTERM", "SIGINT"] as const) process.once(signal, () => stop.abort());
    console.log("Retaining reserved ballots. Synthetic data only.");
    while (!stop.signal.aborted) {
      const batch = await drainArchive({
        worker: pool,
        gate,
        trust,
        sign,
        archive,
        signal: stop.signal,
      });
      if (batch.processed > 0) console.log("Retained", batch.processed);
      // Nothing is waiting. Look again in a second, or stop at once when asked to.
      if (batch.reason === "idle")
        await pause(1000, undefined, { signal: stop.signal }).catch(() => undefined);
    }
  } finally {
    await authority?.end();
    await pool.end();
  }
});
