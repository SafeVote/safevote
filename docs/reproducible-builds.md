# Reproducible builds

A build is reproducible when anyone can build the published source and get the same bytes, file for file. A published file can then be checked against the source. This page says what SafeVote reproduces today, how to check it yourself, what the check does not prove and what work is still open.

## What is reproducible today

`make reproduce` builds one commit twice from nothing and compares the SHA-256 of every file that ships. From nothing means that no earlier build output is used. The tools must be installed, and npm fetches the packages that the lock files name. The two builds differ in what should not matter: the folder and its depth, the time zone, the locale and the file mode mask. If one file differs, the check fails and names it.

| Part | Files |
| --- | --- |
| `web` | Every file under `build/web`: the voter pages, the organizer page, the practice desk and the guided rehearsal. They contain the browser's recount. |
| `verifier` | The Lean verifier `.lake/build/bin/safevote` and the two static libraries that the host library is linked from. |
| `native` | The [host library](clients.md) `build/libsafevote.dylib` or `build/libsafevote.so`. On macOS also the Lean runtime library that the build puts beside it. |
| `desk` | Every file in `build/SafeVote Desk.app`. macOS only. |

On macOS 27 on Apple silicon all four parts pass: 45 files, the same bytes in both builds. The web files are also the same bytes under Node 24.24.0 and Node 26.12.1. On macOS the host library and the desk app name no folder of the machine that built them. The library looks for the Lean runtime in the folder it was loaded from, and the app carries both.

