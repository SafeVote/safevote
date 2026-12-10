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

[lean4-hash](lean4-hash/) contains the nine unchanged Lean modules needed by `Hash.Sha256.Api` and their MIT license, from revision `ab7eda433f0390fde7aa240189761540c9744c79`. They are compiled as a local Lake library so a verifier build can run offline. The upstream theorem `Hash.Sha256.sha256_spec` relates the executable digest to the authors’ bit-level transcription of FIPS 180-4. We replay it under SafeVote’s pinned Lean toolchain. The library-scoped deprecation setting allows theorem names from the upstream Lean 4.33.1 toolchain. [Pinned sources](https://github.com/pure-algebra/lean4-hash/tree/ab7eda433f0390fde7aa240189761540c9744c79/Hash/Sha256) · [MIT notice](lean4-hash/LICENSE) · [FIPS 180-4](https://csrc.nist.gov/pubs/fips/180-4/upd1/final)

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
