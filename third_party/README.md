# Upstream software

[helios-server](helios-server/) is a complete source snapshot of Ben Adida's Helios server. Its 417 files, executable bits and directory structure match the upstream Git tree. SafeVote builds independently of the snapshot. The Django application, browser voting booth, and verifier are available here for study.

| Provenance | Value |
| --- | --- |
| Repository | [benadida/helios-server](https://github.com/benadida/helios-server) |
| Revision | [4b5956d3953a680b1d6e66ddd389ccd226e408a2](https://github.com/benadida/helios-server/tree/4b5956d3953a680b1d6e66ddd389ccd226e408a2) |
| Git tree | `dd76ab79f6d8f41d77daf815053559b66c2ef25d` |
| Retrieved | 2026-12-08 from upstream master |
| Terms | [Upstream license](helios-server/LICENSE) and individual file notices |

Start with [How Helios Works](helios-server/docs/how-helios-works.md), the [architecture](helios-server/docs/architecture.md), and the [user manual](helios-server/docs/user-manual.md). The [legacy election fixture](helios-server/helios/fixtures/legacy-data.json) supplies public ciphertexts and an expected aggregate for the SafeVote tests. Upstream test data is for historical comparison.

Run `python3 scripts/verify-archive.py` from the SafeVote root to verify the snapshot and reference library offline.
