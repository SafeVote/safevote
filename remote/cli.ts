#!/usr/bin/env node
import {
  setup,
  finish,
  witness,
  seal,
  decrypt,
  tally,
  publish,
  manifestOf,
  rollOf,
  type RehearsalOptions,
} from "./operations.ts";
import { serve, tlsOptions, type ServeOptions } from "./server.ts";
import { openIntake } from "./intake.ts";
import {
  createOperator,
  configure,
  deliver,
  activate,
  specOf,
  announcementOf,
  deliveryOf,
} from "./ceremony.ts";
import { B, W, read, save } from "./shared.ts";
import { auditRecord, readReceipt } from "./evidence.ts";
process.umask(0o077);
const usage =
  "Format 1 reference CLI. The serve command exposes only the intake and public record APIs. See docs/remote-box.md for commands and file formats.";
function required(value: string | undefined): string {
  if (value === undefined) throw Error(usage);
  return value;
}
const files = (paths: string[]): unknown[] => paths.map((path) => read(path));

async function run([cmd = "", a, b, c, ...rest]: string[]): Promise<unknown> {
  switch (cmd) {
    case "epoch":
      return { epoch: W.hex(B.random(32)) };
    case "operator":
      return createOperator(required(a), required(b), required(c), Number(rest[0]));
    case "configure":
      return configure(
        required(a),
        specOf(read(required(b))),
        rollOf(read(required(c))),
        files(rest).map(announcementOf),
      );
    case "deliver":
      return deliver(required(a), required(b), required(c));
    case "activate":
      return activate(required(a), required(b), required(c), files(rest).map(deliveryOf));
    case "from-frozen": {
      const { validateBundle } = await import("./control/index.ts");
      const { spec, roll } = validateBundle(read(required(b)), c);
      return setup(required(a), {
        manifest: spec,
        epoch: spec.epoch,
        start: spec.start,
        seconds: spec.stop - spec.start,
        registered: roll,
      });
    }
    case "configure-frozen": {
      const { validateBundle } = await import("./control/index.ts");
      const { spec, roll } = validateBundle(read(required(b)), c);
      return configure(required(a), spec, roll, files(rest).map(announcementOf));
    }
    case "init": {
      const [registered] = rest;
      const options: RehearsalOptions = { seconds: b === undefined ? 600 : Number(b) };
      if (c) options.manifest = manifestOf(read(c));
      if (registered !== undefined) options.registered = rollOf(read(registered));
      return setup(required(a), options);
    }
    case "serve": {
      const options: ServeOptions = {
        port: b === undefined ? 8080 : Number(b),
        log: (line) => console.error(line),
      };
      if (c) options.tls = tlsOptions(read(c));
      const { origin } = await serve(required(a), options);
      return { origin: origin.replace("http://127.0.0.1:", "http://localhost:") };
    }
    case "freeze": {
      const box = await openIntake(required(a));
      try {
        return box.freeze(required(b));
      } finally {
        box.close();
      }
    }
    case "witness":
      return save(required(c), await witness(required(a), required(b)));
    case "seal":
      return seal(required(a), required(b), required(c), files(rest));
    case "share":
      return save(required(c), await decrypt(required(a), required(b)));
    case "tally":
      return tally(required(a), required(b), required(c), files(rest));
    case "publish":
      return publish(required(a), required(b));
    case "finish":
      return finish(required(a));
    case "verify":
      return (
        await auditRecord(required(a), required(b), c ? (await readReceipt(c)).ticket : undefined)
      ).result;
    default:
      throw Error(usage);
  }
}
try {
  const result = await run(process.argv.slice(2));
  if (result !== undefined) console.log(JSON.stringify(result));
} catch (err) {
  console.error(err instanceof Error ? err.message : err);
  process.exitCode = 1;
}
