// Inspect a copied final /app on the host. Do not run code from that tree
// or accept an inventory supplied by the image. Base OS files are out of scope.
import assert from "node:assert/strict";
import { hash } from "node:crypto";
import { lstatSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { pollFiles } from "../../scripts/package-poll.ts";

// Independent of the provision stage's COPY commands. The schema and
// owner command are the only application sources unique to this image.
const provision = [
  "LICENSE",
  "remote/fields.ts",
  "deploy/postgres/format2.ts",
  "deploy/postgres/poll-config.ts",
  "deploy/postgres/002_format2.sql",
  "deploy/postgres/provision-poll.ts",
  ...[
    "coordinator",
    "recording",
    "recording-attempt",
    "close-custody",
    "close-dispatch",
    "recorder-close",
    "retained-store",
    "count-signer-client",
    "custody-dispatch",
    "reservation-custody",
    "recover-ack",
    "recover-clock",
    "finalize",
    "count-stream",
    "close",
    "sum",
  ].map((name) => "remote/format2/" + name + ".ts"),
];

// Paths from the integrity-checked tarballs under their lockfile locations,
// plus npm's hidden .package-lock.json. Neither lock has platform selectors,
// install scripts or bin links. To review a dependency update, run npm ci
// --omit=dev --ignore-scripts in a clean copy of each package, then hash
// the sorted, NUL-separated paths relative to node_modules (no trailing NUL).
const dependencies = {
  deploy: "de01dadcca1f81618ea60da8500bf28e2570bf33eb945026f4ad202bfd28d23d",
  "remote/organizer": "3126e38d2c82e245f1f1e6891de53ed012a574d63b62d72ea5998ebde4b8596f",
} as const;

function files(root: string): string[] {
  const paths: string[] = [];
  function visit(name: string) {
    const path = join(root, name);
    const stat = lstatSync(path);
    if (stat.isDirectory()) {
      const names = readdirSync(path);
      assert(names.length > 0, "empty application directory: " + name);
      for (const child of names) visit(join(name, child));
    } else {
      assert(
        name && stat.isFile() && stat.nlink === 1,
        "unexpected application file type: " + name,
      );
      paths.push(name);
    }
  }
  visit("");
  return paths.toSorted();
}

export function checkApplication(root: string, target: "poll" | "provision"): void {
  const expected = [
    "package.json",
    "deploy/package.json",
    ...(target === "provision"
      ? provision
      : [
          ...pollFiles("postgres"),
          ".lake/build/bin/safevote",
          "README.txt",
          "remote/organizer/package.json",
          "remote/organizer/package-lock.json",
        ]),
  ];
  let actual = files(root);
  function checkDependencies(dir: keyof typeof dependencies) {
    const prefix = dir + "/node_modules/";
    const names = actual
      .filter((path) => path.startsWith(prefix))
      .map((path) => path.slice(prefix.length));
    assert.equal(
      hash("sha256", names.join("\0")),
      dependencies[dir],
      "unexpected dependency inventory: " + dir,
    );
    actual = actual.filter((path) => !path.startsWith(prefix));
  }
  checkDependencies("deploy");
  if (target === "poll") checkDependencies("remote/organizer");
  assert.deepEqual(actual, expected.toSorted(), "unexpected " + target + " application inventory");
}
