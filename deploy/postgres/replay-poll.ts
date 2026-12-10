// The operator supplies both public pins independently of the stored election.
import { readFrozenPrefix } from "../../remote/format2/prefix.ts";
import { connectPollStore } from "./poll-store.ts";

async function replay(): Promise<Buffer> {
  const [, , definition, election, path] = process.argv;
  const pin = /^[0-9a-f]{64}$/;
  if (
    process.argv.length !== 5 ||
    !path ||
    !definition ||
    !pin.test(definition) ||
    !election ||
    !pin.test(election) ||
    process.stdout.isTTY
  )
    throw Error("invalid-replay-arguments");

  const pins = { definition, election };
  const { history } = await readFrozenPrefix(path, pins);
  const store = await connectPollStore();
  try {
    return await store.replay(pins, history);
  } finally {
    await store.close();
  }
}

function fail(): void {
  console.error(
    "Poll replay failed. Check both public pins, retained history, database access and output file.",
  );
  process.exitCode = 1;
}

try {
  const record = await replay();
  process.stdout.once("error", fail);
  process.stdout.write(record);
} catch {
  fail();
}
