# Build SafeVote from an offline release kit

Use [the kit tool](../scripts/release-kit.py) to collect the inputs for one Git commit on a connected machine. An examiner can then verify those inputs and rebuild SafeVote on a disconnected machine. A match establishes which files the two builds produced. It does not certify an election, authorize publication or establish that the inputs are trustworthy.

## Prepare the machines

Use the same operating system and processor architecture for collection and verification. The tool has pins for Linux and macOS on x86-64 and ARM64. It checks the host against the inventory. Make a separate kit for each target.

Run every command from the root of an **independently trusted checkout** containing the reviewed kit scripts. Keep that checkout separate from the incoming kit. The examples use Python's isolated mode and disable bytecode writes.

- Both machines need Python 3.9 or later and Git. Collection also uses curl and HTTPS access to the upstream repositories and package registries.
- The builder needs a shell, Make, Python 3, Git, standard system utilities and native development headers. Kits can [build tar and gzip from source](#bootstrap-tar-and-gzip) with the host C toolchain. Other kits use the host tar with gzip support. On macOS it also needs the selected Apple SDK, Swift compiler and code signing tools. The builder uses the kit’s Node, npm, Lean and Lake directly. It needs no installed Elan toolchain or zstd command.
- The optional Veil check compiles the cvc5 C++17 interface. By default it uses a system Clang with libc++ headers. On macOS select the developer tools and SDK. On Linux install Clang, the libc++ development headers and `unzip`. The retained-header option below also supplies the compiler for this step on macOS arm64.
- Signature approval requires OpenSSH `ssh-keygen` with `-Y sign` and `-Y verify`. Builder attestations also use `-Y check-novalidate` and `-O print-pubkey`. Digest verification alone needs no signing key.
- Allow space for compressed inputs, unpacked compilers, two Git source snapshots and build outputs. A comparison keeps two complete working trees. Use private, writable storage that permits running the extracted tools.

## Collect and review the inputs

Follow the [change review procedure](change-management.md) to identify the intended candidate. Start with that commit checked out and a clean working tree. Staged changes, modified files and untracked files can prevent collection. Choose a new directory outside the checkout.

```sh
KIT="$HOME/safevote-kit"
git rev-parse HEAD
python3 -IB scripts/release-kit.py create "$KIT"
```

The last command prints the **SHA-256 of the exact bytes of `inventory.json`** on standard output. Progress goes to standard error. Record the 64 lowercase hexadecimal characters, the full commit ID and the target platform in an independently controlled record.

The inventory names the platform and commit, lists directories and hashes the files under them. Review the intended commit and the pins and provenance of its build inputs before approving the digest. Verification hashes the raw Git commit and reconstructs its source tree from the archived paths, file modes, bytes and symbolic link targets. This checks the correspondence between the archive and the commit ID. The reviewer still needs to establish who authorized that commit.

| Kit directory | Contents |
| --- | --- |
| `source/` | The commit ID, raw commit object in `commit.raw` and `source.tar` made directly from tracked blobs |
| `ci-actions/` | Pinned upstream archives and the [workflow dependency index](#restore-github-actions-offline) |
| `browsers/` (optional) | [Chromium headless shell and WebKit](#restore-the-browser-test-engines) for the test host, with their Playwright revisions and archive digests |
| `archive-tools/` (optional) | Two GNU source archives and their detached signatures for building gzip and tar |
| `toolchain/` | Host Node and Lean releases, the Elan bootstrap archive for Veil and their pinned SHA-256 sums |
| `npm/` | An inventory of all seven npm lockfiles, Veil workspace pins and registry tarballs checked against their SHA-512 values |
| `veil/` (optional) | One self-contained Git pack for each of the 12 Veil dependencies and their reviewed origins and commits |
| `veil-downloads/` (with Veil) | Host cvc5 and Zipperposition archives and the Zipperposition notice |
| `veil-cvc5-sdk/` (optional, private macOS arm64 kit) | Pinned SDK headers for compiling the lean-cvc5 interface |
| `widgets/` (with Veil) | The Veil and ProofWidgets npm inventories and 436 distinct tarballs |
| `android-host/` (optional, macOS arm64 or Linux x86-64) | Pinned Temurin JDK 17, its detached signature and the two Google Android SDK archives |
| `android/` | Pinned Gradle 8.10.2 distribution and the exact local Maven repository, including plugin and dependency metadata |
| `wasm/` | Lean and Lean VIR Git packs, archives for the host WASI SDK, shared WASI sysroot and HACL* source, and an inventory of the pins |

For collection from existing downloads, `SAFEVOTE_KIT_DOWNLOADS` selects a directory containing the Node, Lean, Elan and Gradle archives under their original names. Set `SAFEVOTE_KIT_ANDROID_MAVEN` to a complete [Android dependency directory](../ui/README.md) to collect it locally. Otherwise the collector fetches each file by its pinned digest. `LEAN4_SRC` and `LEAN_VIR_SRC` select clean Git checkouts at the pinned revisions. `WASI_SDK_ARCHIVE` names the compressed SDK file. The collector checks the npm cache for each tarball and fetches missing entries. Treat `create` as a networked operation.

### Restore GitHub Actions offline

The [collector](../scripts/kit_actions.py) reads the workflows from the archived source. The six external calls use five repositories because the cache restore and save steps share a tree. Local reusable workflows stay in the signed source. The kit retains every upstream file, including the prebuilt JavaScript that the runner would load.

To reuse earlier downloads, set `SAFEVOTE_KIT_ACTIONS` to a directory of `<repository>-<revision>.tar.gz` files before `create`. For example, the checkout archive is `checkout-3d3c42e5aac5ba805825da76410c181273ba90b1.tar.gz`. A missing or mismatched local file stops collection. With the variable unset, the collector requests each archive from GitHub by commit. Keep a copy of the approved compressed bytes in the mirror.

To check an existing kit with its own copy of Node, use a new output directory outside the kit.

```sh
python3 -IB tests/replay_kit_actions.py "$KIT" --digest "$DIGEST" --output "$PWD/build/restored-actions"
```

The [replay](../tests/replay_kit_actions.py) uses the same network restrictions as the offline builder. It checks the inventory and source commit, then restores each action into `actions/<repository>/<revision>/`. Node checks the syntax of each distinct entry point without executing it. The [Linux reproduction job](../.github/workflows/reproduce.yml) runs this check against its mirror. The runner image, runner-supplied runtime, hosted services and inputs fetched by actions during an online job remain separate dependencies.

#### Reviewing an action update

1. Check the upstream release, signer, full commit ID and license before changing the workflow. Compare the intended Git tree with the archive, including executable bits. Obtain the raw signed commit with `git cat-file commit <revision>` in a trusted upstream checkout. Keep the exact bytes, including the final newline.
2. Change the workflow revision and the [reviewed pins](../scripts/kit_actions.json) together. The pin records the signed commit as a UTF-8 JSON string, its revision, the tree ID and the archive SHA-256. Offline checks reconstruct the Git object IDs and verify the signed bytes by identity. An independent review must establish trust in the signing key.
3. Run `make check` for the [workflow reference check](../tests/test_kit_action_workflows.py) and `make kit-test` for the offline controls. The reader accepts the repository’s current block syntax, local reusable workflows and Node 24 actions. Review a new workflow form, action runtime or subdirectory before adding support.
4. Collect a new kit and compare `ci-actions/index.json` with the earlier approved copy. It binds each workflow reference to the source URL, archive, tree, package version, license, package metadata, lockfile and the scripts invoked by the runner. Replay the mirror before approval. Use the matching historical checkout to inspect a kit made before these inputs were required.

#### macOS arm64 rehearsal

At `01378fba`, the collector created a 906-file default kit with networking disabled. The inventory SHA-256 was `97bc45c334ddfbcd0eec1d15393f90607027b4affe55d25eb96ef2e640be261c`. The [action index](measurements/ci-actions-01378fba.json) matched an independent online collection byte for byte. Its SHA-256 was `fd85f9048d539dd8c91786499d49afb8da792b172da3d43becb2e45d718510b9`.

The original and mirror each restored 594 files, including 23 executable files. The trees matched independent Git checkouts of [cache 6.1.0](https://github.com/actions/cache/releases/tag/v6.1.0), [checkout 7.0.1](https://github.com/actions/checkout/releases/tag/v7.0.1), [download-artifact 8.0.2](https://github.com/actions/download-artifact/releases/tag/v8.0.2), [setup-node 7.2.0](https://github.com/actions/setup-node/releases/tag/v7.2.0) and [upload-artifact 7.0.2](https://github.com/actions/upload-artifact/releases/tag/v7.0.2). GitHub reported valid commit signatures for all five. Node 24.24.0 parsed all seven distinct entry points in both restores. Both copies were on one machine under local control.

| Change to a disposable copy | Result |
| --- | --- |
| Remove the checkout archive | Missing input, no output tree |
| Replace checkout with the cache archive | SHA-256 mismatch before extraction |
| Remove the setup-node post step from the index | Dependency index mismatch before publication |
| Flip the executable bit on the restored checkout script | Git tree mismatch on recheck |

Two fresh offline builds from that mirror produced the same 44-file manifest. Both copies had SHA-256 `d5b1e5a9383dae0ab2f6c98d0abf00998a583f7c24ff3dcd950a8faa6892dedf`. Each run checked the original and replacement receipts.

### Restore the browser test engines

To check a rebuilt release, collect the same pair of browser engines that the [Wasm tests](../wasm/test-open-browser.ts) use. The browser profile adds two compressed archives and an index to the kit. The release files that voters receive stay the same.

| Host for this profile | Playwright platform | Engines |
| --- | --- | --- |
| macOS 26 or 27 on Apple silicon | `mac26-arm64` | Chromium headless shell 1255 and WebKit 2388 |
| Ubuntu 24.04 on x86-64 | `ubuntu24.04-x64` | Chromium headless shell 1255 and WebKit 2388 |

Set `SAFEVOTE_KIT_BROWSERS=download` for online collection. For disconnected collection set it to the directory containing the two original ZIPs named in the [platform pins](../scripts/kit_browser_pins.json). Supply all other kit inputs as usual. Leave it unset for a build without the browser tests.

```sh
SAFEVOTE_KIT_BROWSERS=download python3 -IB scripts/release-kit.py create "$KIT"
```

Compare the printed digest against the reviewed inventory. Keep the approved digest separately in `DIGEST`. For the following commands choose new output directories on a host with the required system libraries.

```sh
python3 -IB scripts/release-kit.py build "$KIT" --digest "$DIGEST" --output "$PWD/build/offline"
python3 -IB tests/replay_kit_browsers.py "$KIT" --digest "$DIGEST" \
  --build "$PWD/build/offline/source" --output "$PWD/build/restored-browsers"
```

The [collector](../scripts/kit_browsers.py) checks the selected platform against the trusted checkout and the candidate’s archived pins. It reads [the engine revisions](../scripts/kit_browser_metadata.py) directly from the retained Playwright package after checking its SHA-512 against the test lockfile. The inventory covers each ZIP and `browsers/index.json`. Verify this link again when upgrading Playwright. Review both platforms' download URLs, versions, SHA-256 digests, launchers and license terms together.

The [offline replay](../tests/replay_kit_browsers.py) checks the kit, source commit, rebuilt page and embedded Wasm against the rebuild manifest. Use the output of the checked build or a separately authenticated manifest. The input inventory alone cannot authenticate the outputs. The replay restores Node, installs the locked test packages offline and [compares both browser trees](../scripts/kit_browser_zip.py) with their archives before and after use. It checks names, file contents, normalized permissions and link targets. A new home directory and explicit executable paths keep local browser installations out of the test.

In each engine the [page test](../tests/replay_kit_browsers.ts) opens the rebuilt standalone receipt checker from disk. It checks the tracker and counted status of receipt 2. Then it substitutes the same false definition pin in both the receipt and the form. The two inputs still match each other. Lean checks the signed record and must return `row.body-digest`.

The [Linux reproduction job](../.github/workflows/reproduce.yml) installs native browser libraries before isolation and runs the replay from the mirror inside a fresh network namespace. The host OS, libraries, fonts and runner image remain external inputs. The ZIPs stay in private build storage. Chromium includes its license bundle. The Linux WebKit archive has no named license file. Record redistribution rights and source availability under [KIT-04](open-work.md#kit-04) before sharing a kit.

#### Browser recovery on Ubuntu

At `78f86c45`, the [Ubuntu 24.04 x86-64 job](https://github.com/SafeVote/safevote/actions/runs/49078649331/job/150973645415) rebuilt the checker from a mirror in an isolated network namespace. Chromium 159.0.8154.6 and WebKit 27.2 both counted revision 2 and refused the substituted election pin with `row.body-digest`. The offline and ordinary build manifests matched byte for byte across 40 files. The installation check refused a changed page.

The runner installed the native browser libraries online before isolation. [KIT-03](open-work.md#kit-03) still requires offline restoration of those libraries and the other host inputs by digest.

#### Browser recovery on Apple silicon

On macOS 27.2.1, revision `ecd30931` collected 909 files with networking disabled. The inventory SHA-256 was `fcd38c1a1b18e8ac62809ff2f5801f651ae34ef4dc62c5817ad2ddfbfa383c66`. The [engine index](measurements/browser-engines-ecd30931.json) matched the mirror byte for byte. Its SHA-256 was `9cb3a16a55e8f74382ff18182080b8b71ef0403d034cc56336698349b06f1262`.

From a disposable copy, removing WebKit, supplying Chromium under WebKit’s name and replacing the index each stopped recovery before installation. Removing execute permission from the restored WebKit launcher failed the subsequent tree check.

The archive check on this Mac restored 16 Chromium files and 6,903 WebKit files with 40 internal WebKit links. A separate extraction of the Ubuntu archives restored 287 Chromium files and 34 WebKit files with 15 links. The [integration tests](../tests/test_kit_browsers.py) repeat the recovery checks with small archives. The [replay controls](../tests/test_kit_browser_replay.py) also change the page and Wasm separately and together.

The first rebuilt page at `ecd30931` passed native verification. Two macOS Chromium runs timed out before submitting the form while Playwright waited for a stable pointer target. The [keyboard test](../tests/replay_kit_browsers.ts) presses Enter on the same button. All expected tracker, worker, refusal and network checks stay in place.

At `50da1c6b`, a new collection, mirror, clean build and replay completed with networking disabled. The browser index was unchanged. Chromium 159.0.8154.6 and WebKit 27.2 both counted the second receipt, returned `row.body-digest` for the false pin and passed the installed tree comparison after exit. The two builds of the receipt page at `ecd30931` and `50da1c6b` had identical HTML and Wasm digests.

| Input or output at `50da1c6b` | SHA-256 |
| --- | --- |
| Mirrored kit inventory | `cb222063a25fb958e5e6907e01bafb2aad1e99d26f5e3c694b59a925a683c190` |
| 44-file release manifest | `7b01ff23133a0340f0ddf9a380fd131eeffeda4b9c19fde9784aab1c632be0ea` |
| Standalone checker | `db004a94c258e06a209250beb4f17b8e08b449cca7652a373659048c903de02b` |
| Lean verifier Wasm | `74d4144895b9750b46ee148a02e252355af6f98b3bf645c708973257651cc668` |

### Browser arithmetic

For local collection, set `WASI_SYSROOT_ARCHIVE` to the compressed [wasi-sysroot-33.0+m.tar.gz](../wasm/README.md#pinned-inputs-and-attribution). This archive supplies the same target headers and libraries on every host. Keep the separate host SDK archive for the compiler. The kit checks both SHA-256 pins and supplies the verified sysroot archive to the offline build.

Set `HACL` to the original compressed HACL* source archive. Otherwise the [Wasm collector](../scripts/kit_wasm.py) downloads the pinned revision. It checks the SHA-256 from the archived [browser build script](../wasm/build.py) and stores the exact bytes as `wasm/hacl-<revision>.tar.gz`. Keep the archive compressed.

Offline verification and preparation repeat the digest check. The builder sets `HACL` to the verified kit file for both browser modules. The release manifest requires `HACL-LICENSE` and `KaRaMeL-NOTICE` in both web distributions.

### npm package identities

During collection and offline verification, the [npm collector](../scripts/kit_npm.py) checks the SHA-512 digest of each archive, then reads the package names and versions directly from its manifests. It checks each installation in the seven lockfiles, including bundled packages. An alias must match the original published package name. A missing, duplicate or conflicting manifest stops the build.

The `roots` and `packages[].dependencies` entries in `npm/inventory.json` trace each project's direct dependencies and each installed package's runtime, optional and peer dependencies. Each link records the requested range or alias and the target installation path in the same tree. An optional peer absent from the lock has a null target. The offline verifier reconstructs the links and checks each package’s effective declarations and declared license against its pinned tarball. A missing required target or a lock that omits a published dependency stops verification. npm checks version compatibility during installation. Use the original trusted tools for older kits without these links.

This graph covers the seven SafeVote npm trees. The optional Veil widget locks, host tools and output-to-input links need separate review. A package's license declaration alone does not establish redistribution rights or upstream authorization.

The collector allows 64 MiB of uncompressed tar data, 8,192 entries per archive and 1 MiB per required manifest. The [tests](../tests/test_kit_npm.py) include valid archive digests paired with incorrect package identities. Reviewers still need to establish who published the code and approve the pinned inputs.

### Bootstrap tar and gzip

Set `SAFEVOTE_KIT_ARCHIVE_SOURCES` before collection to include GNU gzip 1.15 and GNU tar 1.35. An ordinary `build` or `reproduce` with this profile builds both executables from source before extracting Node, Lean and the WASI SDK. The first two source archives are opened with the host Python standard library and zlib. The upstream builds also use the host C compiler, linker, SDK, shell, Make and standard utilities.

On the collector, download the two source archives and their detached signatures to the same directory. Each archive contains its upstream license. The [reviewed source pins](../scripts/kit_archive_tools.sha256) bind all four files. The [tar release announcement](https://lists.gnu.org/archive/html/info-gnu/2023-07/msg00005.html) and [gzip release announcement](https://www.mail-archive.com/info-gnu%40gnu.org/msg03570.html) publish the archive checksums.

```sh
export SAFEVOTE_KIT_ARCHIVE_SOURCES="$PWD/build/archive-sources"
mkdir -p "$SAFEVOTE_KIT_ARCHIVE_SOURCES"
while read -r digest url; do
  curl --fail --location --proto '=https' --proto-redir '=https' \
    --output "$SAFEVOTE_KIT_ARCHIVE_SOURCES/${url##*/}" "$url" || exit 1
done < scripts/kit_archive_tools.sha256
python3 -IB scripts/release-kit.py create "$KIT"
```

The collector, verifier and builder each check the SHA-256 pins. A change to a source archive or signature fails before configure runs. For an independent signature check use the GNU maintainers’ OpenPGP keys. The kit replay checks the exact retained signature bytes against the pin.

To exercise just the archive bootstrap on macOS, run the [focused replay](../tests/replay_kit_archive_tools.py) against the approved inventory. This command denies network access and execution of the host archive tools. The replay builds both upstream sources, restores the actual pinned Node and Lean distributions with their new executables and runs both restored runtimes.

```sh
/usr/bin/sandbox-exec -p '(version 1)(allow default)(deny network*)(deny process-exec (literal "/usr/bin/tar") (literal "/usr/bin/bsdtar") (literal "/usr/bin/gzip") (literal "/usr/bin/gunzip"))' \
  python3 -IB tests/replay_kit_archive_tools.py "$KIT" --digest "$DIGEST"
```

On Ubuntu, the [archive regression](../.github/scripts/linux-archive-replay.sh) creates private network and mount namespaces, masks the installed archive executables and drops privileges before running the same replay. Run it against a transferred kit with `sh .github/scripts/linux-archive-replay.sh "$KIT" "$DIGEST"`. The [reproducibility workflow](../.github/workflows/reproduce.yml) also prepares a small test kit containing just the four GNU inputs and the pinned host runtime archives. For a focused hosted run, dispatch it with `gh workflow run reproduce.yml -f archive_only=true`. The job reports the source revision, inventory digest, rebuilt executable hashes and restored runtime versions.

At revision `e975d20c`, the macOS arm64 replay restored GNU gzip 1.15 and GNU tar 1.35, then ran Node 24.24.0 and Lean 4.36.0. The kit inventory SHA-256 was `fda63c5762baa0717dd317d9c3799c79c0ab6c839ab06d82715d2272cf72212c`. A second kit on the same machine, built in a directory containing spaces, produced the same two archive executables.

| Built executable | SHA-256 |
| --- | --- |
| GNU gzip 1.15 | `95608e29108fcd17b2c1a1ae7066ef79b8797d6207230d436ff7254e8296382a` |
| GNU tar 1.35 | `9b4091e88784781156446fca687e09514d4462ac64ba94c574e2a08d417cf78c` |

Two fresh kits on that revision passed the normal offline `release-kit.py build`, one with the archive-tool profile and one without it. Both verified the two receipts and produced the same 44-file release manifest with SHA-256 `237c852f408b34f9ff6f0d4f8f6a3c787a4c7317e1ee2d8c143769d86be1884f`.

On Ubuntu 24.04.5 arm64 with GCC 13.3.0, revision `c949e263` restored Node 24.24.0 and Lean 4.36.0 from kit inventory `69737f99e3224b3448527bd3cc4170a76453685e2fae1ef2c3cd62ea5836018f`. Two runs in separate temporary directories produced identical executables. The gzip build includes the system signal header before compiling its main source file. This avoids a name collision between gzip 1.15 and the Linux arm64 signal context. [GNU bug 81904](https://bugs.gnu.org/81904).

| Ubuntu arm64 executable | SHA-256 |
| --- | --- |
| GNU gzip 1.15 | `5ae66bf13717c1f82aaa5dabe3b3022042f1116056a5a3a2be4b557d62735976` |
| GNU tar 1.35 | `ba0d4fd9142e8792a7373502bd358f998fae263a2b7eba5de851467cf8bcb55b` |

The [hosted Ubuntu x86-64 replay](https://github.com/SafeVote/safevote/actions/runs/48886362553/job/150341129220) at `4bcd7066` on image `ubuntu-24.04` version `20261129.29.1` restored Node 24.24.0 and Lean 4.36.0. This single run used inventory `b7a8b4fd2f65fee056c7523cabf139a8037264274360b5f0daee9ae42d4dfd8c`.

| Ubuntu x86-64 executable | SHA-256 |
| --- | --- |
| GNU gzip 1.15 | `8c863162eb2adaf79af7323cdf7e9b67a2b8241a31dc31d9e89736b57437d393` |
| GNU tar 1.35 | `642ea371c9eca4819bf01ec59cd9e85fd46c45bedcbbfe913d1da4ecc697c42c` |

### Veil bootstrap

[Quint 0.35.0](../specs/package.json) uses Elan 4.2.4 to install the Lean toolchain for its optional Veil checker. For a local collection, choose the host archive from the [Elan pins](../scripts/kit_elan.sha256), for example `elan-aarch64-apple-darwin.tar.gz` on Apple silicon. The [collector](../scripts/kit_toolchain.py) checks its SHA-256 during collection, offline verification and build preparation. A missing or changed archive stops preparation before extraction.

In `npm/inventory.json`, the `veil` entry lists the separate Lean 4.35.0 toolchain and all 12 Git dependencies by name, repository and exact commit. The [npm collector](../scripts/kit_npm.py) reads the three files Quint uses to identify the workspace from the locked tarball under `dist/src/lean/`. It checks the SHA-256 of `lean-toolchain`, `lakefile.lean` and `lake-manifest.json` and compares the toolchain and each resolved revision against the [reviewed workspace pins](../scripts/kit_veil.json). Collection, offline verification and cache preparation all repeat the comparison without running Quint. For kits made before the `veil` entry was added, use trusted tools from the original revision. Editing a retained inventory changes its approved digest.

Keep the Elan 4.2.4 download separate from the archive used by [the Lean installer](../scripts/install-lean.sh). Their filenames match even when the versions differ. The core build uses Lean 4.36.0 directly. Only the optional Veil profile extracts the Elan installer. When changing Quint, review those three files along with the installer version, target names and digests in `dist/src/veil.js` and `dist/src/download.js`. Update the pins and the [bootstrap](../tests/test_kit_toolchain.py) and [workspace](../tests/test_kit_npm.py) tests.

### Include the Veil workspace

To retain the source checkouts too, set `SAFEVOTE_KIT_VEIL_PACKAGES` **before** `create`. Point it at the absolute path to the trusted local Lake packages directory for this Quint version. For example, the current [workspace pins](../scripts/kit_veil.json) select this directory with Quint’s default settings.

```sh
export SAFEVOTE_KIT_VEIL_PACKAGES="$HOME/.quint/veil/workspace-1f711585ad60c8a2/.lake/packages"
python3 -IB scripts/release-kit.py create "$KIT"
```

Use a fresh kit directory. The [collector](../scripts/kit_veil.py) requires all 12 clean checkouts at the pinned revisions and never fetches missing repositories. Each pack includes one commit and its tracked tree. The original Git configuration, history and ignored build products stay behind. Without the variable, collection skips the packs.

For a kit with `veil/`, offline verification reconstructs every checkout and checks the Git objects. Each build restores a fresh `veil/` beside `source/` with the reviewed HTTPS origins, the three workspace files and the Quint Lean library from the verified npm archive. The builder needs no original package cache. Keep the approved inventory digest to detect removal of the optional directory.

On macOS arm64, an operator with authorized access to Xcode 27.2 (27B52) can also retain the macOS 27.2 SDK headers (SDK build 26B118) before running `create`:

```sh
export SAFEVOTE_KIT_CVC5_SDK="$(xcrun --sdk macosx --show-sdk-path)"
```

The collector packages `SDKSettings.json` and regular files from `usr/include`, including libc++ and in-tree header aliases. It checks the [reviewed archive digest](../scripts/kit_cvc5_sdk.sha256). Keep this private component in the operator’s authorized kit and follow the Apple SDK license for any copying or transfer. A mismatched SDK stops collection. For this profile, the Veil runner invokes Clang from the pinned Lean 4.35.0 archive, disables default include paths, and targets macOS 14 using the retained headers. It compiles the Lean binding against the separately pinned cvc5 1.3.2 static release. The upstream solver library itself is supplied in that ZIP.

To exercise just this path from a kit with the header archive, run the following in a network-isolated environment. It restores fresh tools and sources, builds the upstream `ffi.o` target, checks the compiler’s dependency list for unexpected host paths, runs the upstream test library, and prints the object digest. The host supplies Python and Git. This check uses the archive tools supplied by the selected kit profile.

```sh
/usr/bin/sandbox-exec -p '(version 1)(allow default)(deny network*)' \
  python3 -IB tests/replay_kit_cvc5.py "$KIT" --digest "$DIGEST"
```

Two clean macOS arm64 runs on one host, in different directories with the network disabled, built the same `ffi.o` (SHA-256 `36d6488b4b036409ef11f7ad74d8f0fc12511fc190c23907402ce36966e05a36`) and compiled the upstream solver tests. The compiler reported 846 input paths, including 812 from the restored SDK. This covers compilation of the binding on this host. Linux headers and upstream solver source reproduction remain separate.

The optional profile installs [Lean 4.35.0](../scripts/kit_veil_lean.sha256) in `toolchain/veil-lean` and keeps `toolchain/lean` on the SafeVote version. If you set `SAFEVOTE_KIT_DOWNLOADS`, include that second compiler archive and the two [native downloads](../scripts/kit_veil_downloads.sha256) for your host. Lake uses a [local adapter](../scripts/kit_veil_downloads.py) that accepts just the two pinned requests and verifies the saved bytes. Both Zipperposition archives contain x86-64 executables. Extracting the archive on ARM does not establish that the solver runs there. Review the [redistribution notes](../third_party/README.md) before sharing a kit.

The [widget collector](../scripts/kit_widgets.py) reads both npm lockfiles from the pinned Git trees. It checks package identities and integrity, then seeds the isolated offline cache. Preserve the tracked Lake traces for the lockfiles. Collection and offline verification check all 436 distinct archives, including optional platform packages. Three pinned Rollup archives repeat a member with a redundant path component. Both copies must agree byte for byte. One pinned OpenBSD binary has its own size allowance. These exceptions apply only to the exact reviewed archives.

With this profile, `--checks` also [builds the Veil library](../scripts/kit_veil_run.py) and runs `node specs/check.ts verify clock-retention step`. Quint writes its own completion marker after Lake succeeds. The runner checks the marker against the restored library before compiling the checker. Expect six invariants over 25 states. This exercises a single model. Choose `--models` for the [full verification suite](../specs/README.md#how-to-run).

<a id="assemble-android-from-the-kit-on-apple-silicon"></a>

### Assemble Android from the kit

Point `SAFEVOTE_KIT_ANDROID_HOST` at a directory containing the four files named in the pins for [macOS arm64](../scripts/kit_android_host.sha256) or [Linux x86-64](../scripts/kit_android_host_linux.sha256) before collecting a new kit. It retains the Temurin 17.0.21.1+2 archive and detached signature, Android API 35 platform revision 2 and build-tools 35.0.0. The collector, verifier and offline builder check their SHA-256 values. The original Gradle ZIP and Maven repository come from the kit’s ordinary Android inputs.

```sh
export SAFEVOTE_KIT_ANDROID_HOST="$PWD/build/android-host-inputs"
mkdir -p "$SAFEVOTE_KIT_ANDROID_HOST"
case "$(uname -sm)" in
  "Darwin arm64") pins=scripts/kit_android_host.sha256 ;;
  "Linux x86_64") pins=scripts/kit_android_host_linux.sha256 ;;
  *) exit 1 ;;
esac
while read -r digest url; do
  curl --fail --location --proto '=https' --proto-redir '=https' \
    --output "$SAFEVOTE_KIT_ANDROID_HOST/${url##*/}" "$url" || exit 1
done < "$pins"
python3 -IB scripts/release-kit.py create "$KIT"
```

After reviewing and transferring the kit, run `release-kit.py build` or `reproduce` as below. Core compilation uses its ordinary network-denied worker. Each Android assembly gets a clean home, Gradle cache, SDK and JDK. The [packaging worker](../scripts/kit_android_host.py) permits loopback sockets for Gradle and denies other network traffic. It verifies the Gradle distribution against the retained ZIP, builds the unsigned release with lint and inspects its embedded ballot page. A two-build rehearsal compares the complete unsigned APKs in `first/source/ui/kotlin/build/outputs/apk/release/` and `second/deeper/source/ui/kotlin/build/outputs/apk/release/`. The profile uses the host operating system, Python, Make and unzip. It uses the shared [archive bootstrap](#bootstrap-tar-and-gzip) when selected and the host tar otherwise. Keep the retained SDK archives and their license records under the organization’s distribution controls.

The Linux x86-64 rehearsal runs the normal kit build twice from the same inventory in different directories. Each pass uses an empty Gradle home and a private network namespace with only loopback. The job compares the complete unsigned APKs and manifests and retains their SHA-256 digests. Dispatch it with `gh workflow run reproduce.yml -f android_only=true`. On an Ubuntu host with restricted user namespaces, use `bash .github/scripts/linux-android-kit.sh "$KIT" "$DIGEST" "$RESULTS"` with a new results directory. The script uses sudo only to create the namespace and drop privileges. [Reproducibility workflow](../.github/workflows/reproduce.yml).

During hosted collection, the Temurin signature must match Adoptium’s published fingerprint, `3B04D753C9050D9A5D343F39843C48A565F8F04B`. The Google SDK pins bind the full ZIP bytes to the reviewed revision. Google publishes their sizes and SHA-1 in its SDK index. [Adoptium signature verification](https://adoptium.net/installation/gpg-verification), [Google SDK index](https://dl.google.com/android/repository/repository2-3.xml).

The [macOS arm64 rehearsal](measurements/android-kit-fe94aa8f.json) used one collected kit and two clean output directories. Each build compiled the native verifier and both Wasm modules from source. Each then ran all 46 Gradle release tasks, including lint, with a fresh SDK, JDK and cache. The 44-file core and web manifests matched. The two unsigned APKs matched byte for byte at 4,152,015 bytes and SHA-256 `699a5a4a412650ab6aa0dcaae1c0986570c3de3fbd8eae6d63b21e0495d518bd`. Both contained the regenerated ballot page. Signing and installation on a device have separate checks.

On Ubuntu 24.04 x86-64, two clean builds of revision `6680cef1` each executed all 46 Gradle release tasks and checked the regenerated ballot page inside the APK. Both runs used the same retained kit, separate output paths and empty JDK, SDK and Gradle directories. The comparison covered the complete 15-entry unsigned APK and the native and web release manifest. The runner image was `ubuntu24/20261129.29`. This rehearsal covers assembly on one host. Device testing, signing and restoration of the underlying runner image have separate checks. [Linux Android run and comparison artifact](https://github.com/SafeVote/safevote/actions/runs/48887722157).

| Linux x86-64 comparison | SHA-256 |
| --- | --- |
| Input kit inventory | `8fa25792ca4d758245d51faafd6cf72110cc3f167e8b50d50a3c466e362526ea` |
| Unsigned APK, both builds | `1e66bb6623345953f8e2fbea7fc538d4ca178c4043e364869ffa247b4a8271c3` |
| Native and web manifest, both builds | `5beca9738709b486ac7e414f18cd47f91fadcfac31ffbc4c76fffe2e2138777a` |

### Android inputs

The [Android collector](../scripts/kit_android.py) reads [Gradle](../ui/kotlin/gradle.sha256) and [Maven](../ui/kotlin/maven.sha256) pins from the archived commit. Each build checks the original files and stages an independent copy of the Maven directory at `source/build/android-maven`. A missing, substituted or extra file stops verification. The Gradle ZIP remains in the kit. For APK assembly, [compare the installed distribution with that ZIP](../ui/README.md#check-gradle-against-the-retained-zip) before running it. To inspect an older kit, use the trusted tools for its original revision.

During collection, verification and staging, the kit checks each Maven project file (POM) against its pinned repository path. Its group, artifact name and version must match. The group and version may come from the parent declaration in that same file. Each JAR and Gradle module needs a matching POM, including JARs with a variant suffix such as `-gradle85`. The [tests](../tests/test_kit_android.py) include incorrect identities paired with matching checksums.

The checker accepts POMs up to 1 MiB and rejects document type declarations. It never follows links in the XML or fetches parent projects. These checks cover the retained metadata and file names. They do not authenticate the publisher, inspect classes inside a JAR or resolve the complete dependency graph.

The [optional Android native link](native-arithmetic.md#link-the-android-probe-with-the-ndk) uses an externally supplied NDK. With `CC_ANDROID` set as in the link instructions, capture its inventory outside the installation.

```sh
python3 -IB scripts/android_ndk.py inventory > ndk.json
shasum -a 256 ndk.json
python3 -IB scripts/android_ndk.py verify "$APPROVED_NDK_SHA256"
```

Compare against a digest approved independently for that host. The [inventory](../scripts/android_ndk.py) covers package properties, the selected LLVM prebuilt tree, links, executability and the sysroot. The Android workflow checks the inventory before and after a requested native link. Set the repository variable `SAFEVOTE_ANDROID_NDK_SHA256` to require a reviewed Linux digest before running the toolchain. Without it, the comparison can only detect changes during the build. Store the reviewed inventory separately. The release kit still needs a retained copy of the NDK and an offline native build.

The core and web manifest has its own comparison. Android packaging uses the [Android kit profile](#assemble-android-from-the-kit) or the [standalone Android workflow](../.github/workflows/android.yml) with its host [JDK](../ui/README.md#check-the-android-jdk-inputs) and [SDK](../ui/README.md#check-the-android-sdk-inputs). Keep those installations and their license records under separate control. The debug signature and device behavior are outside the manifest comparison.

## Transfer and verify

Copy the whole kit without changing its names, bytes or directory structure. Avoid adding transfer logs or hidden metadata files. Verification rejects extra files and symbolic links in the kit directory. Keep signatures and policy files outside it. Use a private, read-only copy on the builder where possible. Prevent concurrent changes to the kit and the trusted scripts. Keep the reviewer's private key on the signing machine.

Choose an approval method before accepting the transferred files. On each machine, set `KIT` to its local copy. In these examples, `$HOME/approvals` is an existing directory outside the kit.

### Independently retained digest

Read the digest from the trusted record, delivered separately from the kit. A checksum supplied only by the same transfer cannot authenticate that transfer.

```sh
KIT="$HOME/safevote-kit"
DIGEST=$(cat "$HOME/approvals/inventory.sha256")
python3 -IB scripts/release-kit.py verify "$KIT" --digest "$DIGEST"
```

The digest file should contain only the lowercase digest and an optional final newline. Compare the printed commit ID with the one the reviewer approved.

### Named signer

On the reviewer's machine, use the reviewed digest and an explicit private key file. The tool verifies the kit before signing the inventory and refuses to overwrite an existing signature. It does not use an SSH agent.

```sh
python3 -IB scripts/release-kit.py approve "$KIT" --digest "$DIGEST" \
  --key "$HOME/.ssh/release-review" \
  --signature "$HOME/approvals/inventory.sig"
```

Transfer the detached signature. Provision an OpenSSH allowed-signers file independently on the builder. For example, replace the placeholder below with the approved public key's base64 field.

```text
reviewer@example.org namespaces="safevote-release-kit-v1" ssh-ed25519 PUBLIC_KEY_BASE64
```

```sh
python3 -IB scripts/release-kit.py verify "$KIT" \
  --signature "$HOME/approvals/inventory.sig" \
  --allowed-signers "$HOME/approvals/allowed_signers" \
  --identity reviewer@example.org
```

Use the same three signature options on `mirror`, `build` or `reproduce` in place of `--digest`. Supply both the digest and all three signature options to require both checks. Verify the printed commit against the intended one even when the signature is valid.

## Retain a mirror and rehearse recovery

Have a second custodian retain a complete copy on separately managed storage. Confirm that the intended volume is mounted and writable before copying. Replace `/mnt/release-vault` below with its existing mount point. Choose a new destination outside the original kit. Use direct paths without symbolic links.

```sh
MIRROR="/mnt/release-vault/$DIGEST"
python3 -IB scripts/release-kit.py mirror "$KIT" \
  --output "$MIRROR" --digest "$DIGEST"
```

`mirror` checks the source inventory against the approved digest, copies the files and directories into a staging area on the destination filesystem, then checks the copy before publishing it. The destination filesystem must support an atomic rename that refuses to replace an existing directory. On success, compare the printed commit with the review record. The directory name is a convenience for lookup. Keep the approved digest or signer policy independently available even if the original machine is lost.

To rehearse recovery, disconnect the original storage. On a matching machine, use the trusted checkout and the custodian's copy alone. Read the approved digest again from the separate record.

```sh
DIGEST=$(cat "$HOME/approvals/inventory.sha256")
KIT="/mnt/release-vault/$DIGEST"
python3 -IB scripts/release-kit.py verify "$KIT" --digest "$DIGEST"
```

Check the printed commit ID against the review record. The build commands below now use the mirror directly. No access to the original checkout, download cache or collection machine is needed. A successful copy checks the bytes at that point in time. The custodian controls access, retention and future recovery tests.

## Verify a retained collection

On 11 December 2026, a local macOS arm64 collection of `3a5da748`
included both compilers, all 12 Veil source packs, 464 primary npm
archives, 436 widget archives, the two solver downloads, 421 Maven
inputs and Gradle. Its 1,354 payload files and outer inventory occupied
3,100,768,594 bytes. Collection from local inputs took 51 seconds with
networking disabled. Verification in a second empty home with networking
and access to the original caches blocked took 37 seconds.

With networking disabled, the `53fad7f` builder then ran `build --checks`
on that retained input. It produced a manifest of 44 files, verified the
rehearsal, ran Lean replay and the scenario suite, and built all 1,290
Veil jobs from scratch. The final clock check covered six invariants in
25 states. This was one macOS arm64 build. The full `--models` run and
independent builder comparison are separate checks.

The [CLI regression](../tests/test_kit_veil_cli.py)
also removes or replaces individual inputs and recomputes the outer
inventory. The internal dependency checks reject all four altered kits
before compiler extraction.

## Build and compare offline

Disconnect the builder before handling incoming files. The standalone `verify`, `approve` and `mirror` commands run without a network sandbox. The `build` and `reproduce` commands run the build worker with network restrictions and repeat the input checks. Each output path must be new and outside the kit.

```sh
python3 -IB scripts/release-kit.py build "$KIT" \
  --digest "$DIGEST" --output "$HOME/safevote-once"

python3 -IB scripts/release-kit.py reproduce "$KIT" \
  --digest "$DIGEST" --output "$HOME/safevote-twice" --checks
```

Each build runs `make manifest verify`. The native verifier checks the [public rehearsal record](../examples/sv2/rehearsal/), both saved receipts and the expected tally. The manifest covers the Format 2 web files, the `safevote` executable, the native library and Lean runtime, plus the practice desk app on macOS.

The worker verifies the toolchain archives against the pins, then unpacks Node with the host’s tar. The [streaming decoder](../scripts/kit-zstd.ts) runs under that exact Node release. It uses Node’s built-in zstd support to feed the core and optional Veil Lean archives to tar. Both the decoder and extractor must succeed. The separate [online Lean installer](../scripts/install-lean.sh) still needs a host zstd command.

Before Make runs, the worker hashes `libleanshared` and reads the first version line from Clang in the freshly unpacked, verified Lean toolchain. The manifest must match both values, and the shipped runtime must match the manifest byte for byte. This checks the runtime copy and reported compiler version. It cannot establish which compiler ran each build command. Attestation review alone does not run a compiler or repeat this check.

The worker also snapshots the unpacked WASI SDK and the Lean and Lean VIR source trees under `wasm/` as soon as it prepares them. Before accepting the manifest, it checks the same paths, file SHA-256 values, executable bits and symbolic link targets again. Added files, even those Git ignores, stop the build. Only the two checkouts’ `.git/` directories are excluded. This check compares the working files within each build. The approved kit inventory still covers the original archives and Git packs.

A network-isolated macOS arm64 trial on 11 December 2026 used the
[worker change](https://github.com/SafeVote/safevote/commit/7f7c5cadc263c79746e21edf2aee040317f94461b6fa67a89c1092483f838af2)
with [retained source](https://github.com/SafeVote/safevote/commit/3a5da74833c979ee712f15d019306c85af996572c1a997a3e68985bcdac14f4e).
All 36,290 extracted entries stayed unchanged, including 33,968 regular
files. Both Wasm modules compiled. The worker verified both receipts and
the count, then accepted a 44-file manifest with SHA-256
`7f977cf3d97b118a6b1236aebbf456d9a8b33c46ddff151dda56c79ab25190c1`.
This trial covered one build of that retained source. Independent
reproduction requires a second builder.

After Make finishes, the worker compares every tracked path in the build’s `source/` directory with the approved Git archive. A missing file, changed bytes, a changed Git executable bit, a different symbolic link target or a directory replaced by a link stops the build. Generated files can coexist with the tracked inputs. Keep the build directory private and stop other processes from editing it during the checks.

`--checks` adds `make proofs spec` to a single build or **only the first build** of a comparison. This adds the Lean import and axiom checks, kernel replay, and Quint type checks, tests and bounded simulations. Kits with the [optional Veil inputs](#include-the-veil-workspace) add the clock-retention check. To include all the Veil groups, use the following command with a fresh output path.

```sh
python3 -IB scripts/release-kit.py build "$KIT" \
  --digest "$DIGEST" --output "$HOME/safevote-models" --models
```

`--models` includes `--checks`, replays the exported Lean proofs with
[Nanoda](independent-kernel.md), then uses the unfiltered [model driver](../specs/check.ts)
in place of the single clock check. It runs each bounded instance, checks
the expected counterexamples and verifies the general witness proof. A kit
missing the Veil profile stops before compiler extraction. A failed check
stops the build before the final inventory comparison. A partial output
directory can contain a manifest from an earlier step. Require a successful
exit before using any result.

On 11 December 2026 a network-isolated macOS arm64 build of `3a5da748`
completed `--models`. The kit inventory SHA-256 was
`c5cea325bae61a8bee07d86a557b40694e0274b9c8fa367496d3d9a17aa8bd14`.
Nanoda replayed 3,167 theorem roots and their dependencies. Veil checked
129 bounded instances, found all 134 expected observations and verified
the general witness proof. The largest instance visited 2,598,416 states.
The 44-file manifest matched the two earlier builds of that commit.
These counts describe that kit. Newer commits have added models and proofs.

With `reproduce --models`, only the first build runs these checks. Both
builds still produce and compare the release artifacts. Run model-based
integration tests, browser and database suites and the rest of `make check`
separately.

The [third CI group](../.github/workflows/models.yml) also regenerates
[the TLA+ witness module](../specs/tla/witness.tla) and compares it with
the checked-in export. That comparison is separate from Veil verification.
It uses Java and an Apalache process over loopback. The kit currently
retains neither runtime. Keep the offline worker’s network isolation in
place when running `--models`.

| Command | Manifest paths relative to its output directory |
| --- | --- |
| `build` | `source/build/manifest.json` |
| `reproduce` | `first/source/build/manifest.json` and `second/deeper/source/build/manifest.json`. A successful comparison also copies the first to `manifest.json`. |

Artifact paths in a manifest are relative to that build's `source/`. The two runs vary directory depth, time zone, locale and file creation mask. Each gets a fresh home, toolchain, Git object stores and npm cache. The [comparison](reproducible-builds.md) requires identical manifest bytes, including the commit, platform, recorded tool versions, file names and SHA-256 values. It excludes intermediate objects, caches and test logs. Preserve both trees on failure and investigate the first error or differing file before starting again in a new directory.

To compare a separately obtained manifest for the same target with a single build, use the Node executable from the verified kit build.

```sh
"$HOME/safevote-once/toolchain/node/bin/node" scripts/manifest.ts compare \
  "$HOME/approvals/reference-manifest.json" \
  "$HOME/safevote-once/source/build/manifest.json"
```

### Check the private desktop library offline

Add `--private-hacl` to `build` or `reproduce` to test the [64-bit HACL* desktop candidate](shared-core.md#try-the-private-arithmetic-in-the-desktop-library). Use Linux x86-64 with GNU binutils or macOS arm64 with the Apple developer tools. The archived source must include the candidate builder and the checks for that platform.

```sh
python3 -IB scripts/release-kit.py reproduce "$KIT" \
  --digest "$DIGEST" --output "$HOME/safevote-private-check" --private-hacl
```

The isolated worker reuses the [retained HACL* archive](#browser-arithmetic) and creates `source/build/native-hacl/` in each build. It checks the linked arithmetic calls, runs a [signed Python ballot session with the relocated pair](../tests/test_native_selection.py) and verifies that the ordinary manifest and its files stayed unchanged. The private library must differ from the default. Its Lean runtime and two notices must match the corresponding release files.

Each selected build writes `source/build/private-manifest.json` beside the ordinary manifest. This separate `safevote-private-hacl-1` report binds the source commit and platform to the SHA-256 of the kit inventory, the ordinary manifest and each file under `build/native-hacl/`. Its exact file list covers the SafeVote library, the Lean runtime, `HACL-LICENSE` and `KaRaMeL-NOTICE`. The worker prints the report’s SHA-256. Keep the report, files and build log together.

With `reproduce`, the worker reopens both private directories and both sets of manifests after the second build. It checks each against the values retained from its own build, requires byte-identical reports and writes the matching `private-manifest.json` and `manifest.json` at the output root. Without `--private-hacl` it produces only the ordinary manifest. **Release attestations exclude the candidate.** A local match establishes neither independent reproduction nor suitability for real keys.

On Ubuntu 24.04 the [offline build at `1e2a8c22`](https://github.com/SafeVote/safevote/actions/runs/48804484877/job/150062240883) checked routing and exercised the relocated private library. Its ordinary manifest matched the online builds byte for byte across all 40 files. The private library hash in the log was `8178e92191471092d29442c0434f6b116b9bb2904aa1a9b4a6c326289322dcd6`. The [macOS and Linux web comparison](https://github.com/SafeVote/safevote/actions/runs/48804484877/job/150062240723) also passed. The private library was outside the uploaded manifest. An independent builder still needs to compare that candidate.

Two isolated builds on one macOS arm64 host reproduced the 44-file release manifest and all four private files from `584c8b8f`. Both passed the routing checks and the relocated Python ballot session. This trial used the external worker later committed in [`c64ca792`](https://github.com/SafeVote/safevote/commit/c64ca792) and a locally reconstructed test inventory. It tested the build procedure. Independent builders still need to repeat it on the proposed release.

| File | SHA-256 |
| --- | --- |
| Test inventory | `79cbe869d05ea3ae5b5f798493745aa742ffba8a4346e6c79f5e98334b2397c0` |
| Ordinary manifest | `d97d8a183e7d96b3c4ca6f39f21a3a99734f9506772c3865aa655d30bee43c3d` |
| Private library | `f993c42fb38cd1f750dc2e0791143445cf1edbec3f936e0b71cf662ca8a657ef` |

A macOS arm64 rehearsal used the external worker with source `2b8ff045` and a fresh test inventory built from that source and the earlier kit’s verified non-source inputs. Two network-isolated builds on the same host matched all 44 ordinary files and the [four private digests](measurements/private-hacl-2b8ff045.json). Both passed routing and relocated ballot checks. The final worker rechecked both sets of files and the companion manifest, SHA-256 `065179fe6897621c34e6c5263b34087a05cf5c28d40785234e5c8fdb23d69e8f`. Independent reproduction remains open.

To exercise this check on Linux, open [Reproducible Linux and web builds](../.github/workflows/reproduce.yml) in GitHub Actions, choose **Run workflow** and enable **Also check the private HACL* desktop library in the offline Linux build**. Only the Ubuntu 24.04 job adds `--private-hacl` to its single build from the isolated mirror. Its log records the library and runtime SHA-256 values and the signed session result. The ordinary manifest comparison and activation rehearsal stay the same. The workflow does not upload the candidate or compare two private builds. Scheduled and manual **Full CI** runs leave this option off.

### Rehearse the activation check

After comparing the Linux builds, [CI](../.github/workflows/reproduce.yml) uses the reference manifest to select files from the offline build. It copies them to a temporary directory, checks [two reviews and a signed installation observation](change-management.md#recheck-the-accepted-installation-before-activation), then changes the copied offline page. The same accepted observation must now fail the activation check with a file digest mismatch.

To repeat this test, run it from the checkout that produced the kit, with the candidate at `HEAD` and its parent available. Use the approved kit digest, the source directory from the successful offline build and the reference manifest for that same commit and platform.

```sh
REHEARSAL_KIT="$KIT" REHEARSAL_DIGEST="$DIGEST" \
REHEARSAL_SOURCE="$HOME/safevote-once/source" \
REHEARSAL_MANIFEST="$HOME/approvals/reference-manifest.json" \
  python3 -IB tests/test_kit_change.py ChangeTests.rehearse_activation
```

The [test](../tests/test_kit_change.py) uses a local clone, a temporary tag, synthetic election pins and configuration, and three disposable keys on one host. It starts no service and grants no deployment approval. Real reviews require separately controlled keys and independently retained evidence.

To exercise the [combined release check](change-management.md#match-the-installation-to-both-builders), set `REHEARSAL_SECOND_SOURCE` to the `source` directory from a second build and run the same command with `ChangeTests.rehearse_release`. It verifies both sets of artifacts, signs their manifests with two additional temporary keys, checks the installation and repeats the changed-page test. It then removes the temporary installation and [audits the earlier release evidence](change-management.md#audit-an-earlier-release-after-replacement) against the original report digest.

On macOS arm64, two separate local builds of `3a5da748` produced the same 44-file manifest (`7f977cf3d97b118a6b1236aebbf456d9a8b33c46ddff151dda56c79ab25190c1`). The combined rehearsal accepted those files and refused the changed page. Both output trees came from one machine. The signatures cover the manifest and inventory. They carry no assertion about completion of the model suite.

## Compare signed results from two builders

For both web bundles, the manifest checker compares each released font and its notice against the actual file in the independently restored source. It checks the organizer’s short CSS aliases as well as the original names in the voter demonstration. The comparison runs before signing and again when reviewing the manifest offline. [Font origins and upstream notices](../third_party/README.md#fonts-shipped-with-the-web-applications)

Each builder’s v3 attestation binds the native `.lake/build/bin/safevote` SHA-256 to the kit’s source and host Lean toolchain archives. It records the SHA-256 of each linked project module, including vendored SHA-256 sources, and the build and manifest recipes. The pinned Lean archive supplies Lean, Lake, the C compiler and runtime. The signer checks Lake’s linker response file in the original built source tree against the [reviewed module list](../scripts/kit_verifier_modules.txt). Run `make verifier-inventory` to compare the modules linked into the CLI with that list. `make test` runs this check too. For a deliberate import change, inspect the diff, trace each added or removed module to the change and commit the reviewed list with it. The comparison runs locally before any builder signs a release.

```sh
lake build safevote
python3 -IB scripts/kit_verifier.py . | diff -u scripts/kit_verifier_modules.txt -
```

For the browser release, the manifest’s `reactors` field identifies the exact public verifier and private draft module. Each successful link records its ordered arguments. Temporary object names are replaced by their compiler input paths, relative to the project, Lean, VIR or HACL* source. The kit verifier checks the distinct arithmetic providers, source files and host compiler, WASI SDK, sysroot and upstream archive identities. Before signing, it checks both standalone module hashes, the saved link records and which module bytes appear in each shipped application, including the macOS desk page when present. The signed graph includes the SHA-256 of each normalized link and each carrier asset.

The election authority and reviewer approve a particular release manifest digest. Even two matching builder signatures for a substituted module fail against that approved digest. Historical digest-only manifests remain readable. They need fresh build evidence for a new election release. The link records describe build inputs and observed embedded bytes. They do not authenticate the builders' machines or establish upstream signature and license decisions.

Both the offline builder comparison and the election release check reconstruct these edges from the approved kit and release manifest. An older builder statement lacks the required edges. Use the trusted tools for that revision to examine historical evidence. Digest-only development checks continue to use the ordinary manifest. This graph covers the verifier’s project module inputs. The host SDK, system linker inputs, other release artifacts and evidence of independent builder operation require separate review.

The reviewer's signature approves the input inventory. A builder's attestation identifies the kit and the exact output manifest that builder signed. Arrange for two operators to control separate machines and separate plain Ed25519 keys. The attestation tool accepts no SSH certificates. Give each the same approved digest and a verified copy of the kit for the same target. Each operator needs a trusted copy of the [attestation tool](../scripts/kit_attest.py).

On each builder, set `DIGEST` and `KIT` as in the recovery example. Both evidence commands require the separately retained digest, even if the kit also has a reviewer’s signature. Use `NAME=north` on the first and `NAME=south` on the second. Run a fresh build on each machine and retain the outputs until signing is complete. The example assumes each operator has their own key at the local path `$HOME/.ssh/build-signing`.

```sh
NAME=north
OUT="$HOME/build-$NAME"
python3 -IB scripts/release-kit.py build "$KIT" --digest "$DIGEST" --output "$OUT" &&
python3 -IB scripts/kit_attest.py attest "$KIT" "$OUT/source/build/manifest.json" \
  --digest "$DIGEST" --identity "$NAME@example.org" \
  --key "$HOME/.ssh/build-signing" --output "$HOME/$NAME.json"
```

Run `attest` only after the build succeeds. Keep the extracted source in place. Before signing, the tool repeats the tracked input check and verifies the built files against the manifest. If either check fails, preserve the failed tree for investigation and rebuild in a fresh directory. Choose a new evidence file outside both the kit and the built source tree. Use the manifest inside the build tree, where the artifacts are available. For a local double build, `first/source/build/manifest.json` is one such path. The top-level copy of `manifest.json` alone is insufficient.

Send only the resulting `north.json` and `south.json` evidence files to the examiner. Keep the signing keys private. On the examiner's machine, provision two OpenSSH allowed-signers files through a trusted channel. For example, put the first line below in `$HOME/approvals/north` and the second in `$HOME/approvals/south`, substituting each authorized public key.

```text
north@example.org namespaces="safevote-build-attestation-v1" ssh-ed25519 NORTH_PUBLIC_KEY_BASE64
south@example.org namespaces="safevote-build-attestation-v1" ssh-ed25519 SOUTH_PUBLIC_KEY_BASE64
```

With the evidence files in `$HOME`, use the examiner's verified mirror and independently retained kit digest.

```sh
python3 -IB scripts/kit_attest.py compare "$KIT" "$HOME/north.json" "$HOME/south.json" \
  --digest "$DIGEST" \
  --first-identity north@example.org --first-allowed-signers "$HOME/approvals/north" \
  --second-identity south@example.org --second-allowed-signers "$HOME/approvals/south"
```

The tool verifies both signatures under the examiner’s policies. It requires distinct identities and signing keys, the same approved kit and byte-for-byte identical manifests. Success prints the **manifest SHA-256**. Keep it separate from the inventory digest used as `--digest`. The examiner can compare the two files without either output tree or another compiler run. Two valid signatures on matching manifests cannot establish who controlled the machines, whether they ran separate builds or whether they ran `--checks`. Retain operational records for those claims.

## Network controls and remaining trust

On Linux the worker checks that `/proc/net/dev` lists only loopback. When necessary it first launches `unshare` with new user and network namespaces. If the host disables unprivileged namespaces, provision a separate network namespace and drop privileges before invoking the tool, as in the [reproduction workflow](../.github/workflows/reproduce.yml). On macOS the worker uses `/usr/bin/sandbox-exec` with a network denial rule. A missing isolation tool or failed setup stops the build.

The worker starts with a restricted environment and uses offline npm installs. Network isolation leaves local files and host services in scope. The input checks catch changes still present when they run. They cannot detect an edit reverted during compilation or establish which files a compiler actually read. Use a dedicated builder without unrelated secrets. The trusted checkout, bootstrap utilities, operating system, native SDKs, compiler releases and review policy remain trust assumptions. Check redistribution rights before sharing any collected input.

The workflow runs `make kit-test` alongside the ordinary Linux reproduction job. The ordinary builds run on Ubuntu 26.04. An Ubuntu 24.04 job collects a kit, mirrors it in an isolated network namespace and discards the acquisition copy. It builds once from the mirror and runs the [relocated library](reproducible-builds.md#moving-the-host-library) under the same network restrictions. It then compares the full manifest with the ordinary build. It uses its own acquisition digest and omits `--checks`. The separate macOS job compares only web outputs against Linux. The workflow tests recovery from a copy on the same runner. Independent custody and signer approval remain separate responsibilities.
