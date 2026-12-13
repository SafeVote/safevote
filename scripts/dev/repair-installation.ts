// A stopped poll has one local installation supervisor. Every version is
// reviewed by digest before installation. Only the current pointer changes.
import { createHash, hash } from "node:crypto";
import {
  chmodSync,
  closeSync,
  constants,
  copyFileSync,
  fstatSync,
  fsyncSync,
  lstatSync,
  mkdtempSync,
  openSync,
  readFileSync,
  readSync,
  readdirSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import type { Pins } from "../../remote/format2/recording.ts";

export interface RepairRuntime {
  verifier: string;
  /** SQLite schema and migration policy actually loaded by the recording store. */
  schema: string;
}
export interface RepairConfig {
  pins: Pins;
  maxActive: number;
}
export interface RepairSelector {
  inspect(): string;
  activate(digest: string): void;
  selected(): RepairConfig & { verifier: string };
}

const hexDigest = /^[0-9a-f]{64}$/u;
const failure = () => Error("invalid-repair-installation");
const readOnly = constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK;

function checkDigest(value: string): void {
  if (typeof value !== "string" || value.length !== 64 || !hexDigest.test(value)) throw failure();
}

function configBytes(config: RepairConfig): Buffer {
  const { definition, election } = config.pins;
  checkDigest(definition);
  checkDigest(election);
  if (!Number.isSafeInteger(config.maxActive) || config.maxActive < 1 || config.maxActive > 64)
    throw failure();
  return Buffer.from(JSON.stringify({ definition, election, maxActive: config.maxActive }) + "\n");
}

function readConfig(bytes: Buffer): RepairConfig {
  const fields: unknown = JSON.parse(bytes.toString("utf8"));
  if (
    !fields ||
    typeof fields !== "object" ||
    !("definition" in fields) ||
    !("election" in fields) ||
    !("maxActive" in fields) ||
    typeof fields.definition !== "string" ||
    typeof fields.election !== "string" ||
    typeof fields.maxActive !== "number"
  )
    throw failure();
  const config = {
    pins: { definition: fields.definition, election: fields.election },
    maxActive: fields.maxActive,
  };
  if (!configBytes(config).equals(bytes)) throw failure();
  return config;
}

function checkDirectory(path: string, mode: number): void {
  const s = lstatSync(path);
  if (!s.isDirectory() || s.uid !== process.getuid?.() || (s.mode & 0o7777) !== mode)
    throw failure();
}

function checkFile(fd: number, mode?: number): void {
  const s = fstatSync(fd);
  if (
    !s.isFile() ||
    s.size < 1 ||
    (mode !== undefined &&
      ((s.mode & 0o7777) !== mode || s.uid !== process.getuid?.() || s.nlink !== 1))
  )
    throw failure();
}

function fileDigest(path: string, mode?: number): string {
  const fd = openSync(path, readOnly);
  try {
    checkFile(fd, mode);
    const digest = createHash("sha256");
    const buffer = Buffer.allocUnsafe(128 * 1024);
    for (;;) {
      const n = readSync(fd, buffer);
      if (!n) break;
      digest.update(buffer.subarray(0, n));
    }
    return digest.digest("hex");
  } finally {
    closeSync(fd);
  }
}

function readSmall(path: string): Buffer {
  const fd = openSync(path, readOnly);
  try {
    checkFile(fd, 0o400);
    if (fstatSync(fd).size > 1024) throw failure();
    return readFileSync(fd);
  } finally {
    closeSync(fd);
  }
}

function identify(config: Buffer, exe: string, schema: string): string {
  // Fixed names, order and normalized modes, with exact file digests.
  return hash(
    "sha256",
    [
      "SafeVote/CHANGE-05/local-installation/v1",
      "0400 config.json " + hash("sha256", config),
      "0500 safevote " + exe,
      "0400 store.ts " + schema,
      "",
    ].join("\n"),
  );
}

export function releaseDigest(runtime: RepairRuntime, config: RepairConfig): string {
  return identify(configBytes(config), fileDigest(runtime.verifier), fileDigest(runtime.schema));
}

function checked(
  folder: string,
  digest: string,
  runtime: RepairRuntime,
): RepairConfig & { verifier: string } {
  checkDigest(digest);
  checkDirectory(folder, 0o700);
  const root = join(folder, digest);
  checkDirectory(root, 0o500);
  if (readdirSync(root).toSorted().join("\n") !== "config.json\nsafevote\nstore.ts")
    throw failure();
  const verifier = join(root, "safevote");
  const config = readSmall(join(root, "config.json"));
  const exe = fileDigest(verifier, 0o500);
  const schema = fileDigest(join(root, "store.ts"), 0o400);
  if (
    identify(config, exe, schema) !== digest ||
    fileDigest(runtime.verifier) !== exe ||
    fileDigest(runtime.schema) !== schema
  )
    throw failure();
  return { ...readConfig(config), verifier };
}

function sync(path: string): void {
  const fd = openSync(path, readOnly);
  try {
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
}

export function installRelease(
  folder: string,
  reviewed: string,
  runtime: RepairRuntime,
  config: RepairConfig,
): void {
  checkDigest(reviewed);
  checkDirectory(folder, 0o700);
  const target = join(folder, reviewed);
  if (lstatSync(target, { throwIfNoEntry: false })) {
    if (releaseDigest(runtime, config) !== reviewed) throw failure();
    checked(folder, reviewed, runtime);
    return;
  }
  const stage = mkdtempSync(join(folder, ".install-"));
  let published = false;
  try {
    const bytes = configBytes(config);
    const exe = join(stage, "safevote");
    const schema = join(stage, "store.ts");
    writeFileSync(join(stage, "config.json"), bytes, { flag: "wx", mode: 0o400 });
    for (const [from, to, mode] of [
      [runtime.verifier, exe, 0o500],
      [runtime.schema, schema, 0o400],
    ] as const) {
      if (!lstatSync(from).isFile()) throw failure();
      copyFileSync(from, to, constants.COPYFILE_EXCL | constants.COPYFILE_FICLONE);
      chmodSync(to, mode);
      sync(to);
    }
    if (identify(bytes, fileDigest(exe, 0o500), fileDigest(schema, 0o400)) !== reviewed)
      throw failure();
    sync(join(stage, "config.json"));
    chmodSync(stage, 0o500);
    sync(stage);
    renameSync(stage, target);
    published = true;
    sync(folder);
  } finally {
    if (!published) {
      chmodSync(stage, 0o700);
      rmSync(stage, { recursive: true });
    }
  }
}

export function openRepairInstallations(folder: string, runtime: RepairRuntime): RepairSelector {
  checkDirectory(folder, 0o700);
  const pointer = join(folder, "current");
  function current(): string {
    checkDirectory(folder, 0o700);
    const raw = readSmall(pointer);
    const value = raw.toString("utf8", 0, 64);
    checkDigest(value);
    if (!raw.equals(Buffer.from(value + "\n"))) throw failure();
    return value;
  }
  return {
    inspect() {
      const digest = current();
      checked(folder, digest, runtime);
      return digest;
    },
    selected() {
      return checked(folder, current(), runtime);
    },
    activate(digest) {
      checked(folder, digest, runtime);
      if (lstatSync(pointer, { throwIfNoEntry: false })) {
        const before = current();
        if (before === digest) return;
        checked(folder, before, runtime);
      }
      const temp = mkdtempSync(join(folder, ".select-"));
      const next = join(temp, "next");
      try {
        writeFileSync(next, digest + "\n", { flag: "wx", mode: 0o400 });
        sync(next);
        renameSync(next, pointer);
        sync(folder);
      } finally {
        rmSync(temp, { recursive: true });
      }
    },
  };
}
