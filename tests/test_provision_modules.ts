// Mirror the provision stage's explicit COPY list outside the checkout.
// With no argument use installed deploy dependencies and source modules.
// An optional poll package exercises the actual /poll input to that stage.
import assert from "node:assert/strict";
import { checkApplication } from "../deploy/container/image-files.ts";
import { pollFiles } from "../scripts/package-poll.ts";
import { spawnSync } from "node:child_process";
import {
  cpSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
  renameSync,
  mkdirSync,
} from "node:fs";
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
      cpSync(join(base === "poll" ? poll : root, name), join(app, target), {
        recursive: true,
        // make hosted-install marks local installs. A packaged tree gets no exemption.
        filter: (src) => poll !== root || src !== join(root, "deploy/node_modules/.safevote-stamp"),
      });
    }
  }
  if (poll !== root) checkApplication(poll, "poll");
  checkApplication(app, "provision");
  const inspect = () => checkApplication(app, "provision");
  const migration = join(app, "deploy/postgres/002_format2.sql");
  const hidden = join(app, ".unexpected");
  const extra = join(app, "deploy/node_modules/pg/.unexpected");
  writeFileSync(extra, "");
  assert.throws(inspect, /dependency inventory/);
  unlinkSync(extra);
  writeFileSync(hidden, "");
  assert.throws(inspect, /application inventory/);
  unlinkSync(hidden);
  mkdirSync(hidden);
  assert.throws(inspect, /empty application directory/);
  rmSync(hidden, { recursive: true });
  const npmLock = join(app, "deploy/node_modules/.package-lock.json");
  renameSync(npmLock, hidden);
  assert.throws(inspect, /dependency inventory/);
  renameSync(hidden, npmLock);
  const bytes = readFileSync(migration);
  unlinkSync(migration);
  assert.throws(inspect, /application inventory/);
  symlinkSync(join(app, "LICENSE"), migration);
  assert.throws(inspect, /application file type/);
  unlinkSync(migration);
  writeFileSync(migration, bytes);
  const modules = join(app, "deploy/node_modules");
  renameSync(modules, hidden);
  symlinkSync(hidden, modules, "dir");
  assert.throws(inspect, /application file type/);
  unlinkSync(modules);
  renameSync(hidden, modules);
  checkApplication(app, "provision");
  assert(statSync(migration).isFile());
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
