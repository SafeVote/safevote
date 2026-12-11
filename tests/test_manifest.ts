// The manifest tool: what it lists, the bytes it writes and how it names a difference.
// Needs no build. `make reproduce` runs the same tool on two real builds.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import {
  differences,
  hashParts,
  parse,
  serialize,
  sha256,
  type Manifest,
} from "../scripts/manifest.ts";
import { webFiles } from "../scripts/web-inventory.ts";

const tool = resolve(import.meta.dirname, "../scripts/manifest.ts");
const root = mkdtempSync(join(tmpdir(), "sv-manifest-"));
const put = (path: string, content: string | Uint8Array): void => {
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), content);
};
const hex = (content: string | Uint8Array): string =>
  createHash("sha256").update(content).digest("hex");

try {
  // A file is hashed whole, also when it is larger than the piece read at a time.
  put("abc", "abc");
  assert.equal(
    sha256(join(root, "abc")),
    "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
  );
  const large = Buffer.alloc((3 << 20) + 5, "safevote");
  put("large", large);
  assert.equal(sha256(join(root, "large")), hex(large));

  // Every file under all three web output directories is listed, by code unit order: a capital letter
  // sorts before a small one in every locale.
  put("build/web/b.js", "b");
  put("build/web/a/a.css", "a");
  put("build/web/Z.html", "z");
  assert.throws(() => hashParts(root, ["web"], "linux-x64"), /format2-voter is missing/);
  put("build/format2-voter/index.html", "voter");
  assert.throws(() => hashParts(root, ["web"], "linux-x64"), /organizer-review is missing/);
  symlinkSync("format2-voter", join(root, "build/organizer-review"));
  assert.throws(() => hashParts(root, ["web"], "linux-x64"), /organizer-review is not a directory/);
  rmSync(join(root, "build/organizer-review"));
  mkdirSync(join(root, "build/organizer-review"));
  assert.throws(() => hashParts(root, ["web"], "linux-x64"), /organizer-review is empty/);
  put("build/organizer-review/index.html", "organizer");
  const web = hashParts(root, ["web"], "linux-x64");
  assert.deepEqual(Object.keys(web), ["web"]);
  assert.deepEqual(Object.entries(web.web ?? {}), [
    ["build/format2-voter/index.html", hex("voter")],
    ["build/organizer-review/index.html", hex("organizer")],
    ["build/web/Z.html", hex("z")],
    ["build/web/a/a.css", hex("a")],
    ["build/web/b.js", hex("b")],
  ]);

  // The shipped CLI is sufficient even in a build with no intermediate archives.
  const cli = ".lake/build/bin/safevote";
  assert.throws(() => hashParts(root, ["verifier"], "linux-x64"), /bin\/safevote is missing/);
  put(cli, "verifier");
  put("build/libsafevote.so", "build/libsafevote.so");
  assert.throws(() => hashParts(root, ["native"], "linux-x64"), /libleanshared\.so is missing/);
  symlinkSync("libsafevote.so", join(root, "build/libleanshared.so"));
  assert.throws(() => hashParts(root, ["native"], "linux-x64"), /is not a regular file/);
  rmSync(join(root, "build/libleanshared.so"));
  put("build/libleanshared.so", "lean runtime");
  const linux = hashParts(root, ["native", "verifier"], "linux-x64");
  assert.deepEqual(Object.keys(linux), ["verifier", "native"]);
  assert.deepEqual(linux.verifier, { [cli]: hex("verifier") });
  assert.deepEqual(linux.native, {
    "build/libleanshared.so": hex("lean runtime"),
    "build/libsafevote.so": hex("build/libsafevote.so"),
  });
  assert.throws(
    () => hashParts(root, ["native"], "darwin-arm64"),
    /libleanshared\.dylib is missing/,
  );
  assert.throws(() => hashParts(root, ["desk"], "darwin-arm64"), /SafeVote Desk\.app is missing/);

  // A link is not a file with bytes of its own.
  symlinkSync("b.js", join(root, "build/web/link.js"));
  assert.throws(() => hashParts(root, ["web"], "linux-x64"), /link\.js is not a regular file/);
  rmSync(join(root, "build/web/link.js"));

  // Replace the discovery fixtures with the complete release inventory.
  for (const folder of ["web", "format2-voter", "organizer-review"])
    rmSync(join(root, "build", folder), { recursive: true });
  for (const path of webFiles) put(path, path);
  const voter = "build/format2-voter/index.html";
  const offline = "build/web/remote/offline.html";
  assert(webFiles.has(voter) && webFiles.has(offline));
  for (const folder of ["web/licenses", "format2-voter"])
    for (const name of ["HACL-LICENSE", "KaRaMeL-NOTICE"])
      assert(webFiles.has("build/" + folder + "/" + name));

  // The bytes of a manifest do not depend on the order its parts were gathered in.
  const manifest: Manifest = {
    format: "safevote-build-1",
    commit: "c".repeat(64),
    platform: "linux-x64",
    tools: { node: "v24.24.0", lean: "Lean (version 4.36.0)" },
    files: hashParts(root, ["web", "verifier", "native"], "linux-x64"),
  };
  const shuffled: Manifest = {
    files: {
      native: Object.fromEntries(Object.entries(manifest.files.native ?? {}).toReversed()),
      web: Object.fromEntries(Object.entries(manifest.files.web ?? {}).toReversed()),
      verifier: manifest.files.verifier ?? {},
    },
    tools: { lean: "Lean (version 4.36.0)", node: "v24.24.0" },
    platform: "linux-x64",
    commit: "c".repeat(64),
    format: "safevote-build-1",
  };
  const text = serialize(manifest);
  assert.equal(serialize(shuffled), text);
  assert(text.endsWith("}\n") && !text.endsWith("\n\n"));
  assert.deepEqual(
    [...text.matchAll(/^ {2}"([a-z]+)":/gm)].map(([, name]) => name),
    ["format", "commit", "platform", "tools", "files"],
  );
  assert.deepEqual(parse(text), manifest);
  assert.throws(() => parse(text.replace("safevote-build-1", "safevote-build-0")), /format/);
  assert.throws(() => parse(text.replace('"web"', '"other"')), /unknown part/);
  assert.throws(() => parse(text.replace(`"${hex(voter)}"`, "7")), /no text/);

  // A difference is named: the file, and what each build has.
  const wasm = {
    draft: { sha256: hex("draft"), link: ["draft-link"] },
    format2: { sha256: hex("format2"), link: ["public-link"] },
  };
  const linked = { ...manifest, reactors: wasm };
  assert.deepEqual(parse(serialize(linked)), linked);
  const otherLink = {
    ...manifest,
    reactors: { ...wasm, draft: { ...wasm.draft, link: ["changed"] } },
  };
  assert.match(differences(linked, otherLink, ["web"]).join("\n"), /draft Wasm link/);
  assert.deepEqual(
    differences(linked, otherLink, ["native"]).filter((d) => d.includes("Wasm")),
    [],
  );
  assert.throws(() => parse(serialize(linked).replace('"format2": {', '"wrong": {')), /Wasm/);
  assert.deepEqual(differences(manifest, parse(text)), []);
  put(cli, "Verifier");
  const rebuilt = {
    ...manifest,
    files: hashParts(root, ["web", "verifier", "native"], "linux-x64"),
  };
  assert.deepEqual(differences(manifest, rebuilt), [
    `differs: ${cli}\n    first  ${hex("verifier")}\n    second ${hex("Verifier")}`,
  ]);
  const other = parse(text);
  other.tools["node"] = "v26.12.1";
  assert(other.files.web);
  other.files.web[offline] = hex("changed");
  delete other.files.web[voter];
  (other.files.native ?? {})["build/extra.so"] = hex("extra");
  assert.deepEqual(differences(manifest, other), [
    "differs: tool node\n    first  v24.24.0\n    second v26.12.1",
    `only in the first build: ${voter}`,
    `differs: ${offline}\n    first  ${hex(offline)}\n    second ${hex("changed")}`,
    "only in the second build: build/extra.so",
  ]);
  // Between two platforms only the commit and the named parts count.
  assert.deepEqual(differences(manifest, other, ["verifier"]), []);
  assert.deepEqual(differences(manifest, other, ["web"]).length, 2);
  assert.deepEqual(differences(manifest, { ...other, commit: "d".repeat(64) }, ["verifier"]), [
    `differs: commit\n    first  ${"c".repeat(64)}\n    second ${"d".repeat(64)}`,
  ]);
  assert.deepEqual(differences(manifest, { ...manifest, files: {} }, ["web", "desk"]), [
    "only in the first build: part web",
    "in neither build: part desk",
  ]);

  // The command reports the same, and its exit code says whether the builds agree.
  const run = (...args: string[]): { code: number | null; out: string; err: string } => {
    const done = spawnSync(process.execPath, [tool, ...args], { encoding: "utf8" });
    return { code: done.status, out: done.stdout, err: done.stderr };
  };
  put("first.json", text);
  put("second.json", text);
  put("other.json", serialize(other));
  put("spaced.json", JSON.stringify(manifest));
  const [first, second, changed, spaced] = ["first", "second", "other", "spaced"].map((name) =>
    join(root, name + ".json"),
  );
  assert(first && second && changed && spaced);
  const same = run("compare", first, second);
  assert.equal(same.code, 0, same.err);
  assert.match(same.out, /same bytes: 40 files of web, verifier, native\./);
  const differing = run("compare", first, changed);
  assert.equal(differing.code, 1);
  assert.match(differing.err, /differs: build\/web\/remote\/offline\.html/);
  assert.match(differing.err, /only in the first build: build\/format2-voter\/index\.html/);
  assert.equal(run("compare", first, changed, "verifier").code, 0);
  // Cross-platform checks ignore tool and platform differences. A common
  // omission or addition still fails, including when the count stays the same.
  const entries = manifest.files.web;
  assert(entries);
  const mac = {
    ...manifest,
    platform: "darwin-arm64",
    tools: { node: "v26.12.1" },
    files: { web: entries },
  };
  put("second.json", serialize(mac));
  const cross = run("compare", first, second, "web");
  assert.equal(cross.code, 0, cross.err);
  const candidate = (revision: string, linuxPath = first, macPath = second) =>
    run("check-web-candidate", revision, linuxPath, macPath);
  assert.equal(candidate(manifest.commit).code, 0);
  assert.equal(candidate("d".repeat(64)).code, 1);
  assert.equal(candidate(manifest.commit, first, first).code, 1);
  assert.equal(candidate(manifest.commit, second, first).code, 1);
  assert.match(cross.out, /37 files of web/);
  assert.equal(run("compare", first, second).code, 1);
  put("second.json", serialize({ ...mac, commit: "d".repeat(64) }));
  assert.equal(run("compare", first, second, "web").code, 1);
  const absent = { ...entries };
  delete absent[offline];
  const extra = { "build/web/unexpected.js": hex("extra") };
  for (const [files, diagnostic] of [
    [absent, /Missing web file/],
    [{ ...entries, ...extra }, /Unexpected web file/],
    [{ ...absent, ...extra }, /Missing web file/],
    [{ ...entries, [offline]: "invalid" }, /Invalid web SHA-256/],
    [{}, /Missing web file/],
  ] as const) {
    put("second.json", serialize({ ...mac, files: { web: files } }));
    const invalid = run("compare", second, second, "web");
    assert.equal(invalid.code, 1);
    assert.equal(candidate(manifest.commit).code, 1);
    assert.match(invalid.err, diagnostic);
    assert.equal(run("compare", second, second).code, 1);
    assert.equal(run("compare", first, second, "web").code, 1);
  }
  const duplicate = serialize(mac).replace(
    `"${offline}":`,
    `"${offline}": "ignored", "${offline}":`,
  );
  put("second.json", duplicate);
  assert.match(run("compare", first, second, "web").err, /canonical/);

  // The same build written another way is still not the same file.
  const rewritten = run("compare", first, spaced);
  assert.equal(rewritten.code, 1);
  assert.match(rewritten.err, /not the same bytes/);
  for (const wrong of [[], ["compare", first], ["compare", first, second, "nothing"], ["write"]])
    assert.equal(run(...wrong).code, 2, wrong.join(" "));
  // A file that is missing or is no manifest is not a difference: the command names it.
  put("broken.json", "{");
  for (const unusable of ["absent.json", "broken.json"]) {
    const refused = run("compare", first, join(root, unusable));
    assert.equal(refused.code, 2, unusable);
    assert.match(refused.err, new RegExp(`^Cannot read the manifest .*${unusable}: `));
    assert.doesNotMatch(refused.err, /\n\s+at /, "no stack trace");
  }
  console.log("The manifest tool lists, writes and compares as specified.");
} finally {
  rmSync(root, { recursive: true, force: true });
}
