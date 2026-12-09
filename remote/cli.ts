#!/usr/bin/env node
import { setup, finish, witness, seal, decrypt, tally, publish } from "./operations.ts";
import { serve } from "./server.ts";
import { openIntake } from "./intake.ts";
import { createOperator, configure, deliver, activate } from "./ceremony.ts";
import { B, W, read, save } from "./shared.ts";
import { auditRecord, readReceipt } from "./evidence.ts";
process.umask(0o077);
async function run([cmd, a, b, c, ...rest]: string[]) {
  switch (cmd) {
    case "epoch":
      return { epoch: W.hex(B.random(32)) };
    case "operator":
      return createOperator(a, b, c, Number(rest[0]));
    case "configure":
      return configure(a, read(b), read(c), rest.map(read));
    case "deliver":
      return deliver(a, b, c);
    case "activate":
      return activate(a, b, c, rest.map(read));
    case "from-frozen": {
      const { validateBundle } = await import("./control/index.ts");
      const { spec, roll } = validateBundle(read(b), c);
      return setup(a, {
        manifest: spec,
        epoch: spec.epoch,
        start: spec.start,
        seconds: spec.stop - spec.start,
        registered: roll,
      });
    }
    case "configure-frozen": {
      const { validateBundle } = await import("./control/index.ts");
      const { spec, roll } = validateBundle(read(b), c);
      return configure(a, spec, roll, rest.map(read));
    }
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
        organizerUrl: process.env.SAFEVOTE_ORGANIZER_URL || null,
      });
      return { origin: origin.replace("http://127.0.0.1:", "http://localhost:") };
    }
    case "freeze": {
      const box = await openIntake(a);
      try {
        return box.freeze(b);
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
      return (await auditRecord(a, b, c ? (await readReceipt(c)).ticket : undefined)).result;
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
