import { readFileSync } from "node:fs";
import { evaluate } from "../../clients/typescript/safevote.ts";

const [, , executable] = process.argv;
if (executable === undefined)
  throw Error("Pass the SafeVote executable. The request is read from stdin.");
process.stdout.write(evaluate(executable, readFileSync(0)));
