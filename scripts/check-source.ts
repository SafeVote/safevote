import { execFileSync } from "node:child_process";
import { resolve } from "node:path";

// Keep private data and generated browser code out of the tracked source.
// The separate archive check verifies every byte and mode of the upstream tree.
const files = execFileSync("git", ["ls-files", "-z"], {
  cwd: resolve(import.meta.dirname, ".."),
  encoding: "utf8",
}).split("\0");
const invalid = files.filter(
  (file) =>
    !file.startsWith("third_party/helios-server/") &&
    (/\.(?:[mc]?js|jsx)$/i.test(file) || file.startsWith("build/")),
);
if (invalid.length) {
  console.error(
    "Use .ts or .tsx and keep generated code under ignored build/.\n" + invalid.join("\n"),
  );
  process.exitCode = 1;
} else
  console.log(
    "All tracked SafeVote scripts use TypeScript. The independent Helios archive is excluded.",
  );
