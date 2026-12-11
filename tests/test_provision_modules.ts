// Mirror the provision stage's explicit COPY list outside the checkout.
// With no argument use installed deploy dependencies and source modules.
// An optional poll package exercises the actual /poll input to that stage.
import assert from "node:assert/strict";
import { pollFiles } from "../scripts/package-poll.ts";
import { spawnSync } from "node:child_process";
import { cpSync, mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";

const root = resolve(import.meta.dirname, "..");
const poll = resolve(process.argv[2] ?? root);
const dockerfile = readFileSync(join(root, "deploy/container/Dockerfile"), "utf8");
// The poll build sees only explicitly copied source trees. Keep new shared
// helpers in that set, while leaving the voter’s local signer out of /poll.
const inputs = dockerfile.split(/^FROM webtools AS pollpackage$/m)[1]?.split(/^FROM /m)[0];
assert(inputs);
const sourcePaths = inputs
  .split(/\r?\n/)
  .flatMap((line) => (/^COPY (?!--)/.test(line) ? line.trim().split(/\s+/).slice(1, -1) : []));
for (const path of pollFiles("postgres")) {
  if (path.startsWith("build/")) continue;
  assert(
    sourcePaths.some((src) => path === src || path.startsWith(src + "/")),
    "missing pollpackage COPY for " + path,
  );
  assert.doesNotMatch(path, /\/device-(retained-child|envelope|vault|unlock)\.ts$/);
}
const stage = dockerfile
  .replaceAll(/\\\r?\n[ \t]*/g, " ")
  .split(/^FROM \S+ AS provision\r?$/m)[1]
  ?.split(/^FROM /m)[0];
assert(stage && /^WORKDIR \/app\r?$/m.test(stage), "missing provision stage");

const app = mkdtempSync(join(tmpdir(), "sv-provision-modules-"));
try {
  for (const line of stage.split(/\r?\n/)) {
    if (!line.startsWith("COPY ")) continue;
    const [, from, ...sources] = line.trim().split(/\s+/);
    assert.equal(from, "--from=pollpackage");
    const destination = sources.pop();
    assert(destination && destination.startsWith("./") && !destination.includes(".."));
    assert(sources.length && (sources.length === 1 || destination.endsWith("/")));
    for (const source of sources) {
      const [, base, name] = /^\/(app|poll)\/(.+)$/.exec(source) ?? [];
      assert(base && name && !name.includes(".."), "unsupported provision COPY");
      const target = destination.endsWith("/") ? join(destination, basename(name)) : destination;
      cpSync(join(base === "poll" ? poll : root, name), join(app, target), { recursive: true });
    }
  }
  assert(statSync(join(app, "deploy/postgres/002_format2.sql")).isFile());
  // Static imports must all load before the command can refuse the absent
  // local socket configuration. Never give this child a database or credentials.
  const run = spawnSync(
    process.execPath,
    ["--no-global-search-paths", "deploy/postgres/provision-poll.ts"],
    {
      cwd: app,
      env: {},
      encoding: "utf8",
      timeout: 10000,
    },
  );
  assert.ifError(run.error);
  assert.equal(run.status, 1, run.stderr);
  assert.equal(run.stdout, "");
  assert.match(
    run.stderr,
    /^Poll setup failed\. Check the local socket, empty database, owner and writer\.$/m,
  );
  console.log("Provision command loaded from the isolated Dockerfile copy set.");
} finally {
  rmSync(app, { recursive: true, force: true });
}
