// On the checking device, the first 32 stdin bytes are the tracker the voter
// retained before the challenge. The disclosure follows on the same stream.
import { readFile } from "node:fs/promises";
import { challengeLimit } from "./challenge-packet.ts";
import { nodeDraftThread } from "./node-draft-thread.ts";
import { verifyDisclosedDraft } from "./verify-challenge.ts";

const trackerSize = 32;
const modulePath = new URL("../../build/wasm/draft.wasm", import.meta.url);

async function main() {
  const [definition, election, ...extra] = process.argv.slice(2);
  const hex = /^[0-9a-f]{64}$/;
  if (!definition || !election || extra.length || !hex.test(definition) || !hex.test(election))
    throw Error("invalid-arguments");
  const input = Buffer.alloc(trackerSize + challengeLimit);
  const pin = Buffer.from(definition, "hex");
  const code = Buffer.from(election, "hex");
  let length = 0;
  let binary: Buffer | undefined;
  try {
    for await (const chunk of process.stdin) {
      const bytes: unknown = chunk;
      if (!Buffer.isBuffer(bytes)) throw Error("invalid-input");
      try {
        if (bytes.length > input.length - length) throw Error("invalid-size");
        bytes.copy(input, length);
        length += bytes.length;
      } finally {
        bytes.fill(0);
      }
    }
    if (length <= trackerSize) throw Error("invalid-size");
    binary = await readFile(modulePath);
    const choice = await verifyDisclosedDraft(
      binary,
      nodeDraftThread,
      { pin, code },
      input.subarray(0, trackerSize),
      input.subarray(trackerSize, length),
    );
    process.stdout.write(JSON.stringify({ status: "matched", contest: "city", choice }) + "\n");
  } finally {
    input.fill(0);
    if (binary?.byteLength) binary.fill(0);
    pin.fill(0);
    code.fill(0);
  }
}

if (import.meta.main) {
  main().catch(() => {
    process.stderr.write("Could not check challenged draft.\n");
    process.exitCode = 1;
  });
}
