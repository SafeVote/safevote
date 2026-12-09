// Run with the restricted intake login. This container needs no AWS signing
// privileges, administrator database, trustee keys, or voter identity.
import { read } from "../remote/shared.ts";
import { serve } from "../remote/server.ts";
import { openHostedBox } from "./postgres/intake.ts";
import { writerGate } from "./postgres/recovery.ts";
import { authorityDatabase, writerToken, configuration, database, guarded } from "./runtime.ts";
guarded(async () => {
  const [dir, tlsFile] = process.argv.slice(2);
  const trust = configuration(dir, process.env.SV_ELECTION_PIN);
  const tls = read(tlsFile);
  if (
    !tls?.bind ||
    !tls?.origin?.startsWith("https://") ||
    new URL(tls.origin).origin !== tls.origin
  )
    throw Error("invalid-ingress-origin");
  const token = writerToken();
  const intake = database();
  let authority;
  try {
    authority = authorityDatabase();
    const gate = writerGate(authority, trust[0], token);
    const hostedBox = await openHostedBox({ trust, intake, gate });
    const { server, origin } = await serve(dir, {
      tls,
      port: Number(process.env.PORT || 8443),
      organizerUrl: process.env.SAFEVOTE_ORGANIZER_URL || null,
      hostedBox,
    });
    server.once("close", () => authority.end());
    console.log("Ready", origin);
    for (const signal of ["SIGTERM", "SIGINT"]) process.once(signal, () => server.close());
  } catch (err) {
    await authority?.end();
    await intake.end();
    throw err;
  }
});
