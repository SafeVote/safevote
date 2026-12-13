// What a build takes from outside stays pinned: one exact Node, runner images
// by release, actions by commit, container images by digest and the Lean
// downloads of scripts/install-lean.sh by SHA-256. Reads the files only. Needs
// no network and no build.
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";

const root = resolve(import.meta.dirname, "..");
const read = (path: string): string => readFileSync(join(root, path), "utf8");
const digest = /@sha256:[0-9a-f]{64}$/;

// One exact Node version, in one file.
const node = read(".node-version");
assert.match(node, /^\d+\.\d+\.\d+\n$/, ".node-version names one exact version");

// Workflows: a runner image by release, every action by commit, Node from .node-version.
const workflows = readdirSync(join(root, ".github/workflows")).filter((name) =>
  name.endsWith(".yml"),
);
assert(workflows.length > 0);
let actions = 0;
for (const name of workflows) {
  const path = ".github/workflows/" + name;
  const text = read(path);
  if (["ci.yml", "wasm.yml", "reproduce.yml", "curve.yml"].includes(name)) {
    assert.match(text, /^ +\.\/scripts\/install-lean\.sh$/m, path + " uses the pinned installer");
    assert.doesNotMatch(text, /elan-init\.sh|elan toolchain install/);
  }
  const images = [...text.matchAll(/^\s*runs-on:\s*(.+)$/gm)].map(([, image = ""]) => image.trim());
  assert(images.length > 0, path + " names a runner image");
  // A name with the release in it, such as ubuntu-26.04 or macos-26. Never "latest".
  for (const image of images)
    assert.match(
      image,
      /^[a-z]+-\d+(?:\.\d+)?(?:-[a-z0-9]+)*$/,
      `${path}: ${image} does not name the release of a runner image, as ubuntu-26.04 does`,
    );
  for (const [, action = ""] of text.matchAll(/^\s*(?:-\s*)?uses:\s*(.+)$/gm)) {
    // A relative workflow call is pinned to the caller's own commit.
    if (
      (name === "full.yml" && /^\.\/\.github\/workflows\/[a-z]+\.yml$/.test(action)) ||
      (name === "core-cache.yml" && action === "./.github/workflows/ci.yml")
    ) {
      const target = action.slice("./.github/workflows/".length);
      assert(workflows.includes(target) && target !== name, action);
      assert.match(read(action), /^  workflow_call:$/m, action);
      continue;
    }
    assert.match(
      action,
      /^[\w.-]+\/[\w./-]+@[0-9a-f]{40} # v\d+\.\d+\.\d+$/,
      `${path}: ${action} is not pinned by commit with its release beside it`,
    );
    actions++;
  }
  assert.doesNotMatch(text, /^\s*node-version:/m, path + " takes Node from .node-version");
  assert.equal(
    text.split("actions/setup-node@").length,
    text.split("node-version-file: .node-version").length,
    path + " takes Node from .node-version wherever it installs Node",
  );
}

// The curve proof imports the application. The application's Lake graph stays independent.
const curveRoot = "proofs/p384/";
assert.equal(read(curveRoot + "lean-toolchain"), read("lean-toolchain"));
const proofManifest: unknown = JSON.parse(read(curveRoot + "lake-manifest.json"));
assert(proofManifest && typeof proofManifest === "object" && "packages" in proofManifest);
const packages: unknown = proofManifest.packages;
assert(Array.isArray(packages));
const deps = new Set<string>();
const proofDependencies: unknown[] = packages;
for (const dep of proofDependencies) {
  assert(dep && typeof dep === "object" && "name" in dep && typeof dep.name === "string");
  assert(!deps.has(dep.name));
  deps.add(dep.name);
  assert("type" in dep);
  if (dep.name === "safevote") {
    assert(dep.type === "path" && "dir" in dep && dep.dir === "../..");
    continue;
  }
  assert(dep.type === "git" && "rev" in dep && typeof dep.rev === "string");
  assert.match(dep.rev, /^[0-9a-f]{40}$/);
  if (dep.name === "mathlib") {
    assert("inputRev" in dep && dep.inputRev === dep.rev);
    assert(read(curveRoot + "lakefile.toml").includes(`rev = "${dep.rev}"`));
  }
}
assert(deps.has("safevote") && deps.has("mathlib"));
assert.doesNotMatch(read("lake-manifest.json"), /mathlib|safevote_curve_proof/i);

// Both browser workers use the same HACL* source and target sysroot.
// Keep the published archive pins aligned with the build and offline kit.
const wasm = read("wasm/build.py");
for (const name of ["LEAN", "VIR", "HACL"])
  assert.match(wasm, new RegExp("^" + name + ' = "[0-9a-f]{40}"$', "m"));
for (const arch of ["arm64", "x86_64"])
  for (const os of ["macos", "linux"])
    assert.match(wasm, new RegExp('^    "' + arch + "-" + os + '": "[0-9a-f]{64}",$', "m"));
