# Proposal, confirmation and voter receipt on one signed election

The 2026-12-11 UTC run compared the ordinary two-command recorder from `4cb9ee82` with the streaming recorder from `f1baa4dc`. Each build then ran its native voter receipt command. The control repeated both recording paths on `f1baa4dc` using the same election and exact packets.

| Branch | Build and path | Proposal (ms) | Confirmation (ms) | Receipt (ms) | Total wall (ms) |
| --- | --- | ---: | ---: | ---: | ---: |
| fixed | Before, ordinary | 230.0 | 248.9 | 229.3 | 708.8 |
| fixed | After, stream | 227.6 | 20.5 | 229.7 | 477.5 |
| fixed | After control, ordinary | 251.0 | 293.8 | 280.1 | 825.0 |
| fixed | After control, stream | 252.4 | 21.1 | 251.9 | 536.4 |
| replaced | Before, ordinary | 326.4 | 375.9 | 329.9 | 1024.1 |
| replaced | After, stream | 331.9 | 26.0 | 311.0 | 652.8 |
| replaced | After control, ordinary | 270.5 | 305.4 | 273.9 | 853.8 |
| replaced | After control, stream | 268.7 | 22.6 | 289.6 | 579.8 |
| amended | Before, ordinary | 280.6 | 357.7 | 281.6 | 919.3 |
| amended | After, stream | 280.0 | 20.8 | 282.8 | 583.2 |
| amended | After control, ordinary | 280.8 | 301.1 | 281.8 | 864.6 |
| amended | After control, stream | 280.1 | 20.8 | 280.3 | 581.0 |
| retired | Before, ordinary | 206.7 | — | — | 206.7 |
| retired | After, stream | 205.3 | — | — | 205.3 |
| retired | After control, ordinary | 207.2 | — | — | 207.2 |
| retired | After control, stream | 208.5 | — | — | 208.5 |

The numbers are medians of four measured pairs per branch, with one warm-up pair and two pairs in each execution order. Each total is the median of observed end-to-end CLI wall time. The wire splits the streaming proposal and confirmation at the first complete reply. Each successful voter receipt uses a fresh native `check-pending` process. An old key after replacement stops at proposal, so confirmation and receipt have no elapsed stage in that cast. Separately supplying the actually signed, disallowed branch to full replay, confirmation and receipt produced `ballot.credential` on both builds.

The three successful branches use the same private test election, voter, one contest, one submitted part and revision one. The unchanged branch starts at seven entries. Each changed branch starts at eight following exactly one signed replacement or one signed title amendment. The refused branch uses the very same signed ballot accepted before the key replacement and exactly the replacement branch’s starting evidence.

The confirm phase in the new path reuses the proposal state within the process. Full replay matched each root, position, revision and tracker. The recording transcript matched byte for byte and its entire history matched the fixture, including its signatures. Receipt bytes also matched. The after-build control separates the recording-path effect from binary differences.

Shared Apple M5 Max, macOS Darwin 27.2.0, arm64, 18 logical CPUs, 128 GiB, Node v24.24.0. One-minute load averages at the start and end were 3.88 and 5.92. Processes ran sequentially without CPU pinning or cgroup limits. Four pairs cannot attribute small differences to a code change. Timings exclude key calls, independent signer verification, service, storage, network and browser work. They do not measure a complete hosted voting journey.

Run `make poll-cli` in each checkout. In the benchmark checkout run `node tests/measure-recording-stages.ts /path/to/before/safevote /path/to/after/safevote --control`. Executable SHA-256 values were `4aed89dff3e16279b8e9d0cfb7549224809baeddbae1e3f8f96d52c323aeed43` (before) and `6e338d0716db8106f5d1f48093ee425dd837fcf10a049068e1ce210020d36970` (after).
