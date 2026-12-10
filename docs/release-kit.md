# Build SafeVote from an offline release kit

Use [the kit tool](../scripts/release-kit.py) to collect the inputs for one Git commit on a connected machine. An examiner can then verify those inputs and rebuild SafeVote on a disconnected machine. A match establishes which files the two builds produced. It does not certify an election, authorize publication or establish that the inputs are trustworthy.

## Prepare the machines

Use the same operating system and processor architecture for collection and verification. The tool has pins for Linux and macOS on x86-64 and ARM64. It checks the host against the inventory. Make a separate kit for each target.

Run every command from the root of an **independently trusted checkout** containing the reviewed kit scripts. Keep that checkout separate from the incoming kit. The examples use Python's isolated mode and disable bytecode writes.

- Both machines need Python 3.9 or later and Git. Collection also uses curl and HTTPS access to the upstream repositories and package registries.
- The builder needs a shell, Make, Python 3, Git, tar, zstd, standard system utilities and native development headers. On macOS it also needs the selected Apple SDK, Swift compiler and code signing tools. The builder uses the kit's Node, npm, Lean and Lake directly. It needs no installed Elan toolchain.
- Signature approval requires OpenSSH `ssh-keygen` with `-Y sign` and `-Y verify`. Digest verification alone needs no signing key.
- Allow space for compressed inputs, unpacked compilers, two Git source snapshots and build outputs. A comparison keeps two complete working trees. Use private, writable storage that permits running the extracted tools.

## Collect and review the inputs

Start with the reviewed commit checked out and a clean working tree. Staged changes, modified files and untracked files can prevent collection. Choose a new directory outside the checkout.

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
| `toolchain/` | Host Node and Lean release archives and their pinned SHA-256 sums |
| `npm/` | An inventory covering all seven npm lockfiles and the registry tarballs checked against their SHA-512 values |
| `wasm/` | Git packs for the pinned Lean and Lean VIR revisions, the host WASI SDK archive and its inventory |

For collection from existing downloads, `SAFEVOTE_KIT_DOWNLOADS` selects a directory containing both release archives under their original names. `LEAN4_SRC` and `LEAN_VIR_SRC` select clean Git checkouts at the pinned revisions. `WASI_SDK_ARCHIVE` names the compressed SDK file. The collector checks the npm cache for each tarball and fetches missing entries. Treat `create` as a networked operation.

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

Use the same three signature options on `build` or `reproduce` in place of `--digest`. Supply both the digest and all three signature options to require both checks. Verify the printed commit against the intended one even when the signature is valid.

## Build and compare offline

Disconnect the builder before handling incoming files. The standalone `verify` and `approve` commands check the inputs without creating a network sandbox. The `build` and `reproduce` commands run the build worker with network restrictions and repeat the input checks. Each output path must be new and outside the kit.

```sh
python3 -IB scripts/release-kit.py build "$KIT" \
  --digest "$DIGEST" --output "$HOME/safevote-once"

python3 -IB scripts/release-kit.py reproduce "$KIT" \
  --digest "$DIGEST" --output "$HOME/safevote-twice" --checks
```

Each build runs `make manifest verify`. The native verifier checks the [public rehearsal record](../examples/sv2/rehearsal/), both saved receipts and the expected tally. The manifest covers the Format 2 web files, the `safevote` executable, the native library and Lean runtime, plus the practice desk app on macOS.

`--checks` adds `make proofs spec` to a single build or **only the first build** of a comparison. This adds the Lean import and axiom checks, kernel replay, the experimental browser seal check, and Quint type checks, tests and bounded simulations. It omits the separate Veil verification, model-based integration tests, browser and database suites, and the rest of `make check`.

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

## Network controls and remaining trust

On Linux the worker checks that `/proc/net/dev` lists only loopback. When necessary it first launches `unshare` with new user and network namespaces. If the host disables unprivileged namespaces, provision a separate network namespace and drop privileges before invoking the tool, as in the [reproduction workflow](../.github/workflows/reproduce.yml). On macOS the worker uses `/usr/bin/sandbox-exec` with a network denial rule. A missing isolation tool or failed setup stops the build.

The worker starts with a restricted environment and uses offline npm installs. Network isolation leaves local files and host services in scope. Use a dedicated builder without unrelated secrets. The trusted checkout, bootstrap utilities, operating system, native SDKs, compiler releases and review policy remain trust assumptions. Check redistribution rights before sharing any collected input.

The workflow runs `make kit-test` alongside the ordinary Linux reproduction job. A second Linux job collects a kit, builds it once in an isolated network namespace and compares the full manifest with the ordinary build. It uses its own acquisition digest and omits `--checks`. The separate macOS job compares only web outputs against Linux. These automated comparisons do not provide independent signer approval.