const instructions = read("wasm/README.md");
const sysroot = /^SYSROOT = "(wasi-sysroot-\d+\.\d+\+m)"$/m.exec(wasm)?.[1];
assert(sysroot && instructions.includes(sysroot + ".tar.gz"), "WASI sysroot archive");
for (const key of ["HACL", "HACL_SHA256", "SYSROOT_SHA256"]) {
  const value = wasm.match(new RegExp("^" + key + ' = "([0-9a-f]+)"$', "m"))?.[1];
  assert(value && value.length === (key === "HACL" ? 40 : 64) && instructions.includes(value), key);
}

// The container image: the frontend and every base image by release and digest.
const dockerfile = read("deploy/container/Dockerfile");
assert.match(
  dockerfile.split("\n")[0] ?? "",
  /^# syntax=docker\/dockerfile:\d+\.\d+\.\d+@sha256:[0-9a-f]{64}$/,
);
assert.match(dockerfile, /^COPY lean-toolchain lean-toolchain\.sha256 \.\/$/m);
assert.match(dockerfile, /^COPY scripts\/install-lean\.sh \.\/scripts\/install-lean\.sh$/m);
assert.match(dockerfile, /^RUN \.\/scripts\/install-lean\.sh$/m);
assert.doesNotMatch(dockerfile, /elan-init\.sh|elan toolchain install/);
const images = new Map<string, string>();
for (const [, name = "", image = ""] of dockerfile.matchAll(/^ARG (\w+_IMAGE)=(\S+)$/gm)) {
  assert.match(image, digest, `${name} is pinned by digest`);
  assert.doesNotMatch(image, /:latest@|^[^:@]+@/, `${name} also names its release`);
  images.set(name, image);
}
assert.equal(
  images.get("NODE_IMAGE")?.startsWith(`node:${node.trim()}-`),
  true,
  "the Node image holds the version in .node-version",
);
const stages = new Set<string>();
for (const [, from = "", stage] of dockerfile.matchAll(/^FROM (\S+)(?: AS (\w+))?$/gm)) {
  const variable = /^\$\{(\w+)\}$/.exec(from)?.[1];
  assert(
    stages.has(from) || (variable !== undefined && images.has(variable)),
    `FROM ${from} is a pinned image or an earlier stage`,
  );
  if (stage) stages.add(stage);
}
assert(stages.size > 0);

// The stack: every image is the one built here or is pinned by digest.
const compose = read("deploy/container/compose.yaml");
let pulled = 0;
for (const [, image = ""] of compose.matchAll(/^\s+image:\s*(\S+)$/gm)) {
  if (image === "safevote-poll:local") continue;
  assert.match(image, digest, `compose.yaml: ${image} is pinned by digest`);
  pulled++;
}
assert(pulled > 0);

// elan and Lean: a SHA-256 for each release file of each platform, for the version in lean-toolchain.
const toolchain = /^leanprover\/lean4:v(\d+\.\d+\.\d+)\n$/.exec(read("lean-toolchain"))?.[1];
assert(toolchain, "lean-toolchain names a release");
const pins = read("lean-toolchain.sha256")
  .split("\n")
  .filter((line) => line !== "" && !line.startsWith("#"));
const files = new Map<string, string>();
for (const line of pins) {
  const [, hash = "", address = ""] =
    /^([0-9a-f]{64}) {2}(https:\/\/github\.com\/leanprover\/(?:elan|lean4)\/releases\/download\/\S+)$/.exec(
      line,
    ) ?? [];
  assert(
    hash !== "" && address !== "",
    "lean-toolchain.sha256: not a hash and a release address: " + line,
  );
  const file = address.slice(address.lastIndexOf("/") + 1);
  assert(!files.has(file), "lean-toolchain.sha256 names " + file + " twice");
  files.set(file, hash);
}
for (const platform of ["linux", "linux_aarch64", "darwin", "darwin_aarch64"])
  assert(
    files.has(`lean-${toolchain}-${platform}.tar.zst`),
    `a hash for Lean ${toolchain} on ${platform}`,
  );
for (const target of [
  "x86_64-unknown-linux-gnu",
  "aarch64-unknown-linux-gnu",
  "x86_64-apple-darwin",
  "aarch64-apple-darwin",
])
  assert(files.has(`elan-${target}.tar.gz`), "a hash for elan on " + target);
// The checked install never hands a download to a shell.
assert.doesNotMatch(
  read("scripts/install-lean.sh"),
  /\b(?:curl|wget)\b[^\n|]*\|\s*(?:sudo\s+)?(?:ba|da|z)?sh\b/,
  "scripts/install-lean.sh pipes a download into a shell",
);

// Lake links the verifier for the macOS version in this variable when the
// environment has one. No build takes it from there.
assert.match(
  read("Makefile"),
  /^unexport MACOSX_DEPLOYMENT_TARGET$/m,
  "the Makefile keeps MACOSX_DEPLOYMENT_TARGET out of every build",
);

console.log(
  `Pins hold: Node ${node.trim()}, ${actions} actions by commit in ${workflows.length} workflows, ${images.size} base images and ${pulled} stack images by digest, ${files.size} Lean and elan files by SHA-256.`,
);
