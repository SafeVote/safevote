import { execFileSync } from "node:child_process";
import { globSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

const cwd = resolve(import.meta.dirname, "..");

// Keep private data and generated browser code out of the tracked source.
// The separate archive check verifies every byte and mode of the upstream tree.
const files = execFileSync("git", ["ls-files", "-z"], {
  cwd,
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
}

// Check the working tree as well as the index. A restored, untracked reader
// must fail locally, and unstaged deletions must already count as removed.
// Shared arithmetic belongs in SafeVote/Profile. The independent reference
// codecs and the current poll archive are unrelated to these retired paths.
const retired = globSync(
  [
    "ReferenceMain.lean",
    "tests/ArchivedMain.lean",
    "SafeVote/{Box,Wire}/**/*.lean",
    "SafeVote/Wire.lean",
    "SafeVote/Profile/{Board,Quorum,Wire}.lean",
    "remote/{cli,evidence,guardians,intake,lean-ballot,native-box,operations,protocol,record-lines,recount,results,shared,submission,witness-state}.ts",
    "deploy/{aws,runtime,worker,recovery,release}.ts",
    "deploy/postgres/{intake,recovery,wire}.ts",
    "deploy/postgres/{001_intake,authority,authority-grants,grants}.sql",
    "tests/reference/{box,control}/**/*.ts",
    "specs/verifier.qnt",
  ],
  { cwd },
);

// CI can assert absence of obsolete binaries after an isolated build.
const builds = [
  "lakefile.toml",
  "Makefile",
  ...globSync(".github/workflows/*.{yml,yaml}", { cwd }),
];
for (const path of builds) {
  const lines = readFileSync(resolve(cwd, path), "utf8").split("\n");
  for (const [index, line] of lines.entries()) {
    if (/^\s*test ! -e \.lake\/build\/bin\/safevote-(reference|archive)\s*$/.test(line)) continue;
    if (
      /\b(safevote-(reference|archive)|reference-(cli|test)|ReferenceMain|ArchivedMain)\b/.test(
        line,
      )
    )
      retired.push(path + ":" + (index + 1));
  }
}
if (retired.length) {
  console.error(
    "Retired Format 1 sources or build targets found.\n" + retired.toSorted().join("\n"),
  );
  process.exitCode = 1;
}
if (!process.exitCode)
  console.log(
    "No retired Format 1 sources or targets found. Tracked JavaScript remains confined to the Helios archive.",
  );
