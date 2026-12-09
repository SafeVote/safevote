#!/usr/bin/env node
import { setup, finish, witness, seal, decrypt, tally, publish } from "./operations.mjs";
import { serve } from "./server.mjs";
import { openIntake } from "./intake.mjs";
import { read, save, audit } from "./shared.mjs";
process.umask(0o077);
async function run([cmd, a, b, c, ...rest]) {
  switch (cmd) {
    case "init":
      return setup(a, {
        seconds: b === undefined ? 600 : Number(b),
        manifest: c ? read(c) : undefined,
        registered: rest.length ? read(rest[0]) : undefined,
      });
    case "serve": {
      const { origin } = await serve(a, {
        port: b === undefined ? 8080 : Number(b),
        tls: c ? read(c) : undefined,
      });
      return { origin };
    }
    case "freeze": {
      const box = await openIntake(a);
      try {
        box.freeze(b);
        return audit("inspect", box.e.pin, b);
      } finally {
        box.close();
      }
    }
    case "witness":
      return save(c, await witness(a, b));
    case "seal":
      return seal(a, b, c, rest.map(read));
    case "share":
      return save(c, await decrypt(a, b));
    case "tally":
      return tally(a, b, c, rest.map(read));
    case "publish":
      return publish(a, b);
    case "finish":
      return finish(a);
    case "verify":
      return audit("recount", a, b, c ? read(c) : undefined);
    default:
      throw Error("See docs/remote-box.md for commands and file formats.");
  }
}
try {
  const result = await run(process.argv.slice(2));
  if (result !== undefined) console.log(JSON.stringify(result));
} catch (err) {
  console.error(err.message);
  process.exitCode = 1;
}
