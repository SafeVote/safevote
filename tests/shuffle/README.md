# Shuffle test vectors

Two published Verificatum proofs exercise the Terelius–Wikström announcement equations. A separate SafeVote fixture freezes the output rows and proof bytes of the research mixer. Run both checks offline from the repository root.

```sh
node tests/test_shuffle_vectors.ts
node tests/test_shuffle_seeded.ts
```

## Published equations

Jānis Erdmanis archived both proofs in ShuffleProofs.jl. The upstream generation script runs the Verificatum mixer and verifier. We retain the public mathematical values used in the comparison and the repository's MIT notice, copyright 2022 Jānis Erdmanis. Each source directory below is pinned to revision `5b483bea39e073f8c9ca197b155e367a6f6a000a`. [Generation script](https://github.com/PeaceFounder/ShuffleProofs.jl/blob/5b483bea39e073f8c9ca197b155e367a6f6a000a/test/validation_sample/verificatum/src/generate.sh) · [Upstream license](https://github.com/PeaceFounder/ShuffleProofs.jl/blob/5b483bea39e073f8c9ca197b155e367a6f6a000a/LICENSE) · [Redistributed notice](vectors/LICENSE)

| Source | Mixer version | Rows × width | Upstream Git tree (SHA-1) | Normalized JSON (SHA-256) |
| --- | --- | --- | --- | --- |
| [MODP](https://github.com/PeaceFounder/ShuffleProofs.jl/tree/5b483bea39e073f8c9ca197b155e367a6f6a000a/test/validation_sample/verificatum/MODP) | 3.0.4 | 10 × 1 | `d3f8d1f5b61feab672d53d40fba8d6cba1d9cede` | `29071fb7f9baaeecf349cc89520457d8957b07cd29ef4aa710a0a22e32fc8c13` |
| [MODPw3](https://github.com/PeaceFounder/ShuffleProofs.jl/tree/5b483bea39e073f8c9ca197b155e367a6f6a000a/test/validation_sample/verificatum/MODPw3) | 3.1.0 | 100 × 3 | `1522fdfb0408183bc1e3120ad7e3f768d72a58b4` | `9037fb3538312c3a8bed5b3dba58e7dbb7cbe4c6cf517dbe2382eb5ed612aa92` |

The [extractor](import_vectors.py) reads the protocol parameters, public key, input and output ciphertexts, and party 1's public permutation commitment, announcement and responses directly from pinned Git objects. It drops ByteTree framing and leading zeroes, preserves the published column ordering and derives the independent generators, batch exponents and challenge with the specified SHA-256 seed expansion. At width three the batch seed uses the key repeated across all three columns. The extractor reads only the files named in its source.

To reproduce the two JSON files from a local checkout containing the pinned revision, run the following with `UPSTREAM` set to that checkout.

```sh
out=$(mktemp -d)
python3 tests/shuffle/import_vectors.py "$UPSTREAM" "$out"
cmp "$out/MODP.json" tests/shuffle/vectors/MODP.json
cmp "$out/MODPw3.json" tests/shuffle/vectors/MODPw3.json
```

The [comparison](../test_shuffle_vectors.ts) supplies the research verifier with the published group's prime, order, base and public key. The generator list starts with the chain base `h[0]`, followed by the complete published vector `h`. The batch uses `e`. The verifier uses `−v mod q` for its challenge and `−kF mod q` for its column responses. Its sum, product, weighted, link and permuted responses are `kC`, `kD`, `kA`, `kB`, and `kE`. The test checks every coordinate of C′, D′, A′, F′ and B′, then changes the first permuted response and checks that A′ and F′ diverge. These 512-bit public groups exercise the research equations. The [Format 2 tests](../ShuffleTranscript.lean) cover the shipping Lean verifier's 4,096-bit suite and SafeVote challenge encoding.

## Seeded mixer bytes

The [known-answer test](../test_shuffle_seeded.ts) creates a separate Node process per run. Only that process replaces WebCrypto random-byte draws with the test suite's seeded generator. The ordinary mixer chooses its permutation, re-encrypts the rows, and draws its proof masks through its usual entry point. The test verifies the result before writing the three output rows (two ciphertexts per row, 512 bytes per coordinate) followed by the encoded proof.

Seed 54891 reproduces the checked-in [9,600-byte transcript](seeded-stage.bin) twice. Its SHA-256 is `14dcfd0056cce88550920a31e2872e1044b601d0e007573a23994833fedc80dd`. The test also verifies a transcript from seed 54892 and checks that the bytes differ. To inspect the first run independently, use `node tests/test_shuffle_seeded.ts --seed-case 54891 > /tmp/safevote-seeded-stage.bin`.
