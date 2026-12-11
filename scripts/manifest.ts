// The build manifest: one file that names a build and the SHA-256 of every file
// it ships. Two builds of one commit on one platform must write the same bytes.
// docs/reproducible-builds.md says what that proves.
//
//   node scripts/manifest.ts write <file> [--commit <id>] [<part> ...]
//   node scripts/manifest.ts compare <first> <second> [<part> ...]
//
// The exit code is 0 when the manifest is written or the two agree, 1 when the
// two differ, and 2 when the command could not do its work: wrong arguments, a
// file that cannot be read or is no manifest, a part that is not built.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  closeSync,
  existsSync,
  lstatSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  readSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { webInventoryError } from "./web-inventory.ts";

/** What a build ships, in the order of the build. The macOS app embeds the standalone Format 2 practice page. */
export const parts = ["web", "verifier", "native", "desk"] as const;
export type Part = (typeof parts)[number];
type Reactor = { sha256: string; link: string[] };
type Reactors = Record<"draft" | "format2", Reactor>;
export type Manifest = {
  format: "safevote-build-1";
  /** The commit the source came from. */
  commit: string;
  /** The operating system and processor of the build, which the native files depend on. */
  platform: string;
  /** Each tool the build ran, with the version it reports. */
  tools: Record<string, string>;
  /** For each part, the SHA-256 of every file, by its path from the top of the checkout. */
  files: Partial<Record<Part, Record<string, string>>>;
  reactors?: Reactors;
};
const format = "safevote-build-1";
const isPart = (name: string): name is Part => parts.some((part) => part === name);

/** The SHA-256 of a file, read in pieces so that a large library does not fill memory. */
export function sha256(file: string): string {
  const hash = createHash("sha256");
  const piece = Buffer.alloc(1 << 20);
  const handle = openSync(file, "r");
  try {
    for (let read = readSync(handle, piece); read > 0; read = readSync(handle, piece))
      hash.update(piece.subarray(0, read));
  } finally {
    closeSync(handle);
  }
  return hash.digest("hex");
}

/** Every file under a folder of the checkout, as paths from the top of the checkout. */
function filesUnder(root: string, folder: string): string[] {
  if (!existsSync(join(root, folder))) throw Error(`${folder} is missing. Build it first.`);
  if (!lstatSync(join(root, folder)).isDirectory()) throw Error(`${folder} is not a directory.`);
  const found: string[] = [];
  for (const entry of readdirSync(join(root, folder), { recursive: true, withFileTypes: true })) {
    if (entry.isDirectory()) continue;
    const path = join(entry.parentPath, entry.name).slice(root.length + 1);
    // A link or a device would be shipped as something other than the bytes listed here.
    if (!entry.isFile()) throw Error(`${path} is not a regular file, so it has no hash to list.`);
    found.push(path);
  }
  if (!found.length) throw Error(`${folder} is empty. Build it first.`);
  return found;
}

/** The files of one part on this platform. */
function filesOf(root: string, part: Part, platform: string): string[] {
  const lists: Record<Part, () => string[]> = {
    web: () =>
      ["build/web", "build/format2-voter", "build/organizer-review"].flatMap((folder) =>
        filesUnder(root, folder),
      ),
    verifier: () => [".lake/build/bin/safevote"],
    // Ship the pinned runtime beside the library on both platforms.
    native: () =>
      platform.startsWith("darwin")
        ? ["build/libleanshared.dylib", "build/libsafevote.dylib"]
        : ["build/libleanshared.so", "build/libsafevote.so"],
    desk: () => filesUnder(root, "build/SafeVote Desk.app"),
  };
  return lists[part]();
}

/** The hash of each file of the named parts. Sorted by code unit, never by locale. */
export function hashParts(
  root: string,
  wanted: readonly Part[],
  platform: string,
): Manifest["files"] {
  const files: Manifest["files"] = {};
  for (const part of parts) {
    if (!wanted.includes(part)) continue;
    const hashes: Record<string, string> = {};
    for (const path of filesOf(root, part, platform).toSorted()) {
      if (!existsSync(join(root, path))) throw Error(`${path} is missing. Build it first.`);
      if (!lstatSync(join(root, path)).isFile())
        throw Error(`${path} is not a regular file, so it has no hash to list.`);
      hashes[path] = sha256(join(root, path));
    }
    files[part] = hashes;
  }
  return files;
}

