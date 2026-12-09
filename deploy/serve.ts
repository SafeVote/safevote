// Run with the restricted intake login. This container needs no AWS signing
// privileges, administrator database, trustee keys, or voter identity.
import type { Pool } from "pg";
import { read } from "../remote/shared.ts";
import { serve, tlsOptions } from "../remote/server.ts";
import { openHostedBox } from "./postgres/intake.ts";
import { writerGate } from "./postgres/recovery.ts";
import { need, record } from "./postgres/wire.ts";
import { authorityDatabase, writerToken, configuration, database, guarded } from "./runtime.ts";
guarded(async () => {
  const [dir, tlsFile] = process.argv.slice(2);
  need(dir && tlsFile, "missing-argument");
  const trust = configuration(dir, process.env["SV_ELECTION_PIN"]);
  const settings = record(read(tlsFile)),
    origin = settings?.["origin"];
  if (
    !settings?.["bind"] ||
    typeof origin !== "string" ||
    !origin.startsWith("https://") ||
    new URL(origin).origin !== origin
  )
    throw Error("invalid-ingress-origin");
  const tls = tlsOptions(settings);
  const token = writerToken();
  const intake = database();
  let authority: Pool | undefined;
  try {
    const gateway = authorityDatabase();
    authority = gateway;
    const gate = writerGate(gateway, trust[0], token);
    const hostedBox = await openHostedBox({ trust, intake, gate });
    const { server, origin: ready } = await serve(dir, {
      tls,
      port: Number(process.env["PORT"] || 8443),
      organizerUrl: process.env["SAFEVOTE_ORGANIZER_URL"] || null,
      hostedBox,
      log: (line) => console.error(line),
    });
    server.once("close", () => void gateway.end());
    console.log("Ready", ready);
    for (const signal of ["SIGTERM", "SIGINT"]) process.once(signal, () => server.close());
  } catch (err) {
    await authority?.end();
    await intake.end();
    throw err;
  }
});
