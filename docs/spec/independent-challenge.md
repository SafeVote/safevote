# Check a discarded draft independently

A voter can check which answer a sealed rehearsal ballot contains before signing. First retain the tracker shown for that draft. Then choose to challenge it. A separate checker uses that tracker, the election pins and a private disclosure to reproduce the ballot and report the answer. Compare the answer with the choice you intended. [Draft-check procedure](11-cast-as-intended.md#111-draft-check)

## Try the checker

From the repository root, run the rehearsal test with the [development tools](../development.md) installed.

```sh
make independent-challenge-test
```

The [checker cases](../../tests/test_challenge_checker.ts) reproduce a known answer and change the commitment, seed, selection, presentation, evidence and election pins in turn.

To check your own private test fixture, obtain the original definition pin and election code through a trusted channel and set `PIN` and `CODE` to their 64 lowercase hexadecimal digits. The command below assumes `observed-tracker.bin` contains the 32 raw bytes you retained **before** choosing to challenge, and `discarded.svq1` contains the disclosure for that draft. Supply both as one binary stream. Keep the tracker, seed and selection out of shell arguments and logs.

```sh
cat observed-tracker.bin discarded.svq1 | node scripts/dev/check-challenge.ts "$PIN" "$CODE"
```

On success the checker writes one JSON object to standard output. A successful check of a blank answer produces

```json
{"status":"matched","contest":"city","choice":null}
```

The other supported choices are `"yes"` and `"no"`. A failed check exits with a nonzero status and a generic diagnostic. Use a trusted copy of the [checker](../../scripts/dev/check-challenge.ts) and its local Lean WebAssembly build.

## What the checker reads

The first 32 bytes of standard input are the independently observed tracker. Immediately afterward comes the `SVQ1` packet below. Each variable-length field starts with its byte length as a four-byte unsigned big-endian integer and must contain at least one byte. The final field ends at the end of input. The largest packet is 34 MiB plus 85 bytes. The tracker prefix adds 32 bytes. [Packet codec](../../scripts/dev/challenge-packet.ts), [binary vectors](../../tests/test_challenge_packet.ts)

| Field in order | Encoding |
| --- | --- |
| Packet identifier | Four ASCII bytes `SVQ1` |
| Answer | One byte. 0 means blank, 1 means yes, 2 means no |
| Draft seed | 32 raw bytes |
| Voter handle | 32 raw bytes |
| Public voting credential | Length followed by up to 1 MiB |
| Admission evidence | Length followed by up to 16 MiB |
| Reviewed ballot presentation | Length followed by up to 16 MiB |
| Original signing statement | Length followed by up to 1 MiB |

A host opts into disclosure through the optional `DraftDecision.disclose` callback on `prepareCity`. The ballot client cancels the original signing review before invoking the callback. The callback borrows the packet until it settles or is cancelled. A host that transfers the packet must take its own copy during that handoff. The client clears its buffer afterward. The independent process authenticates the presentation against the election pins and supplied history, rebuilds the city ballot with the disclosed answer and seed, and asks Lean to compare the entire signing statement and the previously observed tracker. That comparison consumes the new review token. Casting afterward requires a fresh draft. [Ballot client](../../scripts/dev/ballot.ts), [independent replay](../../scripts/dev/verify-challenge.ts), [one-use review](../../SafeVote/Format2/DraftSession.lean)

## Scope and privacy

This is a private test fixture for the ordinary city `draft-check` profile. The disclosure contains the plaintext answer, encryption seed and voter handle. Anyone who keeps it can reproduce this discarded draft and associate the answer with that handle. Use synthetic choices and keep the packet between the originating host and the trusted checker. Independent observation of the tracker ties a match to the draft the voter actually saw.

The default voter page runs its check locally and keeps the disclosure callback disabled. The opt-in `second-device` admission profile has a separate checker for inclusion of an already cast ballot. The independent draft checker accepts the ordinary `draft-check` rehearsal history. [Hosted voter flow](../../ui/format2-voter/README.md#check-a-draft), [cast-ballot inclusion](device-inclusion.md)
