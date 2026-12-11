# Guardian share transport rehearsal

This optional Go provider handles private transport for 32-byte integer-suite ceremony shares. The public verifier continues to check signed rows offline. The optional recipient approval rehearsal runs each synthetic guardian in its own local process. The upstream definition is [draft-ietf-hpke-pq-05, Appendix A.6](https://datatracker.ietf.org/doc/html/draft-ietf-hpke-pq-05#appendix-A.6). The [provider](https://pkg.go.dev/crypto/hpke@go1.27.3) implements base-mode MLKEM1024-P384, HKDF-SHA384 and AES-256-GCM.

From the repository root, use Go 1.27, the project’s Node version and its pinned Lean toolchain:

```sh
lake build safevote test-guardian-approval test-guardian-transport
(cd clients/go/guardiantransport && GOTOOLCHAIN=local GOPROXY=off SAFEVOTE_TEST_GUARDIAN_EXCHANGE=1 go test -count=1 -v)
```

The provider validates the 1,665-byte recipient key before encryption. Each recipient gets the public key, info and wrapped packet from [Lean’s prepared request](../../../SafeVote/Format2/OpenedShare.lean). The caller verifies the returned scalar against the signed polynomial before accepting it. Public replay alone establishes the signed key bytes and digest. The private opening test checks the key encoding, actual decryption and the polynomial equation.

The rehearsal generates fresh synthetic signed commitments and transfers in both directions. Each recipient’s key remains in its own child process. It rejects an invalid ML-KEM coefficient, an invalid P-384 point, a wrong recipient, a changed definition or direction, and altered ciphertext. A duly signed delivery containing a different, correctly encrypted scalar still fails the polynomial check.

## Approve or abandon one test ceremony

Each holder obtains its own one-based index, the definition pin and the reviewed guardian-record digest independently. The rehearsal supplies synthetic values for these inputs. Call `ProvisionReview` once with that scope, the holder’s transport and record public keys, and a new directory under a private, durable parent. Preserve that exact directory for the attempt. Call `AbandonReview` to stop before starting, or call `Recipient.ApproveFinal` with the installed `test-guardian-approval` executable, the complete two-guardian signed exchange, the recipient’s archived incoming ciphertext, its own polynomial evaluation and its record signer.

Lean checks the signed archive digest before Go opens the packet. Lean then checks the opening against the sender’s commitments, checks the complete incoming set against the reviewed public exchange and verifies the recipient’s combined evaluation. The holder gives only the resulting ceremony-final message to its record signer. Lean verifies the signature and emits the public entry and body. The test sends both holders’ rows through public ceremony replay and exercises missing and duplicate finals. The local claim is written and synced before private checks. A restarted holder with the same directory refuses a spent claim, including when a crash left its outcome unknown.

On a complaint, stop the ceremony. Compare the privately archived ciphertext to the digest in the authenticated share row. The local outcome records whether these bytes matched when that comparison was available. A match can accompany an invalid evaluation. Preserve the archive for the agreed complaint procedure, keep the scalar and private keys with the guardian, and use that procedure to establish fault. An incomplete ceremony cannot start the log. A new ceremony requires fresh polynomials and a new review. [Guardian ceremony rules](../../../docs/spec/09-guardians.md#92-the-ceremony-record)

The rehearsal assumes a trusted checker and signer, one intact local folder per attempt and honest communication of abandonment to the other guardian. Deleting or rolling back that folder defeats the local spend check. The test processes share a machine and use public synthetic polynomial coefficients with variable-time arithmetic. Real-device custody, proving fresh polynomial generation across attempts and a binding fault-resolution procedure remain open.

## Reproduce the election vector

The [fixture](testdata/a6.json) is the base-mode `0x0051/0x0002/0x0002` record from the [draft-05 authors’ vectors](https://github.com/hpkewg/hpke-pq/blob/6433c8fce0b8b749dfc86c1095081a88698ccfab/test-vectors.json). The Go test checks the derived key pair, reconstructs the published encapsulation using the component test inputs, opens all ten ciphertexts and compares all five exports. The election vector reuses only these public fixture coins and test keys. Its sender uses the authors’ Rust implementation with the existing election info, an empty AAD and the synthetic share 5. Fresh ceremonies use fresh keys and randomness.

To regenerate that ciphertext, use the upstream checkout and its Cargo lockfile. Acquisition requires network access the first time. Run from this repository’s root:

```sh
ref=$(mktemp -d)
git clone -q --branch draft-ietf-hpke-pq-05 --depth 1 https://github.com/hpkewg/hpke-pq.git "$ref"
test "$(git -C "$ref" rev-parse HEAD)" = 6433c8fce0b8b749dfc86c1095081a88698ccfab || exit 1
mkdir -p "$ref/reference-implementation/examples"
cp clients/go/guardiantransport/testdata/election.rs "$ref/reference-implementation/examples/"
cargo run --locked --manifest-path "$ref/reference-implementation/Cargo.toml" --example election \
  < clients/go/guardiantransport/testdata/a6.json
```

The last line is the [48-byte election ciphertext](../../../docs/spec/14-test-vectors.md#guardian-ceremonies) checked by Go. The upstream RFC comparison remains a separate standards decision.
