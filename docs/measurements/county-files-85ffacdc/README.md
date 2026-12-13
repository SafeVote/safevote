# Signed county election through export

The [complete county trial](../../spec/county-record.md#complete-county-trial)
started on 12 December 2026 at `85ffacdcf43342e15f218b3af19ebc7fcecf10e4f7adb8b4146fee33ff9aa228`.
Generation, history replay, the independent matrix comparison and
verification through export must all use the same fresh election. The
[earlier history trial](../county-history-ddb29c2e/README.md) uses
different keys and stops before the first shuffle.

The target is 48,898 counted ballots in 24 ranges, 48,897 votes for Kim,
one write-in for A and a final witnessed checkpoint of size 48,938.
Each phase has a limit of eight hours and 16 GiB of resident memory.
The runner samples the process group every half second and records the
parent process peak at exit. A stop or refusal ends this trial.

## Frozen executables

The source snapshot and copies of these executables are isolated from
subsequent builds. SHA-256 digests were checked before starting.

```text
6fcf9ed85edfffd6f700b2ddcfb251889e9e0d4da7041e9a2e14a398a763faf4  build/county/CountyReplay
a5c7bdfe6b879e6cb2a275851157cee39431d6d43424081a97eb45955aae7126  build/county/CountySeal
d6cdfa63174741340f9d3d3f5b8616b2e7bf7358909e6d637dd46a42eaaa5ff3  build/county/test-county-files
```

## Results

[Generation](generate.txt) finished in 17,123.526 seconds with exit code 0.
The process peaked at 5,221,253,120 bytes and the sampled process group
at 5,216,731,136 bytes. Both shuffle stages completed within the phase
limits. The [input digests](inputs.sha256) identify all 13 election files
for the remaining checks.

History replay, the independent comparison and verification through
export still need results. This revision emits a one-line
count summary. A subsequent [reporting run](../../spec/mix-files.md#reading-the-county-report)
on the same signed bytes can check the detailed report and the stricter
export conditions separately.
