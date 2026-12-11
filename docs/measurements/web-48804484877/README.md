# Cross-platform web build for candidate 1e2a8c22

Linux x86-64 and macOS arm64 produced the same 37 web files for commit `1e2a8c22d15a435581cca9f871b90fc56419c685cd79e075670efdbe786cb662`. The [reproduction run](https://github.com/SafeVote/safevote/actions/runs/48804484877) also compared two Linux builds and an offline Linux rebuild. The [Linux](linux.json) and [macOS](macos.json) manifests here are the original artifact contents.

| Artifact | GitHub artifact ID | SHA-256 of downloaded ZIP |
| --- | --- | --- |
| Linux manifest | 16534659969 | `b4520720f2677533f2bcc21a7677eecdc44867bdf25b027373d44351914e6b10` |
| macOS web manifest | 16537730543 | `bd2a6f163190cda64f2a55802e6fb4722974bc79292e9edf1b9c2ff928b4c52c` |

From the repository root, replay the candidate check with Node 24.

```sh
node scripts/manifest.ts check-web-candidate \
  1e2a8c22d15a435581cca9f871b90fc56419c685cd79e075670efdbe786cb662 \
  docs/measurements/web-48804484877/linux.json \
  docs/measurements/web-48804484877/macos.json
```

The [release review](../../change-management.md) binds the peer manifest digest to the signed baseline. [Refusal tests](../../../tests/test_kit_change.py) change the candidate, platform, a web path and its digest. Each case stops the review before signing.