Nothing has been built twice on Linux yet, so this page claims nothing for Linux. [Open work](#open-work) says what is left.

## Check it yourself

Clone the repository, check out the commit and run three commands. [Developing SafeVote](development.md) lists the tools.

```sh
make doctor PINNED=1
make reproduce
node scripts/manifest.ts compare build/reproduce/manifest.json theirs.json
```

1. `make doctor PINNED=1` checks the tools and accepts only the Node version in [.node-version](../.node-version).
2. `make reproduce` builds `HEAD` twice and compares. It does not include changes that are not committed. It takes about a minute on a recent Mac and 1.5 GB of temporary space. Set `TMPDIR` to choose where. A pass ends with `Reproducible: both builds shipped the same bytes.` and leaves the manifest in `build/reproduce/manifest.json`. A failure lists each file with both hashes and keeps both folders.
3. The last command compares your manifest with one from someone else who built the same commit on the same platform: another examiner or the publisher. If the two files are the same bytes, you both hold the same build.

A manifest also names the tools. Two builds made with different tools differ in that line even when every file is the same. Name parts to compare the commit and those files only. This is also how to compare two platforms, where only the web files can be equal:

```sh
node scripts/manifest.ts compare mine.json theirs.json web
```

To check a source archive in place of a clone, unpack it twice and run `COMMIT=<id> scripts/reproduce.sh <folder> <folder>`. `make manifest` builds the current checkout once and writes `build/manifest.json`. It says so in the commit line when the checkout has uncommitted changes.

## The manifest

One JSON file, sorted and written the same way every time. Shortened here:

```json
{
  "format": "safevote-build-1",
  "commit": "…",
  "platform": "darwin-arm64",
  "tools": { "esbuild": "0.28.2", "lean": "Lean (version 4.36.0, …)", "node": "v24.24.0" },
  "files": {
    "web": { "build/web/remote/client.js": "4e3b54c3…" },
    "verifier": { ".lake/build/bin/safevote": "d22d7fbc…" }
  }
}
```

`tools` holds the version that each tool reports. `files` holds the SHA-256 of each file, by part.

## What a pass proves

- **It proves that the source builds to these bytes.** At that commit, on that platform and with those tools, the build gives the files in the manifest. Two people with the same manifest hold the same files.
- **It makes a substitution detectable.** A file that is not in the manifest of its commit was not built from that source, and anyone can find that out. It does not stop the substitution.
- **It does not prove what a server runs.** A service can send other files than the ones it published. To find out, someone has to fetch the files and compare them with the manifest. There is no command for that yet.
- **It does not prove that the tools are honest.** The compilers, Node and the npm packages are taken as they are, at pinned versions.

The recount does not depend on any of this. Anyone can build a verifier from the source and run it over the [public record](glossary.md).

## Integrity values in served pages

`make web` writes the SHA-256 of each script and stylesheet into the `integrity` attribute of its tag, on every page that a service sends. A browser refuses a file that does not match. `make integrity-browser-test` changes one byte and shows the refusal in Chromium, and in WebKit with `SV_ENGINE=webkit`. No source page carries a value.

Limits:

- The browser does not check the page itself. Whoever can change the page can change the values in it. The page is in the manifest.
- A page opened from disk carries no values. Chromium and WebKit refuse every file that has an integrity value when the page comes from disk, also when the value is right. So `build/web/remote/offline.html` is the voter page to open from disk, and the practice desk page carries none either. A copy on disk is checked against the manifest instead.
- Fonts are not covered by the browser's check. They are in the manifest.

## What is pinned

| Input | Pinned by | Where |
| --- | --- | --- |
| Node | Exact version | [.node-version](../.node-version). CI and `make doctor PINNED=1` read it, and the container image is the one for that version. Development works with a newer Node. |
| npm packages | Version and hash | The `package-lock.json` files. Every install is `npm ci` with install scripts disabled. |
| Lean | Version | [lean-toolchain](../lean-toolchain). elan fetches it over TLS. |
| CI runner image | Release | `ubuntu-26.04` in the workflows |
| CI actions | Commit | The workflows |
| Container base images and the Dockerfile frontend | Release and digest | [Dockerfile](../deploy/container/Dockerfile) and [compose.yaml](../deploy/container/compose.yaml) |

`make reproduce-test` fails when one of the pins on Node, a workflow or an image is loosened. It needs Node only.

[scripts/install-lean.sh](../scripts/install-lean.sh) installs elan and Lean from release files and checks each against the SHA-256 in [lean-toolchain.sha256](../lean-toolchain.sha256) before it is unpacked or run. It has run on macOS only. CI and the container image do not use it yet: they still fetch the elan install script over TLS and run it.

## Not yet reproducible

| What | Why |
| --- | --- |
| Anything on Linux | `make reproduce` has never run on Linux. |
| The Linux host library | Its run-path names the folder of the Lean toolchain on the build machine, and the C compiler of the system builds it. |
| The static libraries between two Macs | Lake compiles each Lean module for the macOS version of the build machine, and the two static libraries keep that version. The verifier and the host library linked from them do not: built from modules compiled for another version, both came out the same bytes. |
| The desk app between two Macs | The Swift compiler and the macOS SDK come with Xcode and are not pinned. The manifest names both versions. A release signed with a developer identity will differ in its signature. |
| The container image | Its Debian packages are not pinned and its layers carry build times. It has never been built twice and compared. |
| The iOS and Android apps | They are not part of the check. |
| A choice of compiler made in the environment | Both builds run in the environment of the shell that started them. `LEAN_CC` or `CC` changes both alike, so the check cannot see it. |
| File modes and times | The manifest holds content hashes only. |
| A published, signed manifest | No release publishes one yet, so today the comparison is between two builders. |

## Open work

This is the detail behind the entry for builds in the project's list of [open work](open-work.md). Each item says what is known and where to start. Nothing below is in CI: a change to a workflow should arrive in a pull request whose run shows it working.

| Work | What is known | Where to start | Size |
| --- | --- | --- | --- |
| Run `make reproduce` on Linux, then in CI | It passes on macOS. It has never run on Linux. On Linux the manifest lists the web files, the verifier and `build/libsafevote.so`. | Run it on a Linux machine with the tools of [Developing SafeVote](development.md). Then add a job with the setup steps of the `verify` job in [ci.yml](../.github/workflows/ci.yml) that runs `make reproduce` and keeps `build/reproduce` as an artifact. | Half a day |
| Compare the web bundles of Linux and macOS | The web files are the same bytes on macOS under two Node versions. esbuild and Tailwind run a different program on each platform, so equal output is expected and not yet measured. | Two CI jobs run `make web` and `node scripts/manifest.ts write web.json web`. One of them fetches the other's file and runs `node scripts/manifest.ts compare … web`. | Half a day |
| Install Lean in CI and in the image from checked files | `scripts/install-lean.sh` works on macOS: it installs, stops on a wrong hash and keeps a toolchain it installed before. The hashes of the Linux files are in `lean-toolchain.sha256`. The script has never run on Linux. | The step "Install Elan" in ci.yml and the `elan` stage of the Dockerfile, which also needs `zstd`. Add the pin file and the script to the cache key. | Half a day, with a CI run and one image build |
| A Linux host library that names no folder | On macOS the library finds the Lean runtime in its own folder and the build maps away every path. The Lean runtime for Linux needs only the C library. The compiler inside the Lean toolchain brings no C library headers. | The Linux branch of [scripts/build-native.sh](../scripts/build-native.sh): a run-path of `$ORIGIN`, a copy of `libleanshared.so` beside the library, and `-ffile-prefix-map`. Then list that copy in `scripts/manifest.ts`. | One day, on Linux |
| Show the browser's refusal in CI | `make integrity-browser-test` passes on macOS in Chromium and in WebKit. It has not run on Linux. | Two steps in the `verify` job, one with `SV_ENGINE=webkit`. | An hour |
| One macOS version in every compiled Lean module | Lake compiles for the macOS version of the build machine. Setting `MACOSX_DEPLOYMENT_TARGET` for the whole build is not the fix: two libraries that come with the Lean toolchain are built for macOS 15, and the linker then reports every object in them. | A compiler option for macOS only in the Lake configuration, which needs the Lean form of the lakefile. | Half a day |
| Publish a manifest with each release, and sign it | The manifest of `make reproduce` is the file to publish. Nothing signs it or publishes it. | A release job that runs `make reproduce` on the reference platform and attaches `build/reproduce/manifest.json`. | Two days |
| Check a running service against a manifest | The manifest has the hash of every page, script, stylesheet and font. No command fetches a site and compares. | A script beside `scripts/manifest.ts` that fetches each file under `build/web` from a service and compares. | Two days |
| A reproducible container image | The base images are pinned by digest. The Debian packages and the times in the layers are not. | A fixed package snapshot, `SOURCE_DATE_EPOCH`, then two builds compared in CI. | Several days |