/** The same names and values with the names in code unit order, whatever the locale. */
const sorted = (record: Record<string, string>): Record<string, string> =>
  Object.fromEntries(Object.entries(record).toSorted(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
/** Every name in either record, once, in code unit order. */
const names = (a: Record<string, string>, b: Record<string, string>): string[] =>
  [...new Set([...Object.keys(a), ...Object.keys(b)])].toSorted();

/** The bytes of a manifest file: keys in a fixed order, two spaces, one final newline. */
export function serialize(manifest: Manifest): string {
  const files: Manifest["files"] = {};
  for (const part of parts) {
    const hashes = manifest.files[part];
    if (hashes) files[part] = sorted(hashes);
  }
  const ordered: Manifest = {
    format,
    commit: manifest.commit,
    platform: manifest.platform,
    tools: sorted(manifest.tools),
    files,
  };
  if (manifest.reactors) ordered.reactors = reactors(manifest.reactors);
  return JSON.stringify(ordered, null, 2) + "\n";
}

function strings(value: unknown, what: string): Record<string, string> {
  if (typeof value !== "object" || value === null || Array.isArray(value))
    throw Error(`The manifest's ${what} is not a list of names and values.`);
  const record: Record<string, string> = {};
  const entries: [string, unknown][] = Object.entries(value);
  for (const [name, item] of entries) {
    if (typeof item !== "string")
      throw Error(`The manifest's ${what} has a value that is no text.`);
    record[name] = item;
  }
  return record;
}

function reactor(value: unknown): Reactor {
  if (typeof value !== "object" || value === null) throw Error("Invalid Wasm link evidence.");
  const entries = new Map<string, unknown>(Object.entries(value));
  const digest = entries.get("sha256");
  const link = entries.get("link");
  if (
    entries.size !== 2 ||
    typeof digest !== "string" ||
    !/^[0-9a-f]{64}$/.test(digest) ||
    !Array.isArray(link) ||
    !link.length ||
    link.length > 8192 ||
    !link.every((arg): arg is string => typeof arg === "string" && /^[!-~]{1,512}$/.test(arg))
  )
    throw Error("Invalid Wasm link evidence.");
  return { sha256: digest, link };
}

function reactors(value: unknown): Reactors {
  if (typeof value !== "object" || value === null) throw Error("Missing Wasm link evidence.");
  const entries = new Map<string, unknown>(Object.entries(value));
  if (entries.size !== 2) throw Error("Expected both Wasm link records.");
  return { draft: reactor(entries.get("draft")), format2: reactor(entries.get("format2")) };
}

/** Reads a manifest file and refuses one that is not in this format. */
export function parse(text: string): Manifest {
  const data: unknown = JSON.parse(text);
  if (typeof data !== "object" || data === null) throw Error("The manifest is not an object.");
  const fields = new Map<string, unknown>(Object.entries(data));
  const commit = fields.get("commit");
  const platform = fields.get("platform");
  if (fields.get("format") !== format || typeof commit !== "string" || typeof platform !== "string")
    throw Error(`The manifest is not in the format ${format}.`);
  const listed = fields.get("files");
  if (typeof listed !== "object" || listed === null) throw Error("The manifest lists no files.");
  const files: Manifest["files"] = {};
  const sections: [string, unknown][] = Object.entries(listed);
  for (const [name, hashes] of sections) {
    if (!isPart(name)) throw Error(`The manifest has an unknown part: ${name}`);
    files[name] = strings(hashes, `part ${name}`);
  }
  return {
    format,
    commit,
    platform,
    tools: strings(fields.get("tools"), "tools"),
    files,
    ...(fields.has("reactors") ? { reactors: reactors(fields.get("reactors")) } : {}),
  };
}

/**
 * Every way two manifests differ, one line each, with the files that differ named.
 * With parts given, only the commit and the files of those parts are compared:
 * that is the check between two platforms, whose tools differ by nature.
 */
export function differences(
  first: Manifest,
  second: Manifest,
  only: readonly Part[] = [],
): string[] {
  const found: string[] = [];
  const note = (what: string, a: string | undefined, b: string | undefined): void => {
    if (a === b) return;
    if (a === undefined) found.push(`only in the second build: ${what}`);
    else if (b === undefined) found.push(`only in the first build: ${what}`);
    else found.push(`differs: ${what}\n    first  ${a}\n    second ${b}`);
  };
  note("commit", first.commit, second.commit);
  if (only.length === 0) {
    note("platform", first.platform, second.platform);
    for (const tool of names(first.tools, second.tools))
      note(`tool ${tool}`, first.tools[tool], second.tools[tool]);
  }
  for (const part of parts) {
    if (only.length > 0 && !only.includes(part)) continue;
    const a = first.files[part];
    const b = second.files[part];
    if (a && b) for (const path of names(a, b)) note(path, a[path], b[path]);
    else if (a) found.push(`only in the first build: part ${part}`);
    else if (b) found.push(`only in the second build: part ${part}`);
    else if (only.length > 0) found.push(`in neither build: part ${part}`);
  }
  if (only.length === 0 || only.includes("web")) {
    for (const kind of ["draft", "format2"] as const) {
      const a = first.reactors?.[kind];
      const b = second.reactors?.[kind];
      note(kind + " Wasm", a?.sha256, b?.sha256);
      const plan = (entry: Reactor | undefined): string | undefined =>
        entry && createHash("sha256").update(JSON.stringify(entry.link)).digest("hex");
      note(kind + " Wasm link", plan(a), plan(b));
    }
  }
  // Once the two web maps agree, the same inventory check applies to both.
  if (!found.length && (only.length === 0 || only.includes("web")) && first.files.web) {
    const issue = webInventoryError(first.files.web);
    if (issue) found.push(issue);
  }
  return found;
}

const run = (command: string, args: string[]): string =>
  execFileSync(command, args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
const firstLine = (text: string): string => text.split("\n")[0] ?? "";

/** The version of a package as it is installed, which is what the build ran. */
function installed(root: string, name: string): string {
  const data: unknown = JSON.parse(
    readFileSync(join(root, "node_modules", name, "package.json"), "utf8"),
  );
  const version =
    typeof data === "object" && data !== null
      ? new Map<string, unknown>(Object.entries(data)).get("version")
      : undefined;
  if (typeof version !== "string") throw Error(`node_modules/${name} names no version.`);
  return version;
}

/** The version each tool behind the named parts reports on this machine. */
function toolsOf(root: string, wanted: readonly Part[], platform: string): Record<string, string> {
  const tools: Record<string, string> = {};
  const mac = platform.startsWith("darwin");
  if (wanted.includes("web")) {
    tools["node"] = process.version;
    tools["npm"] = run("npm", ["--version"]);
    for (const name of ["esbuild", "esbuild-plugin-solid", "solid-js", "@tailwindcss/cli"])
      tools[name] = installed(root, name);
  }
  if (wanted.includes("verifier") || wanted.includes("native")) {
    tools["lean"] = run("lean", ["--version"]);
    tools["lake"] = run("lake", ["--version"]);
    // The compiler inside the Lean toolchain, which builds the verifier.
    tools["lean clang"] = firstLine(
      run(join(run("lean", ["--print-prefix"]), "bin/clang"), ["--version"]),
    );
  }
  // On Linux the default host compiler is Lean's clang. Record a CC override.
  if (wanted.includes("native") && !mac && process.env["CC"])
    tools["cc"] = firstLine(run(process.env["CC"], ["--version"]));
  if (mac && (wanted.includes("native") || wanted.includes("desk")))
    tools["macos sdk"] = run("xcrun", ["--sdk", "macosx", "--show-sdk-version"]);
  if (wanted.includes("desk")) tools["swift"] = firstLine(run("swiftc", ["--version"]));
  return tools;
}

/** The commit of a git checkout, marked when the files are not exactly that commit. */
function commitOf(root: string): string {
  const git = (args: string[]): string =>
    execFileSync("git", args, { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
  try {
    const commit = git(["rev-parse", "HEAD"]).trim();
    return git(["status", "--porcelain"]) === "" ? commit : commit + " with uncommitted changes";
  } catch {
    throw Error("This folder is not a git checkout. Name the commit: make manifest COMMIT=<id>");
  }
}

/** Writes the manifest of this checkout's build and says what it lists. */
function write(file: string, commit: string | undefined, named: Part[]): void {
  const root = resolve(import.meta.dirname, "..");
  const platform = `${process.platform}-${process.arch}`;
  // The desk app is the macOS one, so a manifest of everything has that part on macOS only.
  const wanted =
    named.length > 0
      ? named
      : parts.filter((part) => part !== "desk" || platform.startsWith("darwin"));
  const manifest: Manifest = {
    format,
    commit: commit ?? commitOf(root),
    platform,
    tools: toolsOf(root, wanted, platform),
    files: hashParts(root, wanted, platform),
  };
  if (manifest.files.web) {
    const read = (kind: "draft" | "format2"): Reactor => {
      const path = join(root, "build", "wasm", kind + ".wasm");
      const record = reactor(JSON.parse(readFileSync(path + ".json", "utf8")));
      if (sha256(path) !== record.sha256) throw Error("Stale Wasm link evidence for " + kind);
      return record;
    };
    if (
      ["draft", "format2"].some((kind) =>
        existsSync(join(root, "build", "wasm", kind + ".wasm.json")),
      )
    )
      manifest.reactors = { draft: read("draft"), format2: read("format2") };
    const issue = webInventoryError(manifest.files.web);
    if (issue) throw Error(issue);
  }
  mkdirSync(dirname(resolve(file)), { recursive: true });
  writeFileSync(file, serialize(manifest));
  console.log(
    `Wrote ${file}: ${count(manifest, wanted)} files of ${wanted.join(", ")} at commit ${manifest.commit}`,
  );
}
const count = (manifest: Manifest, of: readonly Part[]): number =>
  of.reduce((sum, part) => sum + Object.keys(manifest.files[part] ?? {}).length, 0);

/** The text of a manifest file and what it says. A file that cannot be used is named. */
function load(file: string): { text: string; manifest: Manifest } {
  try {
    const text = readFileSync(file, "utf8");
    return { text, manifest: parse(text) };
  } catch (error) {
    throw Error(`Cannot read the manifest ${file}: ${reason(error)}`, { cause: error });
  }
}
const reason = (error: unknown): string => (error instanceof Error ? error.message : String(error));

/** Compares two manifest files, names what differs and returns whether they agree. */
function compare(first: string, second: string, named: Part[], candidate?: string): boolean {
  const [{ text: a, manifest }, { text: b, manifest: other }] = [load(first), load(second)];
  const found = differences(manifest, other, named);
  if (candidate !== undefined) {
    if (
      !/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(candidate) ||
      manifest.commit !== candidate ||
      other.commit !== candidate
    )
      found.push("Both manifests must name the full candidate commit.");
    if (!manifest.platform.startsWith("linux-") || !other.platform.startsWith("darwin-"))
      found.push("Supply the Linux builder manifest followed by the macOS builder manifest.");
  }
  // Two manifests of the same build must also be the same bytes.
  if (found.length === 0 && named.length === 0 && a !== b)
    found.push("The two manifests list the same build but are not the same bytes.");
  // Canonical text also excludes duplicate JSON keys lost during parsing.
  if (
    !found.length &&
    (named.length === 0 || named.includes("web")) &&
    manifest.files.web &&
    (a !== serialize(manifest) || b !== serialize(other))
  )
    found.push("Expected canonical web manifests.");
  if (found.length > 0) {
    console.error(`${first} and ${second} failed comparison:`);
    for (const line of found) console.error("  " + line);
    return false;
  }
  const compared = named.length > 0 ? named : parts.filter((part) => manifest.files[part]);
  const files = `${count(manifest, compared)} files of ${compared.join(", ")}`;
  console.log(
    named.length > 0
      ? `The same commit and the same ${files} in both.`
      : `The two manifests are the same bytes: ${files}.`,
  );
  return true;
}

function main(args: string[]): number {
  const [command, ...rest] = args;
  if (command === "check-web-candidate") {
    const [candidate, linux, mac] = rest;
    if (rest.length !== 3 || !candidate || !linux || !mac) return usage();
    return compare(linux, mac, ["web"], candidate) ? 0 : 1;
  }
  const at = rest.indexOf("--commit");
  const commit = at === -1 ? undefined : rest[at + 1];
  const plain = at === -1 ? rest : rest.toSpliced(at, 2);
  const taken = command === "write" ? 1 : command === "compare" ? 2 : 0;
  const files = plain.slice(0, taken);
  const named = plain.slice(taken);
  const [first, second] = files;
  if (taken === 0 || files.length < taken || !first || !named.every(isPart)) return usage();
  if (command === "write" && (at === -1 || commit)) {
    write(first, commit, named);
    return 0;
  }
  if (command === "compare" && at === -1 && second) return compare(first, second, named) ? 0 : 1;
  return usage();
}
function usage(): number {
  console.error(
    `Usage: node scripts/manifest.ts write <file> [--commit <id>] [<part> ...]\n` +
      `       node scripts/manifest.ts compare <first> <second> [<part> ...]\n` +
      `       node scripts/manifest.ts check-web-candidate <commit> <linux> <macos>\n` +
      `Parts: ${parts.join(", ")}. Without parts, write lists every part this platform builds\n` +
      `and compare checks everything, the tools included.`,
  );
  return 2;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    process.exitCode = main(process.argv.slice(2));
  } catch (error) {
    // A file that is missing or is no manifest is not a difference between two builds.
    console.error(reason(error));
    process.exitCode = 2;
  }
}
