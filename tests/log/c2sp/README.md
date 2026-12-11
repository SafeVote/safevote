# Offline witness interoperability

Run the Lean exchange tests from the repository root. The ordinary `make engine-test` gate also runs them.

```sh
lake build SafeVote.Log.Exchange
lake env lean -DwarningAsError=true --run tests/C2SPExchange.lean
```

The seven text files are public synthetic test vectors. Torchwood's in-memory witness handled a POST through Go's HTTP test recorder. The signed checkpoint grows from one leaf to two. The witness signed after a correct consistency proof, returned 422 for an altered proof, and returned 409 with `text/x.tlog.size` and `2\n` on replay. An independent Ed25519 cosigner joined the ML-DSA-44 witness in a two-member quorum. Torchwood accepted the resulting inclusion proof and rejected an altered sibling and missing cosignatures.

Lean reads and writes the request, the successful reply, the size-conflict body, the policy and the proof. It compares the output against the independent bytes, verifies the keys and both Merkle paths, and tests malformed input. Two captures of the message passed to the Go ML-DSA signer cover the timestamped checkpoint and the untimed subtree spanning only the second leaf. Lean compares the full messages and checks both signatures. The caller supplies the policy and the leaf hash independently. The proof's optional `extra` field is unauthenticated.

## Sources and reproduction

The released [witness protocol](https://github.com/C2SP/C2SP/blob/b2dd9892338af7009733a4575a6da05811ffae6c/tlog-witness.md) and [cosignatures](https://github.com/C2SP/C2SP/blob/b2dd9892338af7009733a4575a6da05811ffae6c/tlog-cosignature.md) are v1.1.0. The [policy](https://github.com/C2SP/C2SP/blob/036496465e60816d209d67dbf550e5f3d7c79d81/tlog-policy.md) and [proof](https://github.com/C2SP/C2SP/blob/036496465e60816d209d67dbf550e5f3d7c79d81/tlog-proof.md) references pin draft text. Torchwood's policy reader differs from that draft on some malformed policies and on combining multiple logs. The shared oracle case has one log. SafeVote follows the draft for duplicate keys, component ordering, group membership and acceptance of any listed log for its origin.

Use Go 1.27.3 and a disposable checkout of [Torchwood at 7ab3d248](https://github.com/FiloSottile/torchwood/tree/7ab3d248729f0251e1963f5b8fe916370588b87f) with the dependencies in its own `go.mod` and `go.sum` cached. From that checkout, set `fixtures` to the absolute path of this fixture directory. The test uses a fixed Go test clock and synthetic random source. It opens no listening socket. The production build and default Lean tests have no Go dependency.

```sh
test "$(git rev-parse HEAD)" = 7ab3d248729f0251e1963f5b8fe916370588b87f
cp "$fixtures/oracle_test.go" internal/witness/safevote_oracle_test.go
out=$(mktemp -d)
SV_FIXTURES="$out" GOPROXY=off go test ./internal/witness -run '^TestSafeVoteExchange$' -count=1
for file in "$out"/*.txt; do cmp "$file" "$fixtures/${file##*/}"; done
```

## Scope

The Lean interface checks offline bytes. It uses the existing checkpoint limits of 1 MiB, 100 signatures and integers through 2⁵³−1. A complete request or proof is bounded to 2 MiB and 63 hashes. A policy is bounded to 256 KiB and 128 declarations, uses assigned log keys 0x01 and 0x06 and witness keys 0x04 and 0x06, and rejects public-key reuse across roles. Its writer normalizes comments, whitespace and group thresholds. ML-DSA checkpoint cosignatures cover origin, size and root. Applications must authenticate any checkpoint extension they use separately.

`checkRequest` returns a candidate checkpoint or a protocol refusal. A service would need to compare the previous head and persist the new head atomically before releasing its signature. Network service behavior, witness key custody, durable restart, optional subtree request handling and existing Format 2 election policy are separate from this offline interchange.
