// Run with the restricted intake login. This container needs no AWS signing
// privileges, administrator database, trustee keys, or voter identity.
import { read } from "../remote/shared.mjs";
import { serve } from "../remote/server.mjs";
import { openHostedBox } from "./postgres/intake.mjs";
import { configuration, database, guarded } from "./runtime.mjs";
guarded(async () => {
  const [dir, tlsFile] = process.argv.slice(2);
  const trust = configuration(dir, process.env.SV_ELECTION_PIN);
  const tls = read(tlsFile);
  if (!tls?.bind || !tls?.origin?.startsWith("https://") || new URL(tls.origin).origin !== tls.origin)
    throw Error("invalid-ingress-origin");
  const intake = database();
  try {
    const hostedBox = await openHostedBox({ trust, intake });
    const { server, origin } = await serve(dir, {
      tls,
      port: Number(process.env.PORT || 8443),
      organizerUrl: process.env.SAFEVOTE_ORGANIZER_URL || null,
      hostedBox,
    });
    console.log("Ready", origin);
    for (const signal of ["SIGTERM", "SIGINT"]) process.once(signal, () => server.close());
  } catch (err) {
    await intake.end();
    throw err;
  }
});
