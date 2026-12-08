import { readFileSync } from "node:fs";
import { evaluate } from "../../clients/typescript/safevote.ts";

process.stdout.write(evaluate(process.argv[2], readFileSync(0)));
