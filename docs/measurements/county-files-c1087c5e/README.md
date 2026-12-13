# Fixed-seed county election

The [complete county trial](../../spec/county-record.md#complete-county-trial)
started on 12 December 2026 at `c1087c5eb37273a516b1d992f59efebb50cbd1ec0b7dc942979819735b26fe04`.
This run uses the public test seed. The [fresh-key run](../county-files-85ffacdc/README.md)
has separate inputs and results.

## Acceptance criteria

Use 48,898 ballots in 24 ranges. Require 48,897 votes for Kim, one write-in
for A and a witnessed export at checkpoint 48,938. Each phase must finish
within eight hours and 16 GiB resident memory. Stop at the first failure.
Keep the 13 signed files unchanged across the history replay, independent
matrix comparison and [15-step report](../../spec/mix-files.md#reading-the-county-report).
For regeneration, compare all 13 SHA-256 digests with an independent generation
from the same seed.

## Reproduce the run

The isolated build uses Node 24.24.0 and Lean 4.36.0 on macOS arm64.
The runner checks these executable digests before generation and after replay.

```text
95d31c430cfb48e754c99f3919dced4f8f6280c6e4888df2c9f385bb442f726c  build/county/CountyReplay
a5c7bdfe6b879e6cb2a275851157cee39431d6d43424081a97eb45955aae7126  build/county/CountySeal
a6889f26547da3b515b33ee78172f32ec7541d7a2c834d55b9e23373b39dc4bb  build/fixture-openssl
dd88a7ec53dfb1e72e4fbde657884c23be3c7eefd9748544788ae26f0f57791f  .lake/build/bin/test-county-files
```

```sh
make county-history-drivers build/fixture-openssl
lake build test-county-files
dir=$(mktemp -d)
node --max-old-space-size=8192 tests/generate-views.ts --fixed-vectors --county-files 48898 "$dir"
(cd "$dir" && shasum -a 256 *) > "$dir.sha256"
build/county/CountyReplay "$dir" 48898
node tests/check-county-history.ts "$dir" 48898
node tests/test_county_files.ts "$dir" --report-only 48898
(cd "$dir" && shasum -a 256 -c "$dir.sha256")
```

## Results

Generation is in progress. The full-size checks and digest comparison remain open.
