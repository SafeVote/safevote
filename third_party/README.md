# Upstream software

[helios-server](helios-server/) is a complete source snapshot of Ben Adida's Helios server. Its 417 files, executable bits and directory structure match the upstream Git tree. SafeVote builds independently of the snapshot. The Django application, browser voting booth, and verifier are available here for study.

| Provenance | Value |
| --- | --- |
| Repository | [benadida/helios-server](https://github.com/benadida/helios-server) |
| Revision | [4b5956d3953a680b1d6e66ddd389ccd226e408a2](https://github.com/benadida/helios-server/tree/4b5956d3953a680b1d6e66ddd389ccd226e408a2) |
| Git tree | `dd76ab79f6d8f41d77daf815053559b66c2ef25d` |
| Retrieved | 2026-12-08 from upstream master |
| Terms | [Upstream license](helios-server/LICENSE) and individual file notices |

### License boundary for the Helios archive

The root [license](helios-server/LICENSE) and [package metadata](helios-server/pyproject.toml) say Apache 2.0. The [Django app](helios-server/helios/README.txt), [voting booth](helios-server/heliosbooth/README.txt) and [verifier](helios-server/heliosverifier/README.txt) also carry GPLv3-or-later notices. Preserve those notices and the licenses of bundled libraries. We include the [GPLv3 text](GPL-3.0.txt) alongside the unmodified tree. Do not assume the root license supersedes the individual notices.

The archive is a separate work for research. No SafeVote client or service executes, links or bundles it. Only a historical data fixture is read by a comparison test. See [GPLv3 sections 4 and 5](https://www.gnu.org/licenses/gpl-3.0.html#section4) on verbatim copies and aggregation. Review the component terms before reusing code or redistributing binaries. The archive's licenses do not grant rights to separately hosted papers.

**Before a public release**, verify the bundled dependencies separately. For example, Tom Wu's [jsbn.js](helios-server/heliosbooth/js/jscrypto/jsbn.js) and [jsbn2.js](helios-server/heliosbooth/js/jscrypto/jsbn2.js) point to a license file. The three copies of each in the Helios tree have no adjacent license file. The only file named `LICENSE` in that tree is the root Apache license. The [MIT-Wu license text](https://spdx.org/licenses/MIT-Wu.html) is a lead for checking provenance. Its existence alone does not establish which terms accompany these historical versions. Check the minified libraries and Java applet files too. Passing the archive integrity check confirms the upstream bytes and modes only.

Start with [How Helios Works](helios-server/docs/how-helios-works.md), the [architecture](helios-server/docs/architecture.md), and the [user manual](helios-server/docs/user-manual.md). The [legacy election fixture](helios-server/helios/fixtures/legacy-data.json) supplies public ciphertexts and an expected aggregate for the SafeVote tests. Upstream test data is for historical comparison.

Run `python3 scripts/verify-archive.py` from the SafeVote root to verify the snapshot and reference library offline.

## SHA-256 used by the executable

[lean4-hash](lean4-hash/) contains the nine Lean modules needed by `Hash.Sha256.Api` and their MIT license, based on revision `ab7eda433f0390fde7aa240189761540c9744c79`. They are compiled as a local Lake library so a verifier build can run offline. The upstream theorem `Hash.Sha256.sha256_spec` relates the executable digest to the authors’ bit-level transcription of FIPS 180-4. We replay it under SafeVote’s pinned Lean toolchain. The library-scoped deprecation setting allows theorem names from the upstream Lean 4.33.1 toolchain. [Pinned sources](https://github.com/pure-algebra/lean4-hash/tree/ab7eda433f0390fde7aa240189761540c9744c79/Hash/Sha256) · [MIT notice](lean4-hash/LICENSE) · [FIPS 180-4](https://csrc.nist.gov/pubs/fips/180-4/upd1/final)

SafeVote changes one proof in [Fast.lean](lean4-hash/Hash/Sha256/Fast.lean#L228). The local lemma `round_congr` proves the word equations before `round_abs` applies them to vector entries. This lets the [independent checker](../docs/independent-kernel.md) replay the proof within its stack limit. The theorem statement, executable definitions, other eight modules and license are unchanged.

Run `make archive` to check the exact [vendored tree and file hashes](../scripts/verify-archive.py) offline. The build uses these files directly. Each tree below covers just the nine modules and `LICENSE`, including their Git modes.

| Input | Git tree (SHA-1) | SHA-256 of `Hash/Sha256/Fast.lean` |
| --- | --- | --- |
| Upstream subset | `8dd5ee56aef3f5084bcf3dc3a6ca19c4abfa6098` | `0bf4f491b7ec80988c617c7db309f64e915dcfad3ea2b18addd144c83eab4dcc` |
| SafeVote subset | `f3a8fc6e8b2c1be5892e3285a6e572321831657b` | `d2ba49179473880661185737c0d1d29a2a586b8bd86385e2701f3deafefb4efb` |

Both carry [The Fold Lab’s 2026 MIT notice](https://github.com/pure-algebra/lean4-hash/blob/ab7eda433f0390fde7aa240189761540c9744c79/LICENSE), SHA-256 `c51d370d20b9c1b2906d5583a1e9c519eaaf5d2033010eecfc7788e399d8eecf`. Keep it with redistributed copies.

To review the change, run the following in Bash from the SafeVote root with `UPSTREAM` set to an existing lean4-hash checkout. It extracts the pinned subset into a new temporary directory. Compare the printed hashes with the upstream row and notice above. Expect a diff only in `Fast.lean` and exit status 1 from `diff`.

```bash
rev=ab7eda433f0390fde7aa240189761540c9744c79
original="$(mktemp -d)"
git -C "$UPSTREAM" archive "$rev" -- LICENSE \
  Hash/Sha256/{Api,Bridge,Digest,Fast,Hex,Impl,Lengths,Spec,Vec}.lean | tar -xf - -C "$original"
python3 -B - "$original" <<'PYTHON'
import hashlib, pathlib, runpy, sys
base = pathlib.Path(sys.argv[1])
tools = runpy.run_path("scripts/verify-archive.py")
tree = tools["git_tree"]
print(tree(base).hex())
for name in ("Hash/Sha256/Fast.lean", "LICENSE"):
    print(hashlib.sha256((base / name).read_bytes()).hexdigest(), name)
PYTHON
diff -ru "$original" third_party/lean4-hash
```

### Replaying the upstream round proof

At SafeVote `464d08ac` on macOS arm64 with Lean 4.36.0 (`611c117b`), both
pinned subsets above built from scratch. The bundled nanoda checker ran with
the [project settings](../scripts/check-independent-kernel.py) and its
default thread stack. Each row is a separate export including dependencies.

| Theorem | Upstream | SafeVote |
| --- | --- | --- |
| `Hash.Sha256.Fast.round_abs` | Stack overflow, exit 134 | 2,282 declarations checked |
| `Hash.Sha256.sha256_spec` | Stack overflow, exit 134 | 2,991 declarations checked |

Keep the split for independent replay. The original `round_abs` simplified
the round and vector lookups together. The [local proof](lean4-hash/Hash/Sha256/Fast.lean#L230)
moves the word arithmetic into `round_congr`, then supplies the eight state
lookups, the round constant and the schedule lookup to that lemma. Both
generated `Fast.c` files had SHA-256
`ea4cf9fd796902b6d1d98dc34711a074ba6388680a414b372074571f0bc0e0a9`.

To repeat offline, use the verified `original` directory from the comparison
above and run this in Bash from the SafeVote root. The loop reports each
checker failure so both versions run. Check for the stack overflow diagnostic
on the upstream exports and the two successful counts on the local exports.

```bash
(
  set -eu
  ulimit -c 0
  unset RUST_MIN_STACK
  export LEAN_NUM_THREADS=2
  work=$(mktemp -d)
  checker="$(lean --print-prefix)/bin/nanoda_bin"
  python3 -B -c 'import json, runpy; print(json.dumps(runpy.run_path("scripts/check-independent-kernel.py")["CONFIG"]))' > "$work/config.json"
  for variant in upstream local; do
    dir="$work/$variant"
    mkdir -p "$dir/third_party"
    cp lean-toolchain lakefile.toml lake-manifest.json "$dir"
    source=third_party/lean4-hash
    if [ "$variant" = upstream ]; then source="$original"; fi
    cp -R "$source" "$dir/third_party/lean4-hash"
    (
      cd "$dir"
      lake build Hash.Sha256.Api
      for root in Hash.Sha256.Fast.round_abs Hash.Sha256.sha256_spec; do
        echo "$variant $root"
        lake env leanexport Hash.Sha256.Api -- "$root" > proof.jsonl
        "$checker" "$work/config.json" < proof.jsonl || echo "nanoda exit $?"
      done
    )
  done
  c=.lake/build/ir/Hash/Sha256/Fast.c
  cmp "$work/upstream/$c" "$work/local/$c"
  shasum -a 256 "$work/local/$c"
)
```

## Test data for the Merkle log

The [vectors of the witnessed log](../tests/log/vectors.json) include 196 inclusion and consistency checks and the reference leaves of transparency-dev/merkle. None of that project's code is compiled or run here. [The converter](../tests/log/make_vectors.ts) reads a checkout and writes each test file as one request with its hashes in hexadecimal. The vectors file states the source's own expectation for each. This verifier answers as the source expects in all but one, which the source accepts with roots of 12 bytes and this verifier refuses. It refuses two more before checking them, because their index is above the largest number it reads. The file marks all three.

| Provenance | Value |
| --- | --- |
| Repository | [transparency-dev/merkle](https://github.com/transparency-dev/merkle) |
| Revision | [29b90f24a06d3f3fc564771b568414cb76227931](https://github.com/transparency-dev/merkle/tree/29b90f24a06d3f3fc564771b568414cb76227931) |
| Files | `testonly/constants.go` and every file under `testdata/inclusion` and `testdata/consistency` |
| Retrieved | 2026-12-09 |
| Terms | Apache License 2.0, Copyright Google LLC. [License text](../tests/log/Apache-2.0.txt) |

The same file includes examples from the C2SP authors’ `signed-note`, `tlog-checkpoint`, `tlog-cosignature`, `tlog-tiles` and `tlog-witness` specifications. The converter rewrites the examples as test requests and represents bytes in hexadecimal. [Source revision](https://github.com/C2SP/C2SP/tree/b2dd9892338af7009733a4575a6da05811ffae6c) · [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)

## Published test vectors for signature verification

[tests/sig/vectors](../tests/sig/vectors/) holds test cases converted from NIST (ACVP-Server release v1.1.0.44, CAVP and the example values), Project Wycheproof (commit `c0cfeee0654850a5f407628a00381e6e685227cd`), ed25519-speccheck and RFC 10073. The [manifest](../tests/sig/vectors/manifest.json) gives the address, version and SHA-256 of every source file and of each converted file after decompression. The [notice](../tests/sig/vectors/NOTICE.txt) keeps the NIST software notice, the Apache 2.0 attribution and the legend of the IETF Trust. [convert.py](../tests/sig/vectors/convert.py) reads the sources as data and changes no value. No SafeVote program executes anything from them.

## Veil native downloads

The optional Veil kit retains [pinned archives](../scripts/kit_veil_downloads.sha256)
for cvc5 and [Zipperposition 2.1](https://github.com/sneeuwballen/zipperposition/releases/tag/2.1).
The Zipperposition ZIP contains only the executable. Keep the separate
[license](Zipperposition-LICENSE) from the [release commit](https://github.com/sneeuwballen/zipperposition/blob/1051eaafb0040262f1e9acd338e0f605cd2d8c17/LICENSE)
with the binary. Before redistributing a kit, review the libraries bundled
in both upstream releases and any additional notice or source obligations.
The Zipperposition license alone covers only that project.

The pinned lean-auto build selects Zipperposition by OS. Both release
executables are x86-64, even when the host is arm64. Extracting the file
does not establish that it can run on the host.


## Fonts shipped with the web applications

The voter demonstration and organizer ship local Latin variable WOFF2 files. The copies in the approved source match the two pinned Fontsource packages below byte for byte. Each package URL and digest identifies a reproducible source for those bytes. The original import did not record its download URL.

| Family | Package and archive SHA-256 | WOFF2 source and SHA-256 |
| --- | --- | --- |
| Source Sans 3 | [Fontsource 5.3.2](https://registry.npmjs.org/@fontsource-variable/source-sans-3/-/source-sans-3-5.3.2.tgz) · `da1a5c9149222b5b58abdaf30866bcb4ef821bacf8d4302037b6e088f3300a19` | [Google Fonts v20](https://fonts.gstatic.com/s/sourcesans3/v20/nwpStKy2OAdR1K-IwhWudF-R3w8aZQ.woff2) · `19143dca075972bc84e3fd9eab7416dd40cc565dccb2435a044bdfabe060c7d5` |
| STIX Two Text | [Fontsource 5.3.1](https://registry.npmjs.org/@fontsource-variable/stix-two-text/-/stix-two-text-5.3.1.tgz) · `e2921b2ba798c391845e249d0dee0c262b96d53b7f1ce599517bcbdb2cbc8228` | [Google Fonts v18](https://fonts.gstatic.com/s/stixtwotext/v18/YA9Vr02F12Xkf5whdwKf11l0p76Miw.woff2) · `204888e44da6eecf702a33dc8324b367fb7548f1f6750a64d5860ea859715f83` |

For each family, compare `package/files/<family>-latin-wght-normal.woff2` from the pinned archive with the corresponding [vendored font](../ui/web/fonts). Each distributed notice contains the upstream SIL Open Font License and the package’s own `package/LICENSE`. The upstream Source Sans notice identifies Adobe and the reserved font name “Source”. [Source Sans upstream notice](https://raw.githubusercontent.com/google/fonts/4013637d2e1a67ceb8b0a50957bbbff41a27d0f6/ofl/sourcesans3/OFL.txt) · [STIX upstream notice](https://raw.githubusercontent.com/google/fonts/d6423c1d9417ba5b703f475d9425ab4e52bd7ff9/ofl/stixtwotext/OFL.txt)

## Verificatum public shuffle vectors

The [shuffle tests](../tests/shuffle/README.md) use the public numbers from two Verificatum proofs archived in ShuffleProofs.jl at `5b483bea39e073f8c9ca197b155e367a6f6a000a`. The fixture directory records both source trees, each mixer version, the deterministic extraction and the resulting SHA-256 hashes. It includes Jānis Erdmanis's [MIT license](../tests/shuffle/vectors/LICENSE).
