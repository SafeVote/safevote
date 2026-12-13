# Reproducible builds

A build is reproducible when anyone can build the published source and get the same bytes, file for file. A published file can then be checked against the source. This page explains what SafeVote compares, how to run the check and which results have been observed.

For a build with networking disabled, follow the [release kit guide](release-kit.md). The kit collects inputs ahead of time, verifies them against an external digest or signature and runs the same manifest comparison in two fresh directories. On macOS arm64, the two offline builds of `290b276` matched all 40 manifest files. Both ran on the same host. Independent builders and the host toolchain remain [open work](open-work.md#builds-and-releases).

## What the check covers

`make reproduce` builds the same commit in two clean directories and compares the SHA-256 of every file in the [manifest](../scripts/manifest.ts). Each build uses the installed tools and fetches the packages named by the lock files. The two builds run under different paths, time zones, locales and file mode masks. If any file differs, the check fails and names it.

| Part | Files |
| --- | --- |
| `web` | Every file under `build/web/`, `build/format2-voter/` and `build/organizer-review/` from `make web`. |
| `verifier` | Only the Format 2 command-line verifier `.lake/build/bin/safevote`. |
| `native` | The [host library](clients.md) `build/libsafevote.dylib` or `build/libsafevote.so`. Both platforms include the Lean runtime library beside it. |
| `desk` | Every file in `build/SafeVote Desk.app`, including its bundled copy of `build/wasm/draft.html`. macOS only. |

`make manifest` runs `make web` to build the [four Format 2 interfaces](development.md#pick-a-starting-point). The rehearsal and standalone receipt checker share `build/web/`. The voter and organizer review sites each have their own directory.

The [Format 2 Compose rehearsal](../deploy/container/README.md) uses the poll image and an isolated PostgreSQL 17 database. `make stack-test` exercises the two sites in Chromium. The manifest excludes container images and the temporary election files.

The [rebuild workflow](../.github/workflows/reproduce.yml) runs during [Full CI](development.md#continuous-integration) or on demand. It compares two clean Linux builds, then checks the full manifest against a separate Linux runner that rebuilds from a mirrored kit with networking disabled. A macOS job compares just the web files with Linux. All three jobs retain their manifests. Check the results for the exact commit before claiming a match.

## Current packaging

The [native build](../scripts/build-native.sh) links the C bridge with the object files for its Lean entry modules and their transitive `SafeVote` and `Hash.Sha256` imports and the shared Lean runtime. The [import reader](../scripts/check-format2-imports.lean) sorts the complete list of module names before linking. This keeps Lake’s archive member order out of the library. The manifest compares the finished host library and the runtime under `native`. Intermediate object files and static archives are outside the comparison.

### Linux native link order

At [`0f9d5294`](https://github.com/SafeVote/safevote/actions/runs/48795316911/job/150032539413), the two online builds matched, but the offline rebuild differed in `build/libsafevote.so` alone. All 37 web files also [matched across macOS and Linux](https://github.com/SafeVote/safevote/actions/runs/48795316911/job/150032539572).

After [sorting the imported SHA-256 objects](https://github.com/SafeVote/safevote/commit/91984c9fae085c927332b86fbfcfe19103e295c47b8287ee4a2e3241f7c1a9e6), the [Ubuntu 26.04 builds](https://github.com/SafeVote/safevote/actions/runs/48797940521/job/150027973210) and the [offline Ubuntu 24.04 rebuild](https://github.com/SafeVote/safevote/actions/runs/48797940521/job/150038436570) matched at `91984c9f`. Running `scripts/manifest.ts compare` on the downloaded Linux manifests confirmed byte-for-byte agreement on the tool versions and all 40 files (37 web files, the verifier, the host library and the Lean runtime). The SHA-256 of each manifest was `65a10168305f7404cdfd57fd6c092b2a7723063f95c98503f8213b5076543548`. The offline job also passed the relocated-library check and refused a changed page during activation. The two runners used the same project workflow.

### Browser target libraries

At `b99a5d2`, two clean Linux builds matched. The [Full CI comparison](https://github.com/SafeVote/safevote/actions/runs/48740241577/job/149837496450) found different web outputs on macOS and Linux. The raw Wasm hashes also differed. The two host SDKs shipped `libc++abi.a` with different build paths embedded by `__FILE__`. Replacing only `private_typeinfo.cpp.o` in the macOS archive reproduced the Linux hashes for both modules.

Both hosts now use the same [pinned WASI sysroot](../wasm/README.md#pinned-inputs-and-attribution) for target headers and libraries. Each still uses its own host compiler. Relinking the original macOS object files against this shared archive also reproduced both Linux hashes. On `13eb4d0`, [macOS arm64 and Linux x86-64](https://github.com/SafeVote/safevote/actions/runs/48745012985/job/149855243897) reproduced the same 37 web files, including both Wasm modules.

## Historical comparisons

The following runs used earlier sets of files. They do not establish a match for the current native link or manifest.

At [`d7785bb`](https://github.com/SafeVote/safevote/commit/d7785bbae3fad77ef0061a72fc9657988697da077cdb127ad28b4f405289479d), two independent builds on the same Apple silicon Mac matched all 42 files. That manifest included 33 web files, the native library and runtime, and four practice app files. Its three verifier entries were the executable and two static archives. Both used Node 24.24.0, Lean 4.36.0, Swift 6.4 and macOS SDK 27.0. This result covers that commit on that machine.

An earlier macOS 27 run on Apple silicon matched all 45 files across four parts. The web files also matched under Node 24.24.0 and Node 26.12.1. Those measurements predate the current practice app.

At commit `b101b80`, [two clean Linux builds](https://github.com/SafeVote/safevote/actions/runs/48491095799) matched. Comparing the Linux and macOS manifests for that commit with the `web` argument below found the same bytes in all 24 web files. After packaging the runtime beside the Linux host library, [two Linux builds at `2a78966`](https://github.com/SafeVote/safevote/actions/runs/48491853177) matched again, including both shared objects.

The [first automated comparison](https://github.com/SafeVote/safevote/actions/runs/48494029368) matched 29 Linux files across builds and 24 web files across platforms.

## Check it yourself

Clone the repository, check out the commit and run three commands. [Developing SafeVote](development.md) lists the tools.

```sh
make doctor PINNED=1
make reproduce
node scripts/manifest.ts compare build/reproduce/manifest.json theirs.json
```

1. `make doctor PINNED=1` checks the tools and accepts only the Node version in [.node-version](../.node-version).
2. `make reproduce` builds `HEAD` twice and compares. It does not include changes that are not committed. Set `TMPDIR` to choose where. A pass ends with `Reproducible: both builds shipped the same bytes.` and leaves the manifest in `build/reproduce/manifest.json`. A failure lists each file with both hashes and keeps both folders.
3. The last command compares your manifest with one from someone else who built the same commit on the same platform: another examiner or the publisher. If the two files are the same bytes, you both hold the same build.

A manifest also names the tools. Two builds made with different tools differ in that line even when every file is the same. Name parts to compare the commit and those files only. This is also how to compare two platforms, where only the web files can be equal:

```sh
node scripts/manifest.ts compare mine.json theirs.json web
```

Use the comparison tool from the revision you are checking. The current [inventory](../scripts/web-inventory.ts) lists all 37 web files, including the offline page and license notices. The voter site and rehearsal each ship `HACL-LICENSE` and `KaRaMeL-NOTICE` for the [browser modules](../wasm/README.md#pinned-inputs-and-attribution). Both manifest generation and comparison check that list. Two builders omitting the same file now fail the check. The [served-file checker](../scripts/check-served.ts) uses that same inventory for a mirror. A match covers the named files at the stated commit. Independent control of the builders and the origin of the manifests need separate evidence.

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
    "web": {
      "build/format2-voter/app.js": "…",
      "build/organizer-review/organizer.js": "…",
      "build/web/scripts/dev/app.js": "…"
    },
    "verifier": { ".lake/build/bin/safevote": "d22d7fbc…" }
  }
}
```

`tools` holds the version that each tool reports. `files` holds the SHA-256 of each file, by part.

## What a pass proves

- **It proves that the source builds to these bytes.** At that commit, on that platform and with those tools, the build gives the files in the manifest. Two people with the same manifest hold the same files.
- **It makes a substitution detectable for listed files.** A changed file will differ from its recorded hash. The manifest makes no claim about unlisted build products.
- **A service can send different files to different visitors.** [Check the files served to you](#check-a-running-service) against a manifest you trust.
- **It does not prove that the tools are honest.** The compilers, Node and the npm packages are taken as they are, at pinned versions.

The recount does not depend on any of this. Anyone can build a verifier from the source and run it over the [public record](glossary.md).

## Check a running service

Use a manifest from an independent build or a trusted release. Each profile requires the complete set of web paths in canonical manifest form, even when it fetches only one service’s files. Run the [checker](../scripts/check-served.ts) with the pinned Node version. Choose the profile for each Format 2 origin. Replace the example origins below with the ones the services actually use.

```sh
node scripts/check-served.ts build/manifest.json voter https://vote.example
node scripts/check-served.ts build/manifest.json organizer https://organize.example
node scripts/check-served.ts build/manifest.json rehearsal http://127.0.0.1:8080
node scripts/check-served.ts build/manifest.json mirror https://mirror.example
```

The `voter`, `organizer` and `rehearsal` profiles check the public routes of the Format 2 voter site, organizer review site and developer rehearsal respectively. The organizer check includes the `/register` alias.

For `mirror`, publish only the three web output directories, preserving their paths relative to `build/`. For example, `build/format2-voter/app.js` must be served at `/format2-voter/app.js`. The checker also requests files under `/organizer-review/` and `/web/`, including the standalone checker and license files. Keep other build outputs private.

Supply a bare HTTPS origin. HTTP is allowed only on loopback. Omit credentials, paths, query strings and the rehearsal's session fragment. The checker sends anonymous GETs to fixed paths, requests uncompressed bytes and refuses redirects. Each response has a 10 second deadline and a 16 MiB limit. Exit 0 means every SHA-256 matched at the time of the check, 1 reports a difference or failed request, and 2 means the command or canonical manifest was invalid. The check says nothing about backend code or which files other voters received.

Run `make served-test` to build the Format 2 web files, install the organizer dependencies and exercise the [service and mirror checks](../tests/test_served.ts) on loopback.

## Integrity values in served pages

`make web` writes the SHA-256 of each external script and stylesheet into the `integrity` attribute of its tag on served pages. A browser refuses a file that does not match. `make integrity-browser-test` exercises a one-byte change on the Format 2 voter, organizer and rehearsal pages in Chromium, and in WebKit with `SV_ENGINE=webkit`. It also opens the standalone receipt checker from disk and verifies that its page policy blocks altered inline scripts and styles. The build adds the integrity values.

Limits:

- The browser does not check the page itself. Whoever can change the page can change the values in it. Check the page bytes against the trusted manifest for that build.
- The standalone Format 2 receipt checker at `build/web/remote/offline.html` embeds its script, worker, public verifier, stylesheet and fonts. The browser checks the inline script and style against hashes in the page policy. Authenticate the complete file against a trusted manifest before opening it. The [offline practice ballot](../ui/README.md) is built separately by `make wasm-practice`. Its standalone page is outside the `web` manifest. The `desk` manifest covers the copy inside the macOS app.
- The script and stylesheet integrity attributes do not cover separate font files. The manifest includes every separate font file under the web output directories.

## What is pinned

| Input | Pinned by | Where |
| --- | --- | --- |
| Node | Exact version | [.node-version](../.node-version). CI and `make doctor PINNED=1` read it, and the container image is the one for that version. Development works with a newer Node. |
| npm packages | Version and hash | The `package-lock.json` files. Every install is `npm ci` with install scripts disabled. |
| Lean | Version | [lean-toolchain](../lean-toolchain). CI and container builds also pin release hashes. |
| WASI compiler and target libraries | Archive SHA-256 | [Host SDK and shared sysroot](../wasm/build.py). Set `WASI_SYSROOT_ARCHIVE` to the compressed target archive for a local build or [kit collection](release-kit.md#browser-arithmetic). |
| CI runner image | Release | `ubuntu-26.04`, `ubuntu-24.04` and `macos-26` |
| CI actions | Commit, Git tree and archive SHA-256 | [Reviewed workflow pins](../scripts/kit_actions.json) and [offline recovery](release-kit.md#restore-github-actions-offline) |
| Poll base images, PostgreSQL 17 and the Dockerfile frontend | Release and digest | [Dockerfile](../deploy/container/Dockerfile) and [compose.yaml](../deploy/container/compose.yaml) |

`make reproduce-test` fails when one of the pins on Node, a workflow or an image is loosened. It needs Node only.

[scripts/install-lean.sh](../scripts/install-lean.sh) installs elan and Lean from release files and checks each against the SHA-256 in [lean-toolchain.sha256](../lean-toolchain.sha256) before it is unpacked or run. The main workflow, Wasm checks and container build use it. Restoring the toolchain relies on cache integrity and the recorded archive digest. The installer does not rehash extracted files. The Quint model checker manages its own dependencies.

## Moving the host library

The Linux bridge compiles against system C headers, including `pthread.h`. The default link uses the compiler, linker, startup objects and glibc link inputs in the [pinned Lean distribution](https://github.com/leanprover/lean4/blob/611c117bfaf7b7ae1cfcf246ce6fba31e8f509e9/script/prepare-llvm-linux.sh#L42-L82). An explicit `CC` selects the caller’s toolchain for both steps. The host still provides its C headers and runtime.

The [offline comparison at `b99a5d2`](https://github.com/SafeVote/safevote/actions/runs/48740241577/job/149837496441) differed only in `libsafevote.so`. Both clean builds ran on Ubuntu image `20261207.23.1`. The offline build ran on `20261129.15.1` and matched the library from a [previous build on that image](https://github.com/SafeVote/safevote/actions/runs/48739204369). The manifests identify the changed file. They lack the ELF sections needed to attribute that difference to a particular input. A local cross-link of the C bridge, 169 Lean modules and nine hash modules for Linux x86-64 produced identical bytes under two installation paths.

On `13eb4d0`, [two clean Linux builds](https://github.com/SafeVote/safevote/actions/runs/48745012985/job/149846392163) and a [separate offline kit replay](https://github.com/SafeVote/safevote/actions/runs/48745012985/job/149855243736) produced identical manifests for all 40 files. Both jobs used Ubuntu 26.04 image `20261129.15.1`. The workflow now builds twice on Ubuntu 26.04 and once from the mirrored kit on Ubuntu 24.04. On the offline runner it also loads the relocated library and checks a signed record. Compare `offline-linux-manifest` with `linux-manifests` from the same run to identify any differences.

The [cross-release run at `c3aeb363`](https://github.com/SafeVote/safevote/actions/runs/48791870015) matched all 37 web files across Linux and macOS. The relocated native pair passed on Ubuntu 24.04. Of the 40 files in the two Linux manifests, only `build/libsafevote.so` differed. Its SHA-256 began with `0dbe39196aa9` on Ubuntu 26.04 and `4b54e8c64dcd` on 24.04. The failed comparison stopped the activation rehearsal.

The [focused comparison](https://github.com/SafeVote/safevote/actions/runs/48796587846) reproduced both exact library hashes with online builds. The bridge, 182 SafeVote object hashes and runtime matched. Only `libsafevote_Hash.a` differed among the recorded inputs. The link commands agreed after removing temporary paths. In the dynamic string tables the SHA-256 Lengths and Bridge symbols came before Hex on one host and after it on the other. The native build now passes the nine imported SHA-256 objects to the linker in sorted module order, alongside the SafeVote objects.

[Repeating the native comparison at `91984c9f`](https://github.com/SafeVote/safevote/actions/runs/48797935891) matched all 193 ordered input hashes on Ubuntu 26.04 and 24.04. These cover the bridge, 182 SafeVote objects, nine SHA-256 objects and the Lean runtime. Both relocated pairs passed the signed-record check. Downloading both artifacts and running `cmp` confirmed identical libraries with SHA-256 `9e7326555d1f4e8a66dcb65452d6b7b48e674b80f292c272733d56fd58bc2a44`.

Run [Compare Linux native links](../.github/workflows/native-link.yml) on demand to isolate such a difference. Each runner keeps the C bridge object, the ordered input hashes, the compiler driver's link command, the ELF section and version tables and the library for seven days. The workflow also builds the optional private HACL* library, checks its call paths and loads the relocated candidate from Python. It compares the two candidate files separately. The input report describes the default link. Compare `inputs.txt` first. If those match, inspect the link command and sections. This diagnostic uses two online builders. The [full workflow](../.github/workflows/reproduce.yml) checks the default host library in the offline kit. The optional private HACL* library sits outside that manifest.

At [`0342f332`](https://github.com/SafeVote/safevote/actions/runs/48799092148), the Ubuntu 24.04 and 26.04 builders both passed the Linux call checks and the signed Python session against the relocated private library. Independent comparison of the downloaded artifacts matched all 193 inputs to the default link, the default library above and both copies of the private library. The private library’s SHA-256 was `eb49c591c2fde371965327fea88480b89acdb7ba4ac62743e11ae4332b14ca7e`.

The [repeat at `5f69b06f`](https://github.com/SafeVote/safevote/actions/runs/48806063493) included the [Swift and Kotlin cleanup checks](clients.md#inspect-the-swift-and-kotlin-bridges) on both Ubuntu releases. Both builders compared the library and Lean runtime hashes before and after testing. The workflow matched the link inputs and both SafeVote libraries across hosts.

| Library | SHA-256 on each host |
| --- | --- |
| Default | `66281cc6e028455aa4e5639d2c2069b1258a6e9478879df67096a575a89eb130` |
| Private HACL* | `8e9efc44ed732a7964cbfb2360eab72e6e1e3e352c295e2260e7c059f72408f1` |

All three jobs passed at `a5c070fa` on GitHub runner 2.338.2. [Two Ubuntu 26.04 x64 builds](https://github.com/SafeVote/safevote/actions/runs/48788319787/job/149994391149) (image 20261129.15.1) produced byte-identical manifests for 40 files (37 web, one verifier, two native). The downloaded [macOS 26 arm64 manifest](https://github.com/SafeVote/safevote/actions/runs/48788319787/job/150003842874) (image 20261207.0551.1) matched the Linux commit and all 37 web paths and hashes. The [offline Linux rebuild](https://github.com/SafeVote/safevote/actions/runs/48788319787/job/150003843194) matched the full manifest byte for byte. Its activation rehearsal checked 40 installed files and rejected a single added newline in `build/web/remote/offline.html`.

The library uses `$ORIGIN` to find `libleanshared.so`. The [relocation test](../tests/test_core.py) moves the pair into a fresh directory and verifies a Format 2 ballot disposition through the Python binding without loader search paths. On macOS and Linux, `dladdr` checks that the relocated host library supplies the verifier entry point and the relocated Lean runtime supplies both `lean_nat_powmod` and `__gmpz_powm`. On Linux the test also checks the new process’s memory map. Ship both files in a directory protected against modification.

## Not yet reproducible

| What | Why |
| --- | --- |
| Other platforms | A pass covers only the runner and commit identified by the manifest. |
| Intermediate Lean objects and archives across Macs | Lake can record the build machine’s macOS version in these files. They are outside the manifest. Compare the final verifier, host library and runtime on each target platform. |
| The macOS practice app across machines | The Swift compiler and the macOS SDK come with Xcode and are not pinned. The manifest names both versions. A release signed with a developer identity will differ in its signature. |
| The [Format 2 poll image](../deploy/container/README.md) | The [separate image comparison](../deploy/container/README.md#compare-clean-image-builds) fixes layer timestamps for two clean exports. The [first matching pair](https://github.com/SafeVote/safevote/actions/runs/48759026385/job/149893855142) predates the [Debian snapshot pins](../deploy/container/README.md#debian-build-packages). The [second pair](https://github.com/SafeVote/safevote/actions/runs/48763824097/job/149910320157) matched with those pins. Both comparisons used two builders on one host. Repeat on independently administered hosts. |
| The iOS and Android apps | Both are outside `make reproduce`. A [separate Android comparison](../ui/README.md#compare-two-unsigned-android-builds) checks two unsigned APKs. |
| A choice of compiler made in the environment | Both builds run in the environment of the shell that started them. `LEAN_CC` or `CC` changes both alike, so the check cannot see it. |
| File modes and times | The manifest holds content hashes only. |
| A published, signed manifest | No release publishes one yet, so today the comparison is between two builders. |

## Open work

This is the detail behind the entry for builds in the project's list of [open work](open-work.md). Each item says what is known and where to start. CI exercises browser refusal of altered served files in Chromium and WebKit.

| Work | What is known | Where to start | Size |
| --- | --- | --- | --- |
| Check the Linux build | The workflow retains the matching manifest or both differing manifests. No private keys or executables are uploaded. | Check the [reproduction runs](https://github.com/SafeVote/safevote/actions/workflows/reproduce.yml). Repeat the macOS and Linux web comparison on the exact release candidate. | One run |
| One macOS version in every compiled Lean module | Lake compiles for the macOS version of the build machine. Setting `MACOSX_DEPLOYMENT_TARGET` for the whole build is not the fix: two libraries that come with the Lean toolchain are built for macOS 15, and the linker then reports every object in them. | A compiler option for macOS only in the Lake configuration, which needs the Lean form of the lakefile. | Half a day |
| Publish a manifest with each release, and sign it | The manifest of `make reproduce` is the file to publish. We can already [compare signed builder results](release-kit.md#compare-signed-results-from-two-builders). There is no automated release signature or publication yet. | A release job that runs `make reproduce` on the reference platform and attaches `build/reproduce/manifest.json`. | Two days |
| A reproducible container image | The base images, comparison builder and Dockerfile frontend are pinned by digest. | Retain the snapshot packages offline and repeat the image comparison on independent hosts. | Several days |
