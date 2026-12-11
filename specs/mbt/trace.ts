// Export one named Quint run as ITF. Each state is the model's named state variable (normally s).
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { fieldsOf, itemsOf, parse } from "../../tests/helpers.ts";

export function trace(
  dir: string,
  file: string,
  main: string,
  scenario: string,
  stateName = "s",
): Record<string, unknown>[] {
  const specs = fileURLToPath(new URL("..", import.meta.url));
  const path = join(dir, scenario + ".itf.json");
  execFileSync(
    process.execPath,
    [
      join(specs, "node_modules/@informalsystems/quint/dist/src/cli.js"),
      "test",
      file + ".qnt",
      "--backend",
      "typescript",
      "--main",
      main,
      "--match",
      "^" + scenario + "$",
      "--out-itf",
      path,
    ],
    { cwd: specs, timeout: 30000 },
  );
  return itemsOf(fieldsOf(parse(readFileSync(path, "utf8")))["states"]).map((state) =>
    fieldsOf(fieldsOf(state)[stateName]),
  );
}
