import { readFileSync } from "node:fs";
import { join } from "node:path";
import { evaluate, verifyRecorded } from "../../clients/typescript/safevote.ts";

const [, , executable] = process.argv;
if (executable === undefined)
  throw Error("Pass the SafeVote executable. The request is read from stdin.");
const directory = process.env["SAFEVOTE_TEST_RECORDING"];
if (directory !== undefined) {
  const read = (name: string): Buffer => readFileSync(join(directory, name));
  process.stdout.write(
    verifyRecorded(
      executable,
      "test",
      read("definition.bin"),
      read("election.bin"),
      read("evidence.bin"),
    ),
  );
} else process.stdout.write(evaluate(executable, readFileSync(0)));
