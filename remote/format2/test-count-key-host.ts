// Operator-selected configuration travels separately from the writer pipe.
// The pipe accepts count requests and prefix observations. Administration uses the custody store.
import { closeSync, constants, fstatSync, openSync, readSync } from "node:fs";
import { isFields, type Fields } from "../fields.ts";
import { isAbsolute } from "node:path";
import { openTestCountKey } from "./test-count-key.ts";
import { withCountAuthorization } from "./count-signer-adapter.ts";
import { serveCountSignerPipe } from "./count-signer-pipe.ts";
import { makeTestCountSigner, type CountSignerBinding } from "./count-signer.ts";
import { openCountSignerStore, openCountSignerCheckpoint } from "./count-signer-store.ts";
import { openSqliteCustody } from "./sqlite-custody.ts";
import { openSqliteCloseCustody } from "./sqlite-close-custody.ts";

function digest(obj: Fields, field: string): string {
  const value = obj[field];
  if (typeof value !== "string" || !/^[0-9a-f]{64}$/.test(value))
    throw Error("invalid-count-configuration");
  return value;
}

function bindingFields(input: unknown): CountSignerBinding {
  if (
    !isFields(input) ||
    !isFields(input["pins"]) ||
    !isFields(input["head"]) ||
    typeof input["head"]["size"] !== "number"
  )
    throw Error("invalid-count-configuration");
  return {
    pins: {
      definition: digest(input["pins"], "definition"),
      election: digest(input["pins"], "election"),
    },
    head: { size: input["head"]["size"], root: digest(input["head"], "root") },
    historyDigest: digest(input, "historyDigest"),
    reservationId: digest(input, "reservationId"),
    closeId: digest(input, "closeId"),
    keyDigest: digest(input, "keyDigest"),
  };
}

function readConfig(path: string): {
  keyPath: string;
  storePath: string;
  checkpointPath: string;
  authorityPath: string;
  closePath: string;
  binding: CountSignerBinding;
  writer: string;
  generation: number;
} {
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const st = fstatSync(fd);
    if (
      !st.isFile() ||
      st.uid !== process.getuid?.() ||
      st.mode & 0o077 ||
      st.size <= 0 ||
      st.size > 16384
    )
      throw Error("invalid-count-configuration");
    const bytes = Buffer.alloc(st.size + 1);
    let offset = 0;
    while (offset < bytes.length) {
      const length = readSync(fd, bytes, offset, bytes.length - offset, null);
      if (!length) break;
      offset += length;
    }
    if (offset !== st.size) throw Error("invalid-count-configuration");
    const obj: unknown = JSON.parse(bytes.toString("utf8", 0, offset));
    if (!isFields(obj)) throw Error("invalid-count-configuration");
    const value = obj;
    function file(name: string): string {
      const result = value[name];
      if (typeof result !== "string" || !isAbsolute(result))
        throw Error("invalid-count-configuration");
      return result;
    }
    const { writer, generation, binding } = value;
    if (
      typeof writer !== "string" ||
      !/^[a-z_][a-z0-9_]{0,62}$/.test(writer) ||
      typeof generation !== "number" ||
      !Number.isSafeInteger(generation) ||
      generation < 0 ||
      !binding ||
      typeof binding !== "object"
    )
      throw Error("invalid-count-configuration");
    // openCountSignerStore validates every binding field against the independent checkpoint.
    return {
      keyPath: file("keyPath"),
      storePath: file("storePath"),
      checkpointPath: file("checkpointPath"),
      authorityPath: file("authorityPath"),
      closePath: file("closePath"),
      writer,
      generation,
      binding: bindingFields(binding),
    };
  } finally {
    closeSync(fd);
  }
}

async function serve(): Promise<void> {
  const config = readConfig(process.argv[2] ?? "");
  const resources: { close(): void }[] = [];
  try {
    const key = openTestCountKey(config.keyPath);
    const checkpoint = openCountSignerCheckpoint(config.checkpointPath);
    resources.push(checkpoint);
    const store = openCountSignerStore(config.storePath, checkpoint, config.binding);
    resources.push(store);
    const reservation = openSqliteCustody(config.authorityPath, store.binding.pins);
    resources.push(reservation);
    const ledger = openSqliteCloseCustody(config.closePath, store.binding.pins, reservation);
    resources.push(ledger);
    await withCountAuthorization(reservation, ledger, async (authorization) => {
      const signer = makeTestCountSigner(store, key, authorization);
      const sign = signer.writer(config.writer, config.generation);
      const observe = signer.observer(config.writer, config.generation);
      // A broken transport can stop waiting before a granted operation finishes.
      let pending: Promise<unknown> | undefined;
      try {
        await serveCountSignerPipe(
          store.binding,
          {
            sign: (command) => (pending = sign(command)),
            observe: (command) => (pending = observe(command)),
          },
          process.stdin,
          process.stdout,
        );
      } finally {
        if (pending) await Promise.allSettled([pending]);
      }
    });
  } finally {
    for (const item of resources.toReversed()) item.close();
  }
}
try {
  await serve();
} catch {
  process.stderr.write("Count signer stopped.\n");
  process.exitCode = 1;
}
