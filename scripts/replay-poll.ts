// Export only a completed supervised tally. Keep paths, pins and database
// details out of diagnostics and never print a binary record on a terminal.
import type { Pins } from "../remote/format2/recording.ts";

function fail() {
  console.error(
    "Poll replay failed. Check both public pins, retained history, database access and output file.",
  );
  process.exitCode = 1;
}

export async function replayPollCommand(
  replay: (pins: Pins, path: string) => Promise<Buffer>,
): Promise<void> {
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
    return fail();
  try {
    const record = await replay({ definition, election }, path);
    process.stdout.once("error", fail);
    process.stdout.write(record);
  } catch {
    fail();
  }
}
