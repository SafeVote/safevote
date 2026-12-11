# Portable Lean and HACL* on a quiet Linux guest

HACL* took less time in all 24 paired comparisons. Both browsers reproduced the direction of the loaded Mac medians for all three workloads. The two signed recounts matched native Lean byte for byte. For the private draft, both backends matched the expected review and completed submission. [Source JSON with every sample, module hash and packet hash](wasm-pairs-linux-2026-12-11.json)

| Browser | Signed workload | Portable median ms (range) | HACL* median ms (range) |
| --- | --- | ---: | ---: |
| Chromium 159.0.8154.6 | Two-voter recount | 2,589 (2,578–2,608) | 2,206.5 (2,201–2,212) |
| Chromium 159.0.8154.6 | Mixed styles and revote | 3,735.5 (3,720–3,761) | 3,014.5 (3,003–3,026) |
| Chromium 159.0.8154.6 | Draft review through completion | 5,150.5 (5,127–5,193) | 4,936.5 (4,910–4,958) |
| WebKit 27.2 | Two-voter recount | 2,636.5 (2,624–2,706) | 2,279.5 (2,262–2,292) |
| WebKit 27.2 | Mixed styles and revote | 3,801.5 (3,763–3,837) | 3,102 (3,078–3,141) |
| WebKit 27.2 | Draft review through completion | 5,270.5 (5,243–5,290) | 5,097.5 (5,075–5,111) |

On 11 December 2026, run `48864229018`, attempt 1, measured commit `0d6155215b8ee176e14d254a9c21678b0a908f7ef0911f37a13a26e6bdd61805` on a dedicated GitHub-hosted Ubuntu 26.04 VM, runner image `20261129.15.1`. The guest reported four logical CPUs on an Intel Xeon Platinum 8370C at 2.80 GHz, Node 24.24.0 and Lean 4.36.0. `make wasm-hacl-pairs` ran four pairs per row, alternating which backend ran first. Each time includes worker startup. [Workflow run](https://github.com/SafeVote/safevote/actions/runs/48864229018) · [Reproduction instructions](../../wasm/README.md#measure-on-a-dedicated-linux-runner)

All 24 pairs started after a five-second observation with at least 95% idle ticks across the guest, at least 80% on each CPU and zero stolen ticks. The second Chromium two-voter pair needed three observations. The JSON retains both busy observations and the subsequent quiet one. CPU sampling covered the guest immediately before each pair. Physical host occupancy and competing load during the timed operations remain unknown.

The 10 December Mac baseline identifies the draft and two-voter modules by hash in the report published at `6379933f`. The mixed-style Mac run used core commit `54974658`. Hardware, browser builds and core revisions varied across these runs, so the comparison establishes the direction of the within-host results. [Loaded Mac draft and two-voter samples](format2-hacl-2026-12-10.json) · [Loaded Mac mixed-style samples](tally-mixed-styles.json)
